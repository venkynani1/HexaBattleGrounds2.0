import { createHash } from 'node:crypto';
import { CampusSchema, emptyCampus } from '../../shared/campus.ts';
import type { Campus, Checkpoint, Zone } from '../../shared/campus.ts';
import type { FeedEntry, MatchResults } from '../../shared/protocol.ts';
import { readableCode } from '../engine/ids.ts';
import { GameError, must } from '../engine/state.ts';
import type { GameEvent, MatchContent, MatchState } from '../engine/state.ts';
import type { Db, Queryable } from './db.ts';

/** Session tokens are random and long, so a fast hash is enough to make a stolen database useless for logging in. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Builds `($1,$2),($3,$4)` for a bulk insert. */
const tuples = (rows: number, columns: number): string =>
  Array.from({ length: rows }, (_, r) => `(${Array.from({ length: columns }, (_, c) => `$${r * columns + c + 1}`).join(',')})`).join(',');

async function insert(q: Queryable, table: string, columns: string[], rows: unknown[][]): Promise<void> {
  if (rows.length === 0) return;
  await q.query(`INSERT INTO shadows.${table} (${columns.join(',')}) VALUES ${tuples(rows.length, columns.length)}`, rows.flat());
}

/** Nulls from the database are fields that a campus simply does not have. */
const known = <T extends object>(fields: T) => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== undefined)) as { [K in keyof T]?: NonNullable<T[K]> };

const KEEP_VERSIONS = 40;
const MAX_DRAFTS = 20;
export interface CampusVersion { id: number; name: string; reason: string; stations: number; at: string }
export interface CampusDraft { id: string; name: string; revision: number; stations: number; at: string }

export class Repo {
  readonly db: Db;
  /** Host sessions already checked, so that an emergency stop still works while the database is unreachable. */
  private hostSessions = new Map<string, { expires: number; checked: number }>();
  constructor(db: Db) { this.db = db; }

  /* ---------- Campus ---------- */

  async loadCampus(): Promise<{ campus: Campus; revision: number }> {
    const [head] = await this.db.query<{ name: string; sample: boolean; revision: number; review: Campus['review'] | null }>('SELECT name, sample, revision, review FROM shadows.campus', []);
    if (!head) return { campus: emptyCampus(), revision: 0 };
    const all = <T>(sql: string) => this.db.query<T>(sql, []);
    const buildings = await all<{ id: string; name: string; code: string; outdoor: boolean }>('SELECT * FROM shadows.buildings ORDER BY sort');
    const floors = await all<{ id: string; building_id: string; name: string; aspect: number; has_plan: boolean }>(
      'SELECT f.*, p.floor_id IS NOT NULL AS has_plan FROM shadows.floors f LEFT JOIN shadows.floor_plans p ON p.floor_id = f.id ORDER BY f.sort',
    );
    const zones = await all<{ id: string; floor_id: string; name: string; kind: Zone['kind']; polygon: Zone['polygon']; combat: boolean; spawn: boolean; core: boolean; closes_at_ring: number; capacity: number | null; restriction: Zone['restriction'] | null; approved: boolean | null }>(
      'SELECT * FROM shadows.zones ORDER BY sort',
    );
    const checkpoints = await all<{ id: string; zone_id: string; label: string; x: number; y: number; enabled: boolean; loot: boolean; geo: Checkpoint['geo']; number: number | null; clue: string | null; capacity: number | null; landmark: string | null; approach: string | null; approved: boolean | null }>(
      'SELECT * FROM shadows.checkpoints ORDER BY sort',
    );
    const missions = await all<Record<string, unknown>>('SELECT * FROM shadows.missions ORDER BY sort');
    const campus = CampusSchema.parse({
      name: head.name, sample: head.sample, ...known({ review: head.review }),
      buildings: buildings.map((b) => ({
        id: b.id, name: b.name, code: b.code, outdoor: b.outdoor,
        floors: floors.filter((f) => f.building_id === b.id).map((f) => ({
          id: f.id, name: f.name, aspect: f.aspect, hasPlan: f.has_plan,
          zones: zones.filter((z) => z.floor_id === f.id).map((z) => ({
            id: z.id, name: z.name, kind: z.kind, polygon: z.polygon, combat: z.combat, spawn: z.spawn, core: z.core, closesAtRing: z.closes_at_ring,
            ...known({ capacity: z.capacity, restriction: z.restriction, approved: z.approved }),
          })),
        })),
      })),
      checkpoints: checkpoints.map((c) => ({ id: c.id, zoneId: c.zone_id, label: c.label, position: { x: c.x, y: c.y }, enabled: c.enabled, loot: c.loot, geo: c.geo, ...known({ number: c.number, clue: c.clue, capacity: c.capacity, landmark: c.landmark, approach: c.approach, approved: c.approved }) })),
      missions: missions.map((m) => ({
        id: m.id, checkpointId: m.checkpoint_id, type: m.type, title: m.title, brief: m.brief, points: m.points, minPresent: m.min_present,
        timeLimitSec: m.time_limit_sec, difficulty: m.difficulty, enabled: m.enabled, question: m.question, answers: m.answers, route: m.route,
      })),
    });
    return { campus, revision: head.revision };
  }

