import { mostInTime, typicalSec } from '../../shared/plan.ts';
import type { Engine } from './engine.ts';
import { solvedStations } from './hunt.ts';
import { endsAt, seriesAt, startBlock } from './missions.ts';
import type { Squad } from './state.ts';

/* How a squad stands with its pass. `impossible` is arithmetic. `risk` is only an estimate of time, and is labelled so. */

export interface Outlook {
  state: 'none' | 'passed' | 'ok' | 'risk' | 'impossible';
  needed: number;
  /** Different QR codes solved, and credits from catch-ups, which are counted apart. */
  solved: number; credits: number;
  /** Open QR codes that the squad has not solved and could still finish in time. None of them is counted in `solved`. */
  remaining: number;
  /** How many of those a steady squad has time for. */
  likely: number;
}

export function outlook(e: Engine, squad: Squad): Outlook {
  const { config, status } = e.state;
  const done = solvedStations(e, squad);
  const base = { needed: config.passQrs, solved: done.size, credits: squad.catchup?.credits ?? 0, remaining: 0, likely: 0 };
  if (!config.hunt || status === 'lobby') return { ...base, state: 'none' };
  if (squad.pass) return { ...base, state: 'passed' };
  if (status !== 'live' && status !== 'deploy') return { ...base, state: 'impossible' };
  const from = Math.max(e.clock, e.state.timeline!.liveAt);
  const jobs = e.openStations().filter((c) => !done.has(c.id)).flatMap((station) => {
    const { defs, next, readyAt } = seriesAt(e, squad, station.id);
    const by = endsAt(e, station);
    if (defs.some((d) => squad.missions[d.id]?.status === 'active')) return [{ need: 60_000, by }];
    // Courier routes and time limits are checked from the moment the cooldown is over.
    if (!next || startBlock(e, next, Math.max(from, readyAt))) return [];
    return [{ need: config.walkSec * 1000 + typicalSec(next, config) * 1000, by }];
  });
  const missing = base.needed - base.solved - base.credits;
  const likely = mostInTime(jobs, from);
  return { ...base, remaining: jobs.length, likely, state: jobs.length < missing ? 'impossible' : likely < missing ? 'risk' : 'ok' };
}

/** Tells the Game Master, and for the final verdict the squad too, once each time it gets worse. */
export function watchOutlooks(e: Engine): void {
  if (!e.state.config.hunt || e.state.status !== 'live') return;
  for (const squad of Object.values(e.state.squads)) {
    const o = outlook(e, squad);
    const level = o.state === 'risk' || o.state === 'impossible' ? o.state : null;
    if (level === (squad.warned ?? null)) continue;
    const worse = level === 'impossible' || (level === 'risk' && !squad.warned);
    squad.warned = level;
    if (!worse) continue;
    const have = `${o.solved + o.credits} of ${o.needed}`;
    if (level === 'risk') {
      e.emit({ host: true }, 'outlook', `${squad.name} may run out of time for the pass: ${have} so far, and time for about ${o.likely} more`, 'warn', { squadId: squad.id });
      continue;
    }
    const missing = o.needed - o.solved - o.credits - o.remaining;
    e.emit({ host: true }, 'outlook', `${squad.name} can no longer earn the pass with the open QR codes: ${have} so far, ${o.remaining} left. ${e.state.config.catchUp ? `They can do ${missing} catch-up ${missing === 1 ? 'challenge' : 'challenges'}` : 'Open more stations, or give them a pass'}`, 'bad', { squadId: squad.id });
    if (e.state.config.catchUp) e.emit({ squadId: squad.id }, 'outlook', `Too few QR codes are left for your pass. You can make up ${missing} with catch-up ${missing === 1 ? 'a challenge' : 'challenges'} at any open station`.replace('catch-up a challenge', 'a catch-up challenge'), 'warn');
  }
}
