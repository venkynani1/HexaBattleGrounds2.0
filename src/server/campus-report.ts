import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { allZones, campusProblems, CampusSchema, inPlay, reviewProblems, stationNumbers } from '../shared/campus.ts';
import type { Campus } from '../shared/campus.ts';
import type { GameConfig } from '../shared/config.ts';
import { passPlan } from '../shared/plan.ts';
import type { CampusReport } from '../shared/protocol.ts';

/** What the Game Master should know before making `campus` the current one. Changes nothing. */
export function campusReport(campus: Campus, current: Campus, codes: Record<string, string>, config: GameConfig): CampusReport {
  const zones = new Map(allZones(campus).map((z) => [z.zone.id, z.zone]));
  const open = campus.checkpoints.filter((c) => c.enabled && inPlay(c, zones.get(c.zoneId)));
  const plan = passPlan(campus, config);
  const old = new Map(current.checkpoints.map((c) => [c.id, c]));
  const oldNumbers = stationNumbers(current);
  const numbers = stationNumbers(campus);
  const stay = campus.checkpoints.filter((c) => old.has(c.id));
  return {
    stations: campus.checkpoints.length, open: open.length, missions: campus.missions.filter((m) => m.enabled).length,
    waiting: campus.checkpoints.filter((c) => c.approved === false).length,
    restricted: [...zones.values()].filter((z) => z.kind === 'restricted').length,
    problems: [...campusProblems(campus, config.ringPercents.length), ...plan.problems],
    review: reviewProblems(campus), warnings: plan.warnings,
    added: campus.checkpoints.filter((c) => !old.has(c.id)).map((c) => c.label), removed: current.checkpoints.filter((c) => !campus.checkpoints.some((n) => n.id === c.id)).map((c) => c.label),
    // A poster still works when its station keeps both the code inside it and the number on it.
    postersKept: stay.filter((c) => codes[c.id] && numbers.get(c.id) === oldNumbers.get(c.id)).length,
    renumbered: stay.filter((c) => numbers.get(c.id) !== oldNumbers.get(c.id)).map((c) => c.label),
  };
}

/**
 * Campus files that came with this copy of the game, in a folder that Git ignores. They are only ever offered. Nothing
 * here is loaded by itself, at the start or after an update.
 */
export async function templates(folder: string): Promise<{ file: string; name: string; stations: number }[]> {
  const files = (await readdir(folder).catch(() => [])).filter((f) => /^[\w -]+(\.[\w -]+)*\.json$/.test(f)).sort().slice(0, 30);
  const found = await Promise.all(files.map(async (file) => {
    const campus = await readTemplate(folder, file);
    return campus ? [{ file, name: campus.name, stations: campus.checkpoints.length }] : [];
  }));
  return found.flat();
}
export async function readTemplate(folder: string, file: string): Promise<Campus | null> {
  try {
    const parsed = JSON.parse(await readFile(join(folder, file), 'utf8')) as { campus?: unknown };
    return CampusSchema.parse(parsed.campus ?? parsed);
  } catch { return null; }
}
