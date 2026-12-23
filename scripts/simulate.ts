/*
 * Plays a match with up to 100 bots over real sockets, against a running server, and reports how the server coped.
 *
 *   HOST_PASSWORD=... npm run simulate -- --url http://localhost:3000 --squads 25 --seconds 60
 *
 * It clears the lobby, and replaces the campus with the sample one unless --keep-campus is given, so never point it at a
 * server that is in use.
 * It proves what the server can do. It says nothing about Wi-Fi, mobile coverage or real phones.
 */
import { parseArgs } from 'node:util';
import { practiceConfig } from '../src/shared/config.ts';
import { ROLES } from '../src/shared/constants.ts';
import type { Role } from '../src/shared/constants.ts';
import type { Ack, FireResult, MatchResults, PlayerCommand, PlayerView } from '../src/shared/protocol.ts';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { Campus } from '../src/shared/campus.ts';

const { values } = parseArgs({ options: { url: { type: 'string', default: 'http://localhost:3000' }, squads: { type: 'string', default: '25' }, seconds: { type: 'string', default: '60' }, yes: { type: 'boolean', default: false }, 'keep-campus': { type: 'boolean', default: false } } });
/** Several addresses, separated by commas, spread the bots over servers that share one match. */
const urls = values.url.split(',');
const url = urls[0]!;
const squads = Math.min(25, Number(values.squads));
const seconds = Number(values.seconds);
const keepCampus = values['keep-campus'];
const password = process.env.HOST_PASSWORD;
if (!password) throw new Error('Set HOST_PASSWORD to the server’s host password');
if (!urls.every((u) => /\/\/(localhost|127\.0\.0\.1)/.test(u)) && !values.yes) throw new Error('That server is not on this computer. Add --yes if you are sure nobody is using it');

