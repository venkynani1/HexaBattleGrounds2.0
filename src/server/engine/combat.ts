import { SHOOTER } from '../../shared/constants.ts';
import type { FireResult } from '../../shared/protocol.ts';
import { isFull } from './crowd.ts';
import type { Engine } from './engine.ts';
import { clue } from './hunt.ts';
import { LIVE_PREFIX, readLiveBadge, stripPrefix, TAG_PREFIX } from './ids.ts';
import { matches, soloPuzzle } from './puzzles.ts';
import { must } from './state.ts';
import type { Player, Squad } from './state.ts';

/** Repeat knockouts of the same person within this time still count, but score nothing. */
const REPEAT_KNOCKOUT_MS = 300_000;
const PULSE_COOLDOWN_MS = 90_000;
const PULSE_LENGTH_MS = 30_000;
const RECOVERY_BONUS_MS = 15_000;

/**
 * Every check happens here, on the server. The phone only reports which badge its camera saw. An accepted shot
 * always costs a round, hit or miss, so firing blindly is never free.
 */
/** A shield takes damage first. Returns the health that was really lost. */
export function wound(p: Player, damage: number): number {
  const taken = Math.min(p.hp, Math.max(0, damage - p.shield));
  p.shield = Math.max(0, p.shield - damage);
  p.hp -= taken;
  return taken;
}

/** What a challenge takes from a player when it goes wrong. */
export function penalise(e: Engine, p: Player, damage: number): number {
  if (p.hp <= 0 || damage === 0) return 0;
  const taken = wound(p, damage);
  if (p.hp === 0) {
    fallDown(e, p);
    e.emit({ playerId: p.id }, 'down', 'That challenge knocked you out. Stay where you are until you recover', 'bad');
  } else if (taken) e.emit({ playerId: p.id }, 'hurt', `You lost ${taken} HP`, 'bad');
  return taken;
}

/** A trigger pulled longer ago than this was held up by a bad connection. Nobody should be hit by the past. */
const STALE_SHOT_MS = 4_000;
export const quietUntil = (e: Engine, zoneId: string): number | null =>
  e.state.quiet?.filter((q) => (q.zoneId === null || q.zoneId === zoneId) && q.from <= e.clock && q.until > e.clock).reduce<number | null>((n, q) => Math.max(n ?? 0, q.until), null) ?? null;

export function fire(e: Engine, p: Player, squad: Squad, badge: string | undefined, at?: number): FireResult {
  const { config } = e.state;
  must(config.shooter, 'no_shooter', 'There is no shooting in this match');
  e.requireRole(p, SHOOTER);
  e.requireActive(p);
  const here = e.requirePresence(p);
  must(here.zone.combat, 'no_combat', `Combat is off in ${here.zone.name}`);
  must(at === undefined || (e.clock - at <= STALE_SHOT_MS && at - e.clock <= STALE_SHOT_MS), 'stale', 'Your connection was slow, so that shot did not count. No round was used');
  must(quietUntil(e, here.zone.id) === null, 'quiet', 'No shooting here for now. The Game Master has called a break');
  must(!isFull(e, here.station), 'crowded', 'Too many people are here to shoot safely. No round was used');
  must(!p.noTarget, 'opted_out', 'You have opted out of combat, so you cannot shoot either');
  must(p.reloadUntil <= e.clock, 'reloading', 'Still reloading');
  must(p.nextShotAt <= e.clock, 'cooldown', 'The weapon is still cycling');
  must(p.ammo > 0, 'empty', 'Out of ammo. Reload');

  p.ammo -= 1;
  p.nextShotAt = e.clock + config.fireCooldownSec * 1000;
  p.protectedUntil = 0;
  p.stats.shots += 1;
  const miss = (reason: string): FireResult => ({ hit: false, reason, ammo: p.ammo });

  if (!badge) return miss('No target in the sight');
  const found = findTarget(e, badge);
  if ('reason' in found) return miss(found.reason);
  const { target } = found;
  if (target.squadId === p.squadId) return miss('That is your own squad');
  if (target.hp <= 0) return miss(`${target.name} is already down`);
  if (e.presence(target)?.zone.id !== here.zone.id) return miss('That player is not checked in here');
  if (target.noTarget) return miss(`${target.name} is not taking part in combat`);
  if (target.protectedUntil > e.clock) return miss(`${target.name} is protected for a few seconds`);

  const absorbed = Math.min(target.shield, config.damage);
  target.shield -= absorbed;
  target.hp = Math.max(0, target.hp - (config.damage - absorbed));
  p.stats.hits += 1;
  const knockedOut = target.hp === 0;
  if (knockedOut) knockOut(e, p, squad, target);
  else e.emit({ playerId: target.id }, 'hit', absorbed === config.damage ? `Your shield stopped a shot from ${p.name}` : `Hit by ${p.name}. ${target.hp} HP left`, 'bad', { by: p.id });
  return { hit: true, reason: knockedOut ? 'Knockout' : 'Hit', targetName: target.name, damage: config.damage - absorbed, targetHp: target.hp, knockedOut, ammo: p.ammo };
}