  /** Replaces the campus as one unit. `revision` must be the one the editor loaded, so two open editors cannot overwrite each other. */
  async saveCampus(campus: Campus, revision: number, reason = 'Edited', codes?: Record<string, string>): Promise<number> {
    const before = await this.loadCampus();
    return this.db.transaction(async (q) => {
      const [head] = await q.query<{ revision: number }>('SELECT revision FROM shadows.campus FOR UPDATE', []);
      must((head?.revision ?? 0) === revision && before.revision === revision, 'stale', 'The campus was changed in another window. Reload before saving');
      if (head && JSON.stringify(before.campus) !== JSON.stringify(campus)) await this.keepVersion(q, before.campus, reason);
      const next = revision + 1;
      await q.query(
        `INSERT INTO shadows.campus (id, name, sample, revision, review) VALUES (1, $1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET name = $1, sample = $2, revision = $3, review = $4, updated_at = now()`,
        [campus.name, campus.sample, next, campus.review ? JSON.stringify(campus.review) : null],
      );
      await q.query('DELETE FROM shadows.buildings', []);
      await insert(q, 'buildings', ['id', 'name', 'code', 'outdoor', 'sort'], campus.buildings.map((b, i) => [b.id, b.name, b.code, b.outdoor, i]));
      const floors = campus.buildings.flatMap((b) => b.floors.map((f) => ({ ...f, buildingId: b.id })));
      await insert(q, 'floors', ['id', 'building_id', 'name', 'aspect', 'sort'], floors.map((f, i) => [f.id, f.buildingId, f.name, f.aspect, i]));
      const zones = floors.flatMap((f) => f.zones.map((z) => ({ ...z, floorId: f.id })));
      await insert(q, 'zones', ['id', 'floor_id', 'name', 'kind', 'polygon', 'combat', 'spawn', 'core', 'closes_at_ring', 'sort', 'capacity', 'restriction', 'approved'],
        zones.map((z, i) => [z.id, z.floorId, z.name, z.kind, JSON.stringify(z.polygon), z.combat, z.spawn, z.core, z.closesAtRing, i, z.capacity ?? null, z.restriction ?? null, z.approved ?? null]));
      await insert(q, 'checkpoints', ['id', 'zone_id', 'label', 'x', 'y', 'enabled', 'loot', 'geo', 'number', 'clue', 'sort', 'capacity', 'landmark', 'approach', 'approved'],
        campus.checkpoints.map((c, i) => [c.id, c.zoneId, c.label, c.position.x, c.position.y, c.enabled, c.loot, c.geo && JSON.stringify(c.geo), c.number ?? null, c.clue || null, i, c.capacity ?? null, c.landmark || null, c.approach || null, c.approved ?? null]));
      await insert(q, 'missions', ['id', 'checkpoint_id', 'type', 'title', 'brief', 'points', 'min_present', 'time_limit_sec', 'difficulty', 'enabled', 'question', 'answers', 'route', 'sort'],
        campus.missions.map((m, i) => [m.id, m.checkpointId, m.type, m.title, m.brief, m.points, m.minPresent, m.timeLimitSec, m.difficulty, m.enabled, m.question, JSON.stringify(m.answers), JSON.stringify(m.route), i]));
      // Plans stay for as long as a draft or an earlier version still has their floor.
      await q.query(`DELETE FROM shadows.floor_plans p WHERE floor_id NOT IN (SELECT id FROM shadows.floors)
        AND NOT EXISTS (SELECT 1 FROM shadows.campus_versions v WHERE v.campus @> jsonb_build_object('buildings', jsonb_build_array(jsonb_build_object('floors', jsonb_build_array(jsonb_build_object('id', p.floor_id))))))
        AND NOT EXISTS (SELECT 1 FROM shadows.campus_drafts v WHERE v.campus @> jsonb_build_object('buildings', jsonb_build_array(jsonb_build_object('floors', jsonb_build_array(jsonb_build_object('id', p.floor_id))))))`, []);
      await q.query('DELETE FROM shadows.checkpoint_codes WHERE checkpoint_id NOT IN (SELECT id FROM shadows.checkpoints)', []);
      const coded = new Set((await q.query<{ checkpoint_id: string }>('SELECT checkpoint_id FROM shadows.checkpoint_codes', [])).map((r) => r.checkpoint_id));
      await insert(q, 'checkpoint_codes', ['checkpoint_id', 'code'], campus.checkpoints.filter((c) => !coded.has(c.id)).map((c) => [c.id, readableCode(8)]));
      // Going back to an earlier version also brings back the codes that its posters were printed with.
      const wanted = Object.entries(codes ?? {}).filter(([id]) => campus.checkpoints.some((c) => c.id === id));
      for (const [id] of wanted) await q.query('DELETE FROM shadows.checkpoint_codes WHERE checkpoint_id = $1', [id]);
      await insert(q, 'checkpoint_codes', ['checkpoint_id', 'code'], wanted);
      return next;
    });
  }

