import { reviewProblems } from '../../shared/campus.ts';
import { ROLE_INFO, SHOOTER, SQUAD_SIZE } from '../../shared/constants.ts';
import type { ReadyIssue } from '../../shared/protocol.ts';
import type { Engine } from './engine.ts';
import { must } from './state.ts';
import type { Player } from './state.ts';

/* Is every phone fit to play? Checked on the server before a full match, and shown to players and the Game Master. */

const ISSUES = {
  offline: { text: 'Offline', fix: 'Ask them to open the game on their phone', fallback: 'The others stand in for this role after 3 minutes' },
  location: { text: 'Location is not shared', fix: 'They turn on location, or you let them play with QR codes only', fallback: 'Plays with QR codes only. Nothing turns on location for them' },
  scanner: { text: 'Camera not checked', fix: 'They run the equipment check, or you let them type codes', fallback: 'Types the code under each QR' },
  shooter: { text: 'No camera for shooting', fix: 'They allow the camera, or swap roles', fallback: 'Plays every other part of The Boss, without shooting' },
  ready: { text: 'Has not pressed “I’m ready”', fix: 'They check their phone and press it', fallback: 'Starts anyway' },
} as const;
export type IssueKey = keyof typeof ISSUES;

export const canScan = (p: Player): boolean => p.check?.camera === 'ok' || Boolean(p.typed);

export function issuesOf(e: Engine, p: Player): ReadyIssue[] {
  const { config } = e.state;
  const keys: IssueKey[] = [];
  if (!p.online) keys.push('offline');
  if (e.mustShare(p) && !p.sharing) keys.push('location');
  if (config.shooter && p.role === SHOOTER && p.check?.camera !== 'ok') keys.push('shooter');
  else if (!canScan(p)) keys.push('scanner');
  if (!p.ready) keys.push('ready');
  return keys.map((key) => ({ key, ...ISSUES[key] }));
}

/** Practice matches start with whoever is there. */
export const readinessApplies = (e: Engine): boolean => !e.state.config.practice;

/** Things that no override can wave through. */
export function rosterProblems(e: Engine): string[] {
  const { config, squads } = e.state;
  const all = Object.values(squads);
  const problems: string[] = [];
  if (all.length === 0) problems.push('No squads have joined yet.');
  if (!config.practice && all.length === 1) problems.push('A full match needs at least two squads.');
  if (!config.allowIncompleteSquads) {
    const short = all.filter((q) => new Set(e.members(q.id).map((m) => m.role)).size < SQUAD_SIZE);
    if (short.length) problems.push(`These squads need four members with four different roles: ${short.map((q) => q.name).join(', ')}.`);
  }
  if (!config.practice) problems.push(...reviewProblems(e.content.campus));
  return problems;
}

export function notReady(e: Engine): { player: Player; issues: ReadyIssue[] }[] {
  if (!readinessApplies(e)) return [];
  return Object.values(e.state.players).map((player) => ({ player, issues: issuesOf(e, player) })).filter((x) => x.issues.length > 0);
}

/** Starts without everyone being ready. Each gap gets a way to play that works, and all of it is written down. */
export function override(e: Engine, reason: string): void {
  for (const { player: p, issues } of notReady(e)) {
    const keys = new Set(issues.map((i) => i.key));
    if (keys.has('location')) p.excused = true;
    if (keys.has('scanner') || keys.has('shooter')) p.typed = true;
    e.emit({ host: true }, 'override', `Started without ${p.name} being ready. ${issues.map((i) => `${i.text}: ${i.fallback}`).join('. ')}. Reason: ${reason}`, 'warn', { playerId: p.id });
  }
}

/** A new phone, a new role or a new rule means that everything has to be checked again. */
export function recheck(p: Player, { phone }: { phone: boolean }): void {
  p.ready = false;
  if (!phone) return;
  p.check = null;
  p.sharing = false;
  p.spot = null;
  if (p.place?.gps) p.place = null;
}

export function getReady(e: Engine, p: Player, ready: boolean): unknown {
  must(e.state.status === 'lobby', 'started', 'The match has started');
  if (ready) {
    must(!e.mustShare(p) || p.sharing, 'location_off', 'Turn on location first');
    if (readinessApplies(e)) {
      const [issue] = issuesOf(e, p).filter((i) => i.key === 'scanner' || i.key === 'shooter');
      must(!issue, 'not_checked', issue?.key === 'shooter' ? `${ROLE_INFO[SHOOTER].name} needs a working camera in this match. Check your camera, or swap roles` : 'Check your camera first');
    }
  }
  p.ready = ready;
  return { note: ready ? 'You are ready' : 'Not ready' };
}