function findTarget(e: Engine, badge: string): { target: Player } | { reason: string } {
  const { config, secret, players } = e.state;
  const text = badge.trim();
  if (text.toUpperCase().startsWith(LIVE_PREFIX)) {
    if (config.badgeMode === 'printed') return { reason: 'This match uses printed badges' };
    const live = readLiveBadge(secret, text, e.clock, config.badgeRotationSec * 1000);
    if (!live) return { reason: 'That is not a valid badge' };
    if (!live.fresh) return { reason: 'That badge has expired' };
    const target = players[live.playerId];
    return target ? { target } : { reason: 'That player has left' };
  }
  if (!text.toUpperCase().startsWith(TAG_PREFIX)) return { reason: 'That is not a target badge' };
  if (config.badgeMode === 'live') return { reason: 'This match uses live badges' };
  const code = stripPrefix(text, TAG_PREFIX);
  const target = Object.values(players).find((q) => q.badgeTag === code);
  return target ? { target } : { reason: 'Nobody has linked that badge' };
}

export function fallDown(e: Engine, target: Player): void {
  const puzzle = soloPuzzle(e.random, false);
  target.recoverAt = e.clock + e.state.config.recoverySec * 1000;
  target.recovery = { ...puzzle, retryAt: 0, used: false };
  target.stats.downs += 1;
}

function knockOut(e: Engine, p: Player, squad: Squad, target: Player): void {
  const { config, knockoutLog } = e.state;
  fallDown(e, target);
  p.stats.knockouts += 1;
  squad.knockouts += 1;
  const key = `${squad.id}:${target.id}`;
  const last = knockoutLog[key];
  const scores = last === undefined || e.clock - last >= REPEAT_KNOCKOUT_MS;
  if (scores) {
    knockoutLog[key] = e.clock;
    e.score(squad, config.points.knockout);
  }
  const theirs = e.squad(target.squadId);
  e.emit({ playerId: target.id }, 'down', `${p.name} knocked you out. Stay where you are`, 'bad', { by: p.id });
  e.emit({ all: true }, 'knockout', `${squad.name} knocked out ${target.name} of ${theirs.name}`, 'info', { by: p.id, target: target.id, scores });
}

export function reload(e: Engine, p: Player): unknown {
  e.requireRole(p, SHOOTER);
  e.requireActive(p);
  must(p.reloadUntil <= e.clock, 'reloading', 'Already reloading');
  must(p.ammo < e.state.config.ammo, 'full_ammo', 'The magazine is full');
  // The rounds arrive now but cannot be fired until the reload finishes.
  p.ammo = e.state.config.ammo;
  p.reloadUntil = e.clock + e.state.config.reloadSec * 1000;
  return { note: 'Reloading' };
}

const medicCooldown = (e: Engine, seconds: number): number =>
  seconds * 1000 * (e.state.events.some((ev) => ev.kind === 'field_hospital' && ev.until > e.clock) ? 0.5 : 1);

function patient(e: Engine, p: Player, targetId: string): Player {
  e.requireRole(p, 'medic');
  e.requireActive(p);
  const here = e.requirePresence(p);
  const target = e.state.players[targetId];
  must(target && target.squadId === p.squadId, 'bad_target', 'You can only treat your own squad');
  must(e.presence(target)?.zone.id === here.zone.id, 'not_here', `${target.name} is not checked in here`);
  return target;
}

export function heal(e: Engine, p: Player, targetId: string): unknown {
  const target = patient(e, p, targetId);
  const { config } = e.state;
  must(target.hp > 0, 'down', `${target.name} needs reviving`);
  must(target.hp < config.maxHp, 'full_hp', `${target.name} has full health`);
  must(p.skillAt <= e.clock, 'cooldown', 'Your med-gun is recharging');
  const before = target.hp;
  target.hp = Math.min(config.maxHp, target.hp + config.healAmount);
  p.skillAt = e.clock + medicCooldown(e, config.healCooldownSec);
  p.stats.healed += target.hp - before;
  if (target.id !== p.id) e.emit({ playerId: target.id }, 'healed', `${p.name} healed you to ${target.hp} HP`, 'good');
  return { note: `${target.name} is at ${target.hp} HP` };
}

export function revive(e: Engine, p: Player, targetId: string): unknown {
  const target = patient(e, p, targetId);
  must(target.hp === 0, 'not_down', `${target.name} is still standing`);
  must(p.reviveAt <= e.clock, 'cooldown', 'Your revive is recharging');
  p.reviveAt = e.clock + medicCooldown(e, e.state.config.reviveCooldownSec);
  p.stats.revives += 1;
  stand(e, target, e.clock);
  e.emit({ playerId: target.id }, 'revived', `${p.name} revived you`, 'good');
  return { note: `${target.name} is back in play` };
}