  /* ---------- Versions and drafts ---------- */

  private async keepVersion(q: Queryable, campus: Campus, reason: string): Promise<void> {
    const codes = Object.fromEntries((await q.query<{ checkpoint_id: string; code: string }>('SELECT checkpoint_id, code FROM shadows.checkpoint_codes', [])).map((r) => [r.checkpoint_id, r.code]));
    await q.query('INSERT INTO shadows.campus_versions (name, reason, campus, codes) VALUES ($1, $2, $3, $4)', [campus.name, reason, JSON.stringify(campus), JSON.stringify(codes)]);
    await q.query('DELETE FROM shadows.campus_versions WHERE id NOT IN (SELECT id FROM shadows.campus_versions ORDER BY id DESC LIMIT $1)', [KEEP_VERSIONS]);
  }
  async versions(): Promise<CampusVersion[]> {
    const rows = await this.db.query<{ id: string; name: string; reason: string; stations: number; created_at: string | Date }>(
      "SELECT id, name, reason, jsonb_array_length(campus->'checkpoints') AS stations, created_at FROM shadows.campus_versions ORDER BY id DESC", [],
    );
    return rows.map((r) => ({ id: Number(r.id), name: r.name, reason: r.reason, stations: r.stations, at: new Date(r.created_at).toISOString() }));
  }
  async version(id: number): Promise<{ campus: Campus; codes: Record<string, string> } | null> {
    const [row] = await this.db.query<{ campus: unknown; codes: Record<string, string> }>('SELECT campus, codes FROM shadows.campus_versions WHERE id = $1', [id]);
    return row ? { campus: CampusSchema.parse(row.campus), codes: row.codes } : null;
  }

