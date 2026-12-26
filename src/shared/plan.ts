import { allZones, inPlay, stationNumbers } from './campus.ts';
import type { Campus, Checkpoint, MissionDef } from './campus.ts';
import type { GameConfig } from './config.ts';
import { MISSION_INFO } from './constants.ts';

/* Can a squad still collect enough QR codes for the pass? Worked out before a match from the map and the rules. */

/** The time limit a squad gets for a challenge, in seconds. 0 is no limit. */
export const limitSec = (def: Pick<MissionDef, 'type' | 'difficulty' | 'timeLimitSec'>, config: Pick<GameConfig, 'levelLimitSec'>): number => {
  if (def.timeLimitSec) return def.timeLimitSec;
  const own = MISSION_INFO[def.type].limitSec;
  return own && (config.levelLimitSec[def.difficulty - 1] || own);
};

/** An estimate, not a promise: squads that solve a challenge at all usually need a good part of its time. */
const TYPICAL_SHARE = 0.6;
const QUICK_SEC = 60;
export const typicalSec = (def: MissionDef, config: GameConfig): number =>
  def.type === 'relay' ? def.route.length * config.walkSec : Math.max(QUICK_SEC, limitSec(def, config) * TYPICAL_SHARE);

export interface Job { need: number; by: number }
/** The largest number of jobs that can be finished in time, one after the other (Moore and Hodgson's method). */
export function mostInTime(jobs: Job[], from = 0): number {
  const taken: number[] = [];
  let at = from;
  for (const job of jobs.toSorted((a, b) => a.by - b.by)) {
    taken.push(job.need);
    at += job.need;
    if (at <= job.by) continue;
    const longest = taken.indexOf(Math.max(...taken));
    at -= taken[longest]!;
    taken.splice(longest, 1);
  }
  return taken.length;
}

export interface PlanStage { name: string; atMin: number; stations: number[]; closing: number[] }
export interface PassPlan {
  needed: number;
  /** What is usable from the start, and after each closure. */
  stages: PlanStage[];
  /** Different QR codes a steady squad could solve in the time there is. */
  likely: number;
  problems: string[];
  warnings: string[];
}

const SEC = 1000;

export function passPlan(campus: Campus, config: GameConfig): PassPlan {
  const length = config.durationMin * 60 * SEC;
  const zones = new Map(allZones(campus).map((z) => [z.zone.id, z.zone]));
  const stations = new Map(campus.checkpoints.map((c) => [c.id, c]));
  const numbers = stationNumbers(campus);
  const finale = (length * config.finalePercent) / 100;
  const closes = (c: Checkpoint): number => {
    const zone = zones.get(c.zoneId)!;
    const percent = zone.core ? undefined : config.ringPercents[zone.closesAtRing - 1];
    return percent === undefined ? finale : (length * percent) / 100;
  };
  const usable = (c: Checkpoint | undefined) => Boolean(c?.enabled && inPlay(c, zones.get(c.zoneId)));
  const fits = (def: MissionDef, at: number): boolean => {
    const buffer = config.walkBufferSec * SEC;
    if (def.type === 'relay') {
      return def.route.every((id, i) => { const stop = stations.get(id); return usable(stop) && closes(stop!) >= at + (i + 1) * config.walkSec * SEC + buffer; });
    }
    return closes(stations.get(def.checkpointId)!) - at >= limitSec(def, config) * SEC + buffer;
  };
  const enabled = campus.missions.filter((m) => m.enabled && usable(stations.get(m.checkpointId)));
  const at = (time: number): string[] => [...new Set(enabled.filter((m) => fits(m, time)).map((m) => m.checkpointId))];
  const named = (ids: string[]) => ids.map((id) => numbers.get(id)!).sort((a, b) => a - b);

  const times = [{ name: 'Start of play', time: 0 }, ...config.ringPercents.map((p, i) => ({ name: `Zone closes ${i + 1}`, time: (length * p) / 100 })), { name: 'Finale', time: finale }];
  const open = (time: number) => campus.checkpoints.filter((c) => usable(c) && enabled.some((m) => m.checkpointId === c.id) && closes(c) > time).map((c) => c.id);
  const stages = times.map(({ name, time }, i) => {
    const before = i === 0 ? [] : open(times[i - 1]!.time);
    const now = open(time);
    return { name, atMin: Math.round(time / 6000) / 10, stations: named(now), closing: named(before.filter((id) => !now.includes(id))) };
  });

  const start = at(0);
  const jobs = (need: (def: MissionDef) => number): Job[] => start.map((id) => ({
    need: (config.walkSec + Math.min(...enabled.filter((m) => m.checkpointId === id && fits(m, 0)).map(need))) * SEC,
    by: closes(stations.get(id)!),
  }));
  const likely = mostInTime(jobs((def) => typicalSec(def, config)));
  const best = mostInTime(jobs((def) => (def.type === 'relay' ? typicalSec(def, config) : QUICK_SEC)));
  const problems: string[] = [];
  const warnings: string[] = [];
  const { passQrs: needed } = config;
  if (config.hunt) {
    const without = campus.missions.filter((m) => m.enabled && m.type === 'relay' && !enabled.some((x) => x.id === m.id && fits(x, 0)));
    if (without.length) warnings.push(`These courier routes cannot be finished, because a stop is switched off or closes too soon: ${without.map((m) => m.title).join(', ')}.`);
    const fix = 'Switch on more stations, close zones later, shorten the time limits, or lower the number under Rules';
    if (start.length < needed) problems.push(`The pass needs ${needed} solved QR codes, but only ${start.length} have a mission that can be finished before they close. ${fix}.`);
    else if (best < needed && !config.practice) problems.push(`The pass needs ${needed} solved QR codes, but even a very fast squad has time for only ${best}. ${fix}.`);
    else if (likely < needed) warnings.push(`The pass needs ${needed} solved QR codes. A steady squad has time for about ${likely}, so few may qualify. ${fix}.`);
    stages.slice(1, -1).forEach((stage) => {
      if (stage.stations.length < needed) warnings.push(`After “${stage.name}” at minute ${stage.atMin}, ${stage.stations.length} QR codes are left. A squad that has solved none by then can only qualify with catch-up challenges.`);
    });
  }
  return { needed, stages, likely, problems, warnings };
}
