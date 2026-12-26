/*
 * Plays a match with up to 160 bots over real sockets and reports how the server coped.
 *
 *   npm run simulate -- --squads 25 --seconds 60                      its own throwaway server and database
 *   npm run simulate -- --squads 25 --shooter --weak --burst --restart
 *   npm run simulate -- --squads 25 --real                             a whole event at human speed, about 80 minutes
 *   HOST_PASSWORD=... npm run simulate -- --url http://localhost:3000   a server that is already running
 *
 * With --url it clears the lobby, and replaces the campus with the sample one unless --keep-campus is given, so never
 * point it at a server that is in use.
 *
 * Bots check their equipment and press ready like everybody else, and earn their own passes: none is given away. They
 * play far faster than people, so this shows what the server can do. It says nothing about mobile coverage, real
 * phones or how a match turns out. `npm run rehearse` looks at that.
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DIAL_MS } from '../src/web/lib/connection.ts';
import { lowCostConfig, practiceConfig, siruseriConfig } from '../src/shared/config.ts';
import { ROLES } from '../src/shared/constants.ts';
import type { Role } from '../src/shared/constants.ts';
import type { Ack, FeedEntry, FireResult, MatchResults, PlayerCommand, PlayerView } from '../src/shared/protocol.ts';
import { ASSUMED } from './rehearse.ts';
import { solve } from './solve.ts';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { Campus } from '../src/shared/campus.ts';

const flag = { type: 'boolean', default: false } as const;
const { values } = parseArgs({ options: {
  url: { type: 'string' }, squads: { type: 'string', default: '25' }, seconds: { type: 'string', default: '60' }, yes: flag, 'keep-campus': flag,
  shooter: flag, weak: flag, burst: flag, restart: flag, crash: flag, real: flag, 'low-data': flag, port: { type: 'string', default: '3399' },
} });
const squads = Math.min(40, Number(values.squads));
const seconds = Number(values.seconds);
const keepCampus = values['keep-campus'];
const PORT = Number(values.port);
/** Several addresses, separated by commas, spread the bots over servers that share one match. */
const urls = (values.url ?? `http://localhost:${PORT}`).split(',');
const url = urls[0]!;
const password = values.url ? process.env.HOST_PASSWORD : 'a throwaway password';
if (!password) throw new Error('Set HOST_PASSWORD to the server’s host password');
if (!urls.every((u) => /\/\/(localhost|127\.0\.0\.1)/.test(u)) && !values.yes) throw new Error('That server is not on this computer. Add --yes if you are sure nobody is using it');
if (values.url && (values.restart || values.crash)) throw new Error('Only a server that this script has started can be restarted by it. Leave out --url');

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const real = values.real;
/** A pause as long as people take, by the same assumptions as the rehearsal. Without --real nobody waits. */
const human = ([low, high]: number[]) => (real ? wait((low! + Math.random() * (high! - low!)) * 1000) : Promise.resolve());
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

let own: ChildProcess | null = null;
process.on('exit', () => own?.kill('SIGKILL'));
const dataDir = values.url ? null : mkdtempSync(join(tmpdir(), 'shadows-sim-'));
async function startOwn(): Promise<void> {
  own = spawn('node', ['dist/server/index.js'], { env: { ...process.env, PORT: String(PORT), HOST_PASSWORD: password, DATA_DIR: dataDir!, DATABASE_URL: '', PUBLIC_URL: '' }, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 200; i++) {
    if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) return;
    await wait(100);
  }
  throw new Error('The server did not start. Run npm run build first');
}
async function stopOwn(signal: NodeJS.Signals): Promise<void> {
  const gone = new Promise((r) => { own!.once('exit', r); });
  own!.kill(signal);
  await gone;
}