  async drafts(): Promise<CampusDraft[]> {
    const rows = await this.db.query<{ id: string; name: string; revision: number; stations: number; updated_at: string | Date }>(
      "SELECT id, name, revision, jsonb_array_length(campus->'checkpoints') AS stations, updated_at FROM shadows.campus_drafts ORDER BY updated_at DESC", [],
    );
    return rows.map((r) => ({ id: r.id, name: r.name, revision: r.revision, stations: r.stations, at: new Date(r.updated_at).toISOString() }));
  }
  async draft(id: string): Promise<{ campus: Campus; revision: number } | null> {
    const [row] = await this.db.query<{ campus: unknown; revision: number }>('SELECT campus, revision FROM shadows.campus_drafts WHERE id = $1', [id]);
    return row ? { campus: CampusSchema.parse(row.campus), revision: row.revision } : null;
  }
  async addDraft(id: string, campus: Campus): Promise<void> {
    const [row] = await this.db.query<{ n: number }>('SELECT count(*)::int AS n FROM shadows.campus_drafts', []);
    must(row!.n < MAX_DRAFTS, 'too_many', `Keep at most ${MAX_DRAFTS} drafts. Delete one first`);
    await this.db.query('INSERT INTO shadows.campus_drafts (id, name, campus) VALUES ($1, $2, $3)', [id, campus.name, JSON.stringify(campus)]);
  }
  async saveDraft(id: string, campus: Campus, revision: number): Promise<number> {
    const [row] = await this.db.query<{ revision: number }>(
      'UPDATE shadows.campus_drafts SET name = $2, campus = $3, revision = revision + 1, updated_at = now() WHERE id = $1 AND revision = $4 RETURNING revision', [id, campus.name, JSON.stringify(campus), revision],
    );
    must(row, 'stale', 'This draft was changed in another window. Reload before saving');
    return row.revision;
  }
  async deleteDraft(id: string): Promise<void> { await this.db.query('DELETE FROM shadows.campus_drafts WHERE id = $1', [id]); }

  async stationCodes(): Promise<Record<string, string>> {
    const rows = await this.db.query<{ checkpoint_id: string; code: string }>('SELECT checkpoint_id, code FROM shadows.checkpoint_codes', []);
    return Object.fromEntries(rows.map((r) => [r.checkpoint_id, r.code]));
  }

  async changeStationCodes(ids: string[]): Promise<void> {
    await this.db.transaction(async (q) => {
      for (const id of ids) await q.query('UPDATE shadows.checkpoint_codes SET code = $2, created_at = now() WHERE checkpoint_id = $1', [id, readableCode(8)]);
    });
  }

  async savePlan(floorId: string, mime: string, bytes: Buffer): Promise<void> {
    const [floor] = await this.db.query(
      `SELECT 1 FROM shadows.floors WHERE id = $1 UNION ALL
       SELECT 1 FROM shadows.campus_drafts WHERE campus @> jsonb_build_object('buildings', jsonb_build_array(jsonb_build_object('floors', jsonb_build_array(jsonb_build_object('id', $1::text)))))`, [floorId],
    );
    if (!floor) throw new GameError('no_floor', 'Save the campus before adding a plan to a new floor');
    await this.db.query(
      'INSERT INTO shadows.floor_plans (floor_id, mime, bytes) VALUES ($1, $2, $3) ON CONFLICT (floor_id) DO UPDATE SET mime = $2, bytes = $3, updated_at = now()',
      [floorId, mime, bytes],
    );
  }
  async deletePlan(floorId: string): Promise<void> { await this.db.query('DELETE FROM shadows.floor_plans WHERE floor_id = $1', [floorId]); }
  async plan(floorId: string): Promise<{ mime: string; bytes: Buffer } | null> {
    const [row] = await this.db.query<{ mime: string; bytes: Uint8Array }>('SELECT mime, bytes FROM shadows.floor_plans WHERE floor_id = $1', [floorId]);
    return row ? { mime: row.mime, bytes: Buffer.from(row.bytes) } : null;
  }