let cookie = '';
async function host<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(url + path, { method, headers: { cookie, 'x-office-shadows': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0]!;
  const data = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(data)}`);
  return data as T;
}
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

const latencies: number[] = [];
const refusals: Record<string, number> = {};
let timeouts = 0;
let bytesIn = 0;
let running = true;
let servers = 0;
let rotations = 0;

class Bot {
  view = {} as PlayerView;
  drops = 0;
  socket!: Socket;
  /** Who this phone would draw on its map. */
  people = new Map<string, unknown>();
  readonly role: Role;
  readonly squad: Bot[];
  constructor(role: Role, squad: Bot[]) { this.role = role; this.squad = squad; }
  connect(token: string): Promise<void> {
    this.socket = io(urls[(servers += 1) % urls.length]!, { auth: { token }, transports: ['websocket'], forceNew: true });
    this.socket.on('view', (v: Partial<PlayerView>) => Object.assign(this.view, v));
    this.socket.on('people', (rows: { id: string; place: unknown }[]) => { for (const row of rows) if (row.place) this.people.set(row.id, row.place); });
    this.socket.on('disconnect', (reason) => { if (running && reason !== 'io client disconnect') this.drops += 1; });
    this.socket.on('rotate', () => { rotations += 1; this.socket.disconnect().connect(); });
    return new Promise((done, fail) => {
      this.socket.on('connect_error', fail);
      this.socket.on('connect', () => {
        this.socket.io.engine.on('packet', (p: { data?: string }) => { bytesIn += p.data?.length ?? 0; });
        const check = setInterval(() => { if (this.view.me) { clearInterval(check); done(); } }, 10);
      });
    });
  }
  async send<T = { note: string; correct?: boolean }>(command: PlayerCommand): Promise<T | null> {
    const began = performance.now();
    try {
      const ack = (await this.socket.timeout(10_000).emitWithAck('command', { cid: `${Math.random()}${Math.random()}`, command })) as Ack<T>;
      latencies.push(performance.now() - began);
      if (ack.ok) return ack.data;
      refusals[ack.code] = (refusals[ack.code] ?? 0) + 1;
    } catch { timeouts += 1; }
    return null;
  }
}

/** Reads the clues the four bots were given and works out the answer, as people would by talking. */
function solve(squad: Bot[], from: (b: Bot) => { shared: string; parts: { role: Role; text: string }[] } | null | undefined): string | null {
  const clues: Partial<Record<Role, string>> = {};
  let shared = '';
  for (const b of squad) { const m = from(b); if (!m) continue; shared = m.shared; for (const p of m.parts) clues[p.role] = p.text; }
  if (ROLES.some((r) => !clues[r])) return null;
  const all = ROLES.map((r) => clues[r]!);
  if (shared.startsWith('Enter the four digits')) {
    const value: Record<string, number> = {};
    for (let i = 0; i < 4; i++) for (const t of all) {
      const sum = /^(.) = (\d+)(?: \+ (\d+))?/.exec(t);
      const same = /^(.) equals (.)/.exec(t);
      const gap = /^(.) is (\d+) (more|less) than (.)/.exec(t);
      if (sum) value[sum[1]!] = Number(sum[2]) + Number(sum[3] ?? 0);
      if (same && value[same[2]!] !== undefined) value[same[1]!] = value[same[2]!]!;
      if (gap && value[gap[4]!] !== undefined) value[gap[1]!] = value[gap[4]!]! + Number(gap[2]) * (gap[3] === 'more' ? 1 : -1);
    }
    return shared.split(': ')[1]!.split(' ').map((g) => value[g]).join('');
  }
  if (shared.startsWith('Recover')) {
    const by = Number(/back by (\d+)/.exec(clues.scout!)?.[1] ?? 0);
    const plain = [...clues.decoder!.split(': ')[1]!].map((c) => String.fromCharCode(((c.charCodeAt(0) - 65 - by + 26) % 26) + 65));
    return (clues.medic!.includes('backwards') ? plain.toReversed() : plain).join('');
  }
  return null;
}

/** The sample garden, laid out near a made-up point so that bots can wander over it. */
const HOME = { lat: 12.8, lng: 80.2 };
const METRE = 1 / 111_195;
const spot = (x: number, y: number) => ({ lat: HOME.lat - (y / 5) * METRE, lng: HOME.lng + ((x / 5) * METRE) / Math.cos((HOME.lat * Math.PI) / 180) });

async function wander(b: Bot): Promise<void> {
  const at = { x: Math.random() * 1000, y: Math.random() * 1000 };
  await wait(Math.random() * 8_000);
  while (running) {
    at.x = Math.max(0, Math.min(1000, at.x + (Math.random() - 0.5) * 120));
    at.y = Math.max(0, Math.min(1000, at.y + (Math.random() - 0.5) * 120));
    await b.send({ type: 'locate', on: true, position: { ...spot(at.x, at.y), accuracyM: 8 + Math.random() * 25 } });
    await wait(8_000);
  }
}

async function play(squad: Bot[], codes: Record<string, string>): Promise<void> {
  const by = Object.fromEntries(squad.map((b) => [b.role, b])) as Record<Role, Bot>;
  while (running) {
    const { status } = by.scout.view.match;
    if (status === 'ended') return;
    // Real squads look for the QR codes. Bots are told where to go, and meet the odd closed one.
    const target = status === 'deploy' ? by.scout.view.squad.spawnId! : status === 'finale' ? pick(by.scout.view.stations.filter((s) => s.open)).id : pick(places);
    await Promise.all(squad.map(async (b) => { await wait(Math.random() * 800); await b.send({ type: 'scan', code: codes[target]! }); }));
    if (status === 'deploy') { await wait(1_500); continue; }
    await wait(300);
    if (status === 'finale') {
      const answer = solve(squad, (b) => b.view.core);
      if (answer) await (by.scout.view.core?.stage === 'decode' ? by.gunner : by.decoder).send({ type: 'core.submit', answer });
      await wait(400);
      if (by.scout.view.core?.stage === 'sync') await Promise.all(squad.map((b) => b.send({ type: 'core.sync' })));
    } else {
      const m = by.decoder.view.missions.find((x) => x.status === 'available' && (x.type === 'vault' || x.type === 'cipher'));
      if (m && (await by.scout.send({ type: 'mission.start', missionId: m.id }))) {
        await wait(400);
        const answer = solve(squad, (b) => b.view.missions.find((x) => x.id === m.id));
        if (answer) await by.decoder.send({ type: 'mission.submit', missionId: m.id, answer });
      }
    }
    await by.scout.send({ type: 'pulse' });
    for (let shot = 0; shot < 3 && running; shot++) {
      const rivals = bots.filter((b) => b.squad !== squad && b.view.me.hp > 0 && b.view.me.presence?.stationId === by.gunner.view.me.presence?.stationId);
      const badge = rivals.length ? (await pick(rivals).send<{ token: string }>({ type: 'badge' }))?.token : undefined;
      await by.gunner.send<FireResult>({ type: 'fire', badge });
      await wait(2_050);
    }
    if (by.gunner.view.me.ammo < 3) await by.gunner.send({ type: 'reload' });
    const hurt = by.medic.view.squad.members.find((x) => x.hp < 100 && x.here);
    if (hurt) await by.medic.send({ type: hurt.hp === 0 ? 'revive' : 'heal', targetId: hurt.id });
  }
}

await host('POST', '/api/host/login', { password });
const current = await host<{ campus: Campus; revision: number; codes: Record<string, string> }>('GET', '/api/host/campus');
let ready = current;
if (!keepCampus) {
  const sample = await host<typeof current>('POST', '/api/host/campus/sample', { revision: current.revision });
  const outdoor = sample.campus.buildings.filter((b) => b.outdoor).flatMap((b) => b.floors).flatMap((f) => f.zones.map((z) => ({ id: z.id, aspect: f.aspect })));
  for (const c of sample.campus.checkpoints) { const z = outdoor.find((o) => o.id === c.zoneId); if (z) c.geo = { ...spot(c.position.x * z.aspect, c.position.y), radiusM: 1000 }; }
  ready = await host('PUT', '/api/host/campus', { campus: sample.campus, revision: sample.revision });
}
const { codes } = ready;
const places = ready.campus.checkpoints.filter((c) => c.enabled).map((c) => c.id);
const { code } = await host<{ code: string }>('POST', '/api/host/match', {
  keepSquads: false, config: { ...practiceConfig(), allowIncompleteSquads: false, durationMin: 90, deploymentSec: 5, ringPercents: [], eventEverySec: 30, eventLengthSec: 25, finalePercent: 80, passQrs: 3, gatherSec: 900 },
});

const bots: Bot[] = [];
const joinedAt = performance.now();
await Promise.all(Array.from({ length: squads }, async (_, i) => {
  const squad: Bot[] = [];
  let invite = '';
  for (const role of ROLES) {
    const r = await fetch(`${url}/api/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ matchCode: code, name: `Bot ${i + 1} ${role}`, role, squad: invite ? { mode: 'join', code: invite } : { mode: 'create', name: `Bots ${i + 1}` } }) });
    const { token } = (await r.json()) as { token: string };
    const bot = new Bot(role, squad);
    await bot.connect(token);
    await bot.send({ type: 'locate', on: true });
    invite ||= bot.view.squad.code;
    squad.push(bot);
    bots.push(bot);
  }
}));
console.log(`${bots.length} bots joined in ${((performance.now() - joinedAt) / 1000).toFixed(1)} s`);