function stand(e: Engine, target: Player, at: number): void {
  target.hp = e.state.config.recoveryHp;
  target.recoverAt = null;
  target.recovery = null;
  target.helpers = {};
  target.protectedUntil = at + e.state.config.protectionSec * 1000;
}

/** Two squad mates can do together what The Clutch does alone. The person who is down does not have to do anything. */
const HELPERS = 2;
export const whereDown = (p: Player): string | null => (p.hp === 0 ? p.lastStationId : null);
export function canHelp(e: Engine, p: Player, target: Player): boolean {
  if (!e.state.config.helpUp || p.id === target.id || p.squadId !== target.squadId || p.hp <= 0 || target.hp > 0) return false;
  const here = e.presence(p);
  const there = whereDown(target);
  return Boolean(here && there && e.findStation(there)?.zoneId === here.zone.id);
}
export function helpUp(e: Engine, p: Player, targetId: string): unknown {
  e.requireActive(p);
  must(e.state.config.helpUp, 'off', 'Only The Clutch can revive in this match');
  const target = e.state.players[targetId];
  must(target && target.squadId === p.squadId && target.id !== p.id, 'bad_target', 'You can only help your own squad');
  must(target.hp === 0, 'not_down', `${target.name} is still standing`);
  e.requirePresence(p);
  must(canHelp(e, p, target), 'not_here', `Check in at the station where ${target.name} went down`);
  const window = e.state.config.syncWindowSec * 1000;
  const helpers = Object.fromEntries(Object.entries(target.helpers ?? {}).filter(([id, at]) => { const q = e.state.players[id]; return at > e.clock - window && q && canHelp(e, q, target); }));
  helpers[p.id] = e.clock;
  target.helpers = helpers;
  if (Object.keys(helpers).length < HELPERS) {
    e.emit({ squadId: p.squadId }, 'help', `${p.name} is helping ${target.name} up. One more person at that station can finish it within ${e.state.config.syncWindowSec} seconds`, 'info');
    return { note: 'One more squad mate has to press too' };
  }
  for (const id of Object.keys(helpers)) e.player(id).stats.revives += 1;
  stand(e, target, e.clock);
  e.emit({ squadId: p.squadId }, 'revived', `${target.name} is back on their feet`, 'good');
  return { note: `${target.name} is back in play` };
}

export function recoverPlayers(e: Engine): void {
  for (const p of Object.values(e.state.players)) {
    if (p.recoverAt === null || p.recoverAt > e.clock) continue;
    stand(e, p, p.recoverAt);
    e.emit({ playerId: p.id }, 'recovered', 'You are back in play', 'good');
  }
}

/** Knocked-out players can shorten the wait once by solving a small puzzle where they stand. */
export function solveRecovery(e: Engine, p: Player, answer: string): unknown {
  must(!e.paused, 'paused', 'The match is paused');
  must(p.hp === 0 && p.recoverAt !== null && p.recovery, 'not_down', 'You are not knocked out');
  const { recovery } = p;
  must(!recovery.used, 'used', 'You have already sped up this recovery');
  must(recovery.retryAt <= e.clock, 'locked', 'Wait a moment before trying again');
  if (!matches([recovery.answer], answer)) {
    p.recovery = { ...soloPuzzle(e.random, false), retryAt: e.clock + 5_000, used: false };
    return { note: 'Not right. Here is another one', correct: false };
  }
  recovery.used = true;
  p.recoverAt -= RECOVERY_BONUS_MS;
  recoverPlayers(e);
  return { note: '15 seconds faster', correct: true };
}

/** Tells the squad how many rivals are checked in to each open zone. Never who they are. */
export function pulse(e: Engine, p: Player, squad: Squad): unknown {
  e.requireRole(p, 'scout');
  e.requireActive(p);
  must(!e.state.events.some((ev) => ev.kind === 'blackout' && ev.until > e.clock), 'jammed', 'A signal blackout is jamming your pulse');
  must(p.pulseAt <= e.clock, 'cooldown', 'The pulse is recharging');
  // With every rival on the map already, the pulse finds QR codes instead.
  if (e.state.config.hunt) return clue(e, p, squad);
  const counts = new Map<string, number>();
  for (const other of Object.values(e.state.players)) {
    if (other.squadId === squad.id || other.hp <= 0) continue;
    const zone = e.presence(other)?.zone.id;
    if (zone) counts.set(zone, (counts.get(zone) ?? 0) + 1);
  }
  squad.pulse = { until: e.clock + PULSE_LENGTH_MS, zones: [...counts].map(([zoneId, count]) => ({ zoneId, count })) };
  p.pulseAt = e.clock + PULSE_COOLDOWN_MS;
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return { note: total ? `${total} rival signals. Check the map` : 'No rival signals' };
}