  /* ---------- Squad photos ---------- */

  async addPhoto(id: string, matchId: string, squadId: string, bytes: Buffer): Promise<void> {
    await this.db.query('INSERT INTO shadows.squad_photos (id, match_id, squad_id, bytes) VALUES ($1, $2, $3, $4)', [id, matchId, squadId, bytes]);
  }
  /** A squad has one photo at a time. This removes the others, or all of them. */
  async dropPhotos(squadId: string, keep: string | null): Promise<void> {
    await this.db.query('DELETE FROM shadows.squad_photos WHERE squad_id = $1 AND id IS DISTINCT FROM $2::text', [squadId, keep]);
  }
  async photo(id: string): Promise<Buffer | null> {
    const [row] = await this.db.query<{ bytes: Uint8Array }>('SELECT bytes FROM shadows.squad_photos WHERE id = $1', [id]);
    return row ? Buffer.from(row.bytes) : null;
  }

  /* ---------- Photos for surprise events ---------- */

  async addEventPhoto(id: string, matchId: string, squadId: string, eventId: string, bytes: Buffer): Promise<void> {
    await this.db.query('INSERT INTO shadows.event_photos (id, match_id, squad_id, event_id, bytes) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING', [id, matchId, squadId, eventId, bytes]);
  }
  async eventPhoto(id: string): Promise<{ bytes: Buffer; squadId: string } | null> {
    const [row] = await this.db.query<{ bytes: Uint8Array; squad_id: string }>('SELECT bytes, squad_id FROM shadows.event_photos WHERE id = $1', [id]);
    return row ? { bytes: Buffer.from(row.bytes), squadId: row.squad_id } : null;
  }
  async eventPhotoIds(): Promise<string[]> { return (await this.db.query<{ id: string }>('SELECT id FROM shadows.event_photos', [])).map((r) => r.id); }
  async deleteEventPhotos(ids: string[]): Promise<void> { await this.db.query('DELETE FROM shadows.event_photos WHERE id = ANY($1::text[])', [ids]); }
  /** Those of the match before go at once, and the others when they are too old. */
  async purgeEventPhotos(hours: number, currentMatch: string | null): Promise<number> {
    const gone = await this.db.query(
      `DELETE FROM shadows.event_photos p WHERE created_at < now() - make_interval(hours => $1::int)
         OR ($2::text IS NOT NULL AND match_id <> $2) RETURNING id`, [hours, currentMatch],
    );
    return gone.length;
  }

  /* ---------- Printed badges ---------- */

  async badgeTags(): Promise<Record<string, number>> {
    const rows = await this.db.query<{ code: string; number: number }>('SELECT code, number FROM shadows.badge_tags ORDER BY number', []);
    return Object.fromEntries(rows.map((r) => [r.code, r.number]));
  }
  async ensureBadgeTags(count: number): Promise<Record<string, number>> {
    const have = new Set(Object.values(await this.badgeTags()));
    const missing = Array.from({ length: count }, (_, i) => i + 1).filter((n) => !have.has(n));
    await insert(this.db, 'badge_tags', ['number', 'code'], missing.map((n) => [n, readableCode(8)]));
    return this.badgeTags();
  }

  /* ---------- Matches ---------- */