const before = await host<{ cpuSec: number }>('GET', '/api/host/metrics');
bytesIn = 0;
const began = performance.now();
await host('POST', '/api/host/command', { type: 'start' });
const uniqueSquads = [...new Set(bots.map((b) => b.squad))];
const games = [...uniqueSquads.map((s) => play(s, codes)), ...bots.map(wander)];
await wait(seconds * 700);
await host('POST', '/api/host/command', { type: 'startFinale' });
const earned = uniqueSquads.filter((s) => s[0]!.view.squad.pass?.code).length;
for (const s of uniqueSquads) {
  if (!s[0]!.view.squad.pass?.code) await host('POST', '/api/host/command', { type: 'givePass', squadId: s[0]!.view.squad.id });
  for (let i = 0; i < 100 && !s[0]!.view.squad.pass?.code; i++) await wait(50);
  await host('POST', '/api/host/command', { type: 'scanPass', code: s[0]!.view.squad.pass!.code });
}
await host('POST', '/api/host/command', { type: 'startChallenge' });
await wait(seconds * 300);
running = false;
await Promise.all(games);
const took = (performance.now() - began) / 1000;
const after = await host<Record<string, number>>('GET', '/api/host/metrics');
if (bots[0]!.view.match.status !== 'ended') await host('POST', '/api/host/command', { type: 'end' });
const [result] = await host<MatchResults[]>('GET', '/api/host/history');
for (const b of bots) b.socket.disconnect();

latencies.sort((a, b) => a - b);
const at = (p: number) => `${latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))]!.toFixed(1)} ms`;
const total = (key: 'hits' | 'knockouts' | 'missions') => result!.players.reduce((n, p) => n + p.stats[key], 0);
console.log({
  players: bots.length, seconds: Math.round(took), commands: latencies.length, commandsPerSecond: Number((latencies.length / took).toFixed(1)),
  latency: { median: at(0.5), p95: at(0.95), p99: at(0.99), worst: at(1) }, timeouts, droppedConnections: bots.reduce((n, b) => n + b.drops, 0), rotations, refusals,
  play: { hits: total('hits'), knockouts: total('knockouts'), passesEarned: earned, squadsWithCore: result!.board.filter((r) => r.core !== null).length, topScore: result!.board[0]!.score, peopleOnEachMap: Math.min(...bots.map((b) => b.people.size)) },
  dataPerPhonePerHour: `${((bytesIn / bots.length / took) * 3600 / 1e6).toFixed(1)} MB`,
  server: { database: after.database, cpuPercent: Math.round(((after.cpuSec! - before.cpuSec) / took) * 100), memoryMb: after.memoryMb, eventLoopP99Ms: Number(after.eventLoopP99Ms!.toFixed(1)), pushMsMean: Number(after.pushMsMean!.toFixed(1)), pushMsMax: Number(after.pushMsMax!.toFixed(1)), saveMsMax: Number(after.saveMsMax!.toFixed(1)), saveErrors: after.saveErrors },
});
if (timeouts || bots.some((b) => b.people.size < bots.length) || bots.some((b) => b.drops) || after.saveErrors) process.exitCode = 1;
process.exit();