let cookie = '';
async function host<T>(method: string, path: string, body?: unknown, at = url): Promise<T> {
  const r = await fetch(at + path, { method, headers: { cookie, 'x-office-shadows': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0]!;
  const data = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(data)}`);
  return data as T;
}

const latencies: number[] = [];
const refusals: Record<string, number> = {};
let accepted = 0;
let timeouts = 0;
let bytesIn = 0;
let bytesOut = 0;
let running = true;
let servers = 0;
let rotations = 0;
/** Challenges that a phone was told are solved. Not one of them may be missing at the end. */
const confirmed = new Set<string>();

class Bot {
  view = {} as PlayerView;
  drops = 0;
  socket!: Socket;
  /** Who this phone would draw on its map. */
  people = new Map<string, unknown>();
  viewAt = 0;
  readonly role: Role;
  readonly squad: Bot[];
  constructor(role: Role, squad: Bot[]) { this.role = role; this.squad = squad; }
  connect(token: string): Promise<void> {
    this.socket = io(urls[(servers += 1) % urls.length]!, { auth: { token }, transports: ['websocket'], forceNew: true, timeout: DIAL_MS, reconnectionDelay: 300, reconnectionDelayMax: 2_000 });
    this.socket.on('view', (v: Partial<PlayerView>) => { Object.assign(this.view, v); this.viewAt = performance.now(); });
    this.socket.on('people', (rows: { id: string; spot: unknown }[]) => { for (const row of rows) if (row.spot) this.people.set(row.id, row.spot); });
    this.socket.on('disconnect', (reason) => { if (running && reason !== 'io client disconnect') this.drops += 1; });
    this.socket.on('rotate', () => { rotations += 1; this.socket.disconnect().connect(); });
    this.socket.on('connect', () => {
      this.socket.io.engine.on('packet', (p: { data?: string }) => { bytesIn += p.data?.length ?? 0; });
      this.socket.io.engine.on('packetCreate', (p: { data?: string }) => { bytesOut += p.data?.length ?? 0; });
    });
    return new Promise((done) => { const check = setInterval(() => { if (this.view.me) { clearInterval(check); done(); } }, 10); });
  }
  /** Sends a command as a phone does: the same id again after a silence, so that nothing counts twice. */
  async send<T = { note: string; correct?: boolean }>(command: PlayerCommand): Promise<T | null> {
    const cid = `${Math.random()}${Math.random()}`;
    if (values.weak) await wait(100 + Math.random() ** 3 * 1_500);
    const began = performance.now();
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const ack = (await this.socket.timeout(8_000).emitWithAck('command', { cid, command })) as Ack<T>;
        latencies.push(performance.now() - began);
        if (ack.ok) { accepted += 1; return ack.data; }
        refusals[ack.code] = (refusals[ack.code] ?? 0) + 1;
        return null;
      } catch { /* The connection went while this was on its way. */ }
    }
    timeouts += 1;
    return null;
  }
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
    await wait(Math.max(8_000, b.view.match.config.mapEverySec * 1_000));
  }
}

/** Mobile data that comes and goes: now and then a phone is away for a few seconds. */
async function flaky(b: Bot): Promise<void> {
  while (running) {
    await wait((real ? 120_000 : 10_000) + Math.random() * (real ? 400_000 : 30_000));
    if (!running) return;
    b.socket.disconnect();
    await wait(500 + Math.random() * 4_000);
    b.socket.connect();
  }
}

async function play(squad: Bot[], codes: Record<string, string>): Promise<void> {
  const by = Object.fromEntries(squad.map((b) => [b.role, b])) as Record<Role, Bot>;
  while (running) {
    const { status } = by.scout.view.match;
    if (status === 'ended') return;
    if (status !== 'finale') { await human(ASSUMED.walkSec); if (status === 'live') await human(ASSUMED.searchSec); }
    if (by.scout.view.match.status !== status) continue;
    // Real squads look for the QR codes. Bots are told where to go, and meet the odd closed one.
    const target = status === 'deploy' ? by.scout.view.squad.spawnId! : status === 'finale' ? pick(cores) : pick(places);
    await Promise.all(squad.map(async (b) => { await wait(Math.random() * (real ? 20_000 : 800)); await b.send({ type: 'scan', code: codes[target]! }); }));
    if (status === 'deploy') { do await wait(1_500); while (real && running && by.scout.view.match.status === 'deploy'); continue; }
    await wait(300);
    if (status === 'finale') {
      await human([30, 100]);
      if (!by.scout.view.core) { await wait(real ? 5_000 : 0); continue; }
      const answer = solve(squad.map((b) => b.view.core));
      if (answer) await (by.scout.view.core?.stage === 'decode' ? by.gunner : by.decoder).send({ type: 'core.submit', answer });
      await wait(400);
      if (by.scout.view.core?.stage === 'sync') await Promise.all(squad.map((b) => b.send({ type: 'core.sync' })));
    } else {
      const m = by.decoder.view.missions.find((x) => (x.status === 'available' || x.status === 'failed') && x.here && !x.blocked && !x.retryAt && x.type !== 'relay' && x.type !== 'question');
      if (m && (await by.scout.send({ type: 'mission.start', missionId: m.id }))) {
        const seen = () => squad.map((b) => b.view.missions.find((x) => x.id === m.id && x.status === 'active'));
        // The code breaker takes several tries. Everything else is solved in one.
        for (let i = 0; i < 9 && running; i++) {
          if (i === 0) await human(ASSUMED.solveShare.map((x) => (x * m.timeLimitSec)));
          await wait(i ? 3_200 : 400);
          const answer = solve(seen());
          if (!answer) break;
          if ((await by.decoder.send<{ correct?: boolean }>({ type: 'mission.submit', missionId: m.id, answer }))?.correct) { confirmed.add(`[${by.decoder.view.squad.name}] “${m.title}”`); break; }
        }
      }
    }
    await by.scout.send({ type: 'pulse' });
    for (let shot = 0; by.gunner.view.match.config.shooter && shot < 3 && running; shot++) {
      const rivals = bots.filter((b) => b.squad !== squad && b.view.me.hp > 0 && b.view.me.presence?.stationId === by.gunner.view.me.presence?.stationId);
      const badge = rivals.length ? (await pick(rivals).send<{ token: string }>({ type: 'badge' }))?.token : undefined;
      await by.gunner.send<FireResult>({ type: 'fire', badge });
      await wait(2_050);
    }
    if (by.gunner.view.match.config.shooter && by.gunner.view.me.ammo < 3) await by.gunner.send({ type: 'reload' });
    const hurt = by.medic.view.squad.members.find((x) => x.hp < 100 && x.here);
    if (hurt) await by.medic.send({ type: hurt.hp === 0 ? 'revive' : 'heal', targetId: hurt.id });
  }
}

if (!values.url) await startOwn();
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
const coreZones = new Set(ready.campus.buildings.flatMap((b) => b.floors.flatMap((f) => f.zones.filter((z) => z.core).map((z) => z.id))));
const cores = ready.campus.checkpoints.filter((c) => c.enabled && coreZones.has(c.zoneId)).map((c) => c.id);
const { code } = await host<{ code: string }>('POST', '/api/host/match', {
  keepSquads: false, config: real ? { ...(values['low-data'] ? lowCostConfig() : siruseriConfig()), shooter: values.shooter, stationCapacity: Math.max(16, Math.ceil(squads / 7) * 4) } : {
    ...practiceConfig(), allowIncompleteSquads: false, durationMin: 90, deploymentSec: 5, ringPercents: [], eventEverySec: 30, eventLengthSec: 25, finalePercent: 80, passQrs: 3, gatherSec: 900,
    ...(values['low-data'] ? { mapEverySec: lowCostConfig().mapEverySec } : {}), shooter: values.shooter, spawnWaves: 1, minTravelSec: 3, stationCapacity: Math.max(16, Math.ceil(squads / 7) * 4),
  },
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
    await bot.send({ type: 'check', camera: 'ok' });
    await bot.send({ type: 'locate', on: true });
    await bot.send({ type: 'ready', ready: true });
    invite ||= bot.view.squad.code;
    squad.push(bot);
    bots.push(bot);
  }
}));
console.log(`${bots.length} bots joined and got ready in ${((performance.now() - joinedAt) / 1000).toFixed(1)} s`);

let cpuBefore = (await host<{ cpuSec: number }>('GET', '/api/host/metrics')).cpuSec;
let cpuUsed = 0;
let saveErrors = 0;
bytesIn = 0;
bytesOut = 0;
latencies.length = 0;
const began = performance.now();
await host('POST', '/api/host/command', { type: 'start' });
const uniqueSquads = [...new Set(bots.map((b) => b.squad))];
const games = [...uniqueSquads.map((s) => play(s, codes)), ...bots.map(wander), ...(values.weak ? bots.map(flaky) : [])];

/** Seconds until every phone has a fresh picture of the match again. */
async function recovered(since: number): Promise<number> {
  // Counted once per phone: on a weak line, the first ones may be gone again before the last one is back.
  const away = new Set(bots);
  while (away.size && performance.now() - since < 60_000) { await wait(50); for (const b of away) if (b.socket.connected && b.viewAt >= since) away.delete(b); }
  return Number(((performance.now() - since) / 1000).toFixed(1));
}
const trouble: Record<string, number> = {};
let earned: Bot[][] = [];
const until = (share: number) => wait(Math.max(0, began + seconds * 1000 * share - performance.now()));

async function emergency(): Promise<void> {
  const stopAt = performance.now();
  await host('POST', '/api/host/command', { type: 'emergency', message: 'Simulated stop' });
  while (bots.some((b) => b.socket.connected && !b.view.clock.emergency) && performance.now() - stopAt < 10_000) await wait(5);
  trouble.emergencyOnEveryPhoneMs = Math.round(performance.now() - stopAt);
  await host('POST', '/api/host/command', { type: 'resume' });
}

if (real) {
  // Nobody hurries this match along. One emergency stop in the middle, and the passes scanned as squads arrive.
  const { deploymentSec, durationMin } = siruseriConfig();
  await wait((deploymentSec + durationMin * 30) * 1000);
  await emergency();
  while (bots[0]!.view.match.status === 'live') await wait(1_000);
  earned = uniqueSquads.filter((s) => s[0]!.view.squad.pass?.code);
  await Promise.all(uniqueSquads.map(async (s) => {
    const pass = s[0]!.view.squad.pass?.code;
    if (!pass) return;
    await human(ASSUMED.walkSec);
    await host('POST', '/api/host/command', { type: 'scanPass', code: pass }).catch((e: Error) => console.log(e.message));
  }));
  while (bots[0]!.view.match.status === 'finale') await wait(1_000);
} else await hurried();

async function hurried(): Promise<void> {
  await until(0.15);
  await host('POST', '/api/host/command', { type: 'skipDeployment' }).catch(() => undefined);
  // Every squad scans the same golden QR code in the same moment. One of them gets the reward.
  const golden = ready.campus.checkpoints.find((c) => c.enabled && !coreZones.has(c.zoneId))!.id;
  await until(0.25);
  await host('POST', '/api/host/command', { type: 'event.plan', kind: 'golden', stationId: golden, startsInSec: 0, lengthSec: 60 }).catch((e: Error) => console.log('No golden QR:', e.message));
  await Promise.all(bots.map((b) => b.send({ type: 'scan', code: codes[golden]! })));
  if (values.burst) {
    await until(0.35);
    const since = performance.now();
    for (const b of bots) b.socket.io.engine.close();
    trouble.everyoneBackAfterBurstSec = await recovered(since);
  }
  if (values.restart || values.crash) {
    await until(0.5);
    cpuUsed += (await host<{ cpuSec: number }>('GET', '/api/host/metrics')).cpuSec - cpuBefore;
    const since = performance.now();
    // A crash gives the server no chance to save anything on its way out.
    await stopOwn(values.crash ? 'SIGKILL' : 'SIGTERM');
    await startOwn();
    trouble.serverBackSec = Number(((performance.now() - since) / 1000).toFixed(1));
    trouble.everyoneBackAfterRestartSec = await recovered(since);
    cpuBefore = 0;
  }
  await until(0.65);
  await emergency();
  await until(0.7);
  await host('POST', '/api/host/command', { type: 'startFinale' });
  await wait(500);
  earned = uniqueSquads.filter((s) => s[0]!.view.squad.pass?.code);
  for (const s of earned) await host('POST', '/api/host/command', { type: 'scanPass', code: s[0]!.view.squad.pass!.code });
  if (earned.length) await host('POST', '/api/host/command', { type: 'startChallenge' });
  await until(1);
}
running = false;
await Promise.all(games);
const took = (performance.now() - began) / 1000;
const after = await host<Record<string, number>>('GET', '/api/host/metrics');
// Several servers share the sign-in, so each can be asked for its own numbers.
const others = await Promise.all(urls.slice(1).map((u) => host<Record<string, number>>('GET', '/api/host/metrics', undefined, u)));
cpuUsed += after.cpuSec! - cpuBefore;
for (const m of [after, ...others]) saveErrors += m.saveErrors!;
for (const b of bots) if (!b.socket.connected) b.socket.connect();
await recovered(performance.now() - 60_000);
// The match ends by itself once every squad with a pass has captured the Core.
await host('POST', '/api/host/command', { type: 'end' }).catch(() => undefined);
await wait(500);
const [result] = await host<MatchResults[]>('GET', '/api/host/history');
/** What the server wrote down, which is what a restart would bring back. */
async function logged(word: string): Promise<string[]> {
  const log: FeedEntry[] = [];
  for (let before = ''; ;) {
    const page = await host<FeedEntry[]>('GET', `/api/host/feed?q=${encodeURIComponent(word)}${before}`);
    log.push(...page);
    if (page.length < 200) return log.map((e) => e.text);
    before = `&before=${page.at(-1)!.seq}`;
  }
}
const solves = (await logged('mission.done')).map((t) => t.match(/^\[.+?\] “.+?”/)?.[0]).filter((t) => t !== undefined);
const goldenWins = (await logged('event.won')).filter((t) => t.includes('Golden')).length;
for (const b of bots) b.socket.disconnect();

latencies.sort((a, b) => a - b);
const at = (p: number) => `${latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))]!.toFixed(1)} ms`;
const total = (key: 'hits' | 'knockouts' | 'missions') => result!.players.reduce((n, p) => n + p.stats[key], 0);
const perHour = (bytes: number) => `${((bytes / bots.length / took) * 3600 / 1e6).toFixed(1)} MB`;
const lost = [...confirmed].filter((x) => !solves.includes(x)).length;
const twice = solves.length - new Set(solves).size;
console.log({
  players: bots.length, seconds: Math.round(took), accepted, refused: Object.values(refusals).reduce((a, b) => a + b, 0), refusals, commandsPerSecond: Number((latencies.length / took).toFixed(1)),
  latency: { median: at(0.5), p95: at(0.95), p99: at(0.99), worst: at(1) }, gaveUp: timeouts, droppedConnections: bots.reduce((n, b) => n + b.drops, 0), rotations, ...trouble,
  play: { hits: total('hits'), knockouts: total('knockouts'), confirmedSolves: confirmed.size, passesEarned: earned.length, passesGiven: 0, squadsWithCore: result!.board.filter((r) => r.core !== null).length, topScore: result!.board[0]!.score, peopleOnEachMap: Math.min(...bots.map((b) => b.people.size)) },
  integrity: { confirmedSolvesLost: lost, solvesCountedTwice: twice, goldenRewards: goldenWins, saveErrors },
  dataPerPhonePerHour: { down: perHour(bytesIn), up: perHour(bytesOut) },
  server: { database: after.database, cpuPercent: Math.round((cpuUsed / took) * 100), memoryMb: after.memoryMb, eventLoopP99Ms: Number(after.eventLoopP99Ms!.toFixed(1)), pushMsMean: Number(after.pushMsMean!.toFixed(1)), pushMsMax: Number(after.pushMsMax!.toFixed(1)), saveMsMax: Number(after.saveMsMax!.toFixed(1)) },
  ...(urls.length > 1 ? { sharedDatabase: [after, ...others].map((m) => ({ readMb: Math.round(m.readBytes! / 1e5) / 10, writtenMb: Math.round(m.writtenBytes! / 1e5) / 10, cpuSec: Math.round(m.cpuSec!), memoryMb: m.memoryMb })) } : {}),
});
const calm = !values.weak && !values.burst && !values.restart && !values.crash;
if (lost || twice || (!real && goldenWins !== 1) || saveErrors || (calm && (timeouts || bots.some((b) => b.drops) || bots.some((b) => b.people.size < bots.length)))) process.exitCode = 1;
if (own) { await stopOwn('SIGTERM'); rmSync(dataDir!, { recursive: true, force: true }); }
process.exit();