  async createMatch(state: MatchState, q: Queryable = this.db): Promise<void> {
    await q.query('INSERT INTO shadows.matches (id, code, status, state) VALUES ($1, $2, $3, $4)', [state.id, state.code, state.status, JSON.stringify(state)]);
  }
  async openMatch(): Promise<{ state: MatchState; content: MatchContent | null; savedAt: Date } | null> {
    const [row] = await this.db.query<{ state: MatchState; content: MatchContent | null; saved_at: string | Date }>(
      "SELECT state, content, saved_at FROM shadows.matches WHERE status <> 'ended' LIMIT 1", [],
    );
    return row ? { state: row.state, content: row.content, savedAt: new Date(row.saved_at) } : null;
  }
  /** The latest match, open or not, so that final results survive a restart. */
  async latestMatch(): Promise<{ state: MatchState; content: MatchContent | null; savedAt: Date } | null> {
    const open = await this.openMatch();
    if (open) return open;
    const [row] = await this.db.query<{ state: MatchState; content: MatchContent | null; saved_at: string | Date }>(
      'SELECT state, content, saved_at FROM shadows.matches ORDER BY created_at DESC LIMIT 1', [],
    );
    return row ? { state: row.state, content: row.content, savedAt: new Date(row.saved_at) } : null;
  }
  async saveContent(matchId: string, content: MatchContent, q: Queryable = this.db): Promise<void> {
    await q.query('UPDATE shadows.matches SET content = $2 WHERE id = $1', [matchId, JSON.stringify(content)]);
  }
  /** State and the events that explain it are stored together, or not at all. */
  async saveMatch(matchId: string, status: string, state: string, events: GameEvent[], results: MatchResults | null, savedAt: number): Promise<void> {
    await this.db.transaction(async (q) => {
      await this.writeMatch(q, matchId, status, state, results, savedAt);
      await this.addEvents(q, events.map((e) => ({ ...e, matchId })));
    });
  }
  /** `savedAt` is on the server's clock, which also measures the gap after a restart. The database's clock may differ. */
  async writeMatch(q: Queryable, matchId: string, status: string, state: string, results: MatchResults | null, savedAt: number): Promise<void> {
    await q.query(
      `UPDATE shadows.matches SET status = $2, state = $3, saved_at = $5, results = COALESCE($4, results),
         ended_at = CASE WHEN $2 = 'ended' THEN COALESCE(ended_at, now()) END WHERE id = $1`,
      [matchId, status, state, results && JSON.stringify(results), new Date(savedAt)],
    );
  }
  async addEvents(q: Queryable, events: (GameEvent & { matchId: string })[]): Promise<void> {
    await insert(q, 'match_events', ['match_id', 'clock_ms', 'type', 'audience', 'text', 'data'],
      events.map((e) => [e.matchId, Math.round(e.at), e.type, JSON.stringify(e.to), e.text, e.data ? JSON.stringify(e.data) : null]));
  }
  /** `search` looks for its words anywhere in the text or the kind of an entry. */
  async feed(matchId: string, limit: number, search = '', before: number | null = null): Promise<FeedEntry[]> {
    const rows = await this.db.query<{ seq: string; clock_ms: string; type: string; text: string }>(
      `SELECT seq, clock_ms, type, text FROM shadows.match_events
       WHERE match_id = $1 AND ($3 = '' OR position(lower($3) IN lower(text || ' ' || type)) > 0) AND ($4::bigint IS NULL OR seq < $4) ORDER BY seq DESC LIMIT $2`, [matchId, limit, search, before],
    );
    return rows.map((r) => ({ seq: Number(r.seq), at: Number(r.clock_ms), type: r.type, text: r.text }));
  }
  async history(): Promise<MatchResults[]> {
    const rows = await this.db.query<{ results: MatchResults }>('SELECT results FROM shadows.matches WHERE results IS NOT NULL ORDER BY ended_at DESC LIMIT 50', []);
    return rows.map((r) => r.results);
  }
  async deleteMatch(id: string): Promise<void> {
    await this.db.query("DELETE FROM shadows.matches WHERE id = $1 AND status = 'ended'", [id]);
  }
  /** Removes finished matches, with their players, sessions and logs, once they are older than the retention period. */
  async purge(days: number): Promise<number> {
    const gone = await this.db.query(
      "DELETE FROM shadows.matches WHERE status = 'ended' AND ended_at < now() - make_interval(days => $1::int) RETURNING id", [days],
    );
    await this.db.query('DELETE FROM shadows.audit_log WHERE at < now() - make_interval(days => $1::int)', [days]);
    await this.db.query('DELETE FROM shadows.host_sessions WHERE expires_at < now()', []);
    await this.db.query("DELETE FROM shadows.login_failures WHERE at < now() - interval '1 day'", []);
    return gone.length;
  }

  /* ---------- Sessions ---------- */

  async addPlayerSession(token: string, matchId: string, playerId: string, replace: boolean): Promise<void> {
    await this.db.transaction(async (q) => {
      if (replace) await q.query('DELETE FROM shadows.player_sessions WHERE match_id = $1 AND player_id = $2', [matchId, playerId]);
      await q.query('INSERT INTO shadows.player_sessions (token_hash, match_id, player_id) VALUES ($1, $2, $3)', [hashToken(token), matchId, playerId]);
    });
  }
  async playerSession(token: string): Promise<{ matchId: string; playerId: string } | null> {
    const [row] = await this.db.query<{ match_id: string; player_id: string }>('SELECT match_id, player_id FROM shadows.player_sessions WHERE token_hash = $1', [hashToken(token)]);
    return row ? { matchId: row.match_id, playerId: row.player_id } : null;
  }
  /** Takes a squad's sessions and photos along to the next match. */
  async moveToMatch(from: string, to: string, q: Queryable = this.db): Promise<void> {
    await q.query('UPDATE shadows.squad_photos SET match_id = $2 WHERE match_id = $1', [from, to]);
    await q.query('UPDATE shadows.player_sessions SET match_id = $2 WHERE match_id = $1', [from, to]);
  }
  async addHostSession(token: string, hours: number): Promise<void> {
    await this.db.query('INSERT INTO shadows.host_sessions (token_hash, expires_at) VALUES ($1, now() + make_interval(hours => $2::int))', [hashToken(token), hours]);
  }
  async hostSession(token: string): Promise<boolean> {
    const hash = hashToken(token);
    const known = this.hostSessions.get(hash);
    const valid = known !== undefined && known.expires > Date.now();
    if (valid && Date.now() - known.checked < 60_000) return true;
    try {
      const [row] = await this.db.query<{ expires_at: string | Date }>('SELECT expires_at FROM shadows.host_sessions WHERE token_hash = $1 AND expires_at > now()', [hash]);
      if (row) this.hostSessions.set(hash, { expires: new Date(row.expires_at).getTime(), checked: Date.now() });
      else this.hostSessions.delete(hash);
      return Boolean(row);
    } catch (error) {
      if (valid) return true;
      throw error;
    }
  }
  async deleteHostSession(token: string): Promise<void> {
    this.hostSessions.delete(hashToken(token));
    await this.db.query('DELETE FROM shadows.host_sessions WHERE token_hash = $1', [hashToken(token)]);
  }

  /** At most eight wrong passwords in five minutes from one address, however many servers there are. */
  async loginAllowed(address: string): Promise<boolean> {
    const [row] = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM shadows.login_failures WHERE address_hash = $1 AND at > now() - interval '5 minutes'", [hashToken(address)]);
    return row!.n < 8;
  }
  async loginFailed(address: string): Promise<void> {
    await this.db.query('INSERT INTO shadows.login_failures (address_hash) VALUES ($1)', [hashToken(address)]);
  }

  async audit(action: string, detail: unknown): Promise<void> {
    await this.db.query('INSERT INTO shadows.audit_log (action, detail) VALUES ($1, $2)', [action, JSON.stringify(detail)]);
  }
  async auditLog(limit: number): Promise<{ at: string; action: string; detail: unknown }[]> {
    const rows = await this.db.query<{ at: string | Date; action: string; detail: unknown }>('SELECT at, action, detail FROM shadows.audit_log ORDER BY id DESC LIMIT $1', [limit]);
    return rows.map((r) => ({ at: new Date(r.at).toISOString(), action: r.action, detail: r.detail }));
  }
}
