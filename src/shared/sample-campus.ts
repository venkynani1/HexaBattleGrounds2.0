import type { Campus, Checkpoint, MissionDef, Zone } from './campus.ts';

/*
 * An invented site for demos and tests. It is flagged `sample`, and every screen says so. Real campuses are drawn
 * in the Game Master's editor and stay in the database.
 */

const rect = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

const zone = (id: string, name: string, box: [number, number, number, number], ring: number, extra: Partial<Zone> = {}): Zone => ({
  id, name, kind: 'play', polygon: rect(...box), combat: true, spawn: false, core: false, closesAtRing: ring, ...extra,
});
const restricted = (id: string, name: string, box: [number, number, number, number]): Zone =>
  zone(id, name, box, 0, { kind: 'restricted', combat: false });
const station = (id: string, zoneId: string, label: string, x: number, y: number, loot = true): Checkpoint => ({
  id, zoneId, label, position: { x, y }, enabled: true, loot, geo: null,
});
const mission = (id: string, checkpointId: string, type: MissionDef['type'], title: string, points: number, extra: Partial<MissionDef> = {}): MissionDef => ({
  id, checkpointId, type, title, points, brief: '', minPresent: 2, timeLimitSec: 0, difficulty: 1, enabled: true, question: '', answers: [], route: [], ...extra,
});

export const sampleCampus = (): Campus => ({
  name: 'Sample campus',
  sample: true,
  buildings: [
    {
      id: 'b-atlas', name: 'Atlas House', code: 'A', outdoor: false,
      floors: [
        {
          id: 'f-atlas-0', name: 'Ground floor', aspect: 1.5, hasPlan: false,
          zones: [
            zone('z-atrium', 'Atrium', [60, 80, 420, 400], 0, { spawn: true, core: true }),
            zone('z-cafe', 'Café', [560, 80, 380, 340], 2, { spawn: true }),
            restricted('z-server', 'Server room', [560, 520, 380, 400]),
            zone('z-lobby', 'East lobby', [60, 560, 420, 360], 2),
          ],
        },
        {
          id: 'f-atlas-1', name: 'First floor', aspect: 1.5, hasPlan: false,
          zones: [
            zone('z-library', 'Library', [60, 80, 420, 840], 2, { combat: false }),
            zone('z-terrace', 'Terrace', [560, 80, 380, 500], 1, { spawn: true }),
          ],
        },
      ],
    },
    {
      id: 'b-borealis', name: 'Borealis Wing', code: 'B', outdoor: false,
      floors: [
        {
          id: 'f-borealis-0', name: 'Ground floor', aspect: 1.2, hasPlan: false,
          zones: [
            zone('z-games', 'Games room', [70, 90, 400, 380], 1, { spawn: true }),
            zone('z-training', 'Training hall', [540, 90, 390, 380], 2),
            restricted('z-lab', 'Laboratory', [70, 560, 860, 350]),
          ],
        },
      ],
    },
    {
      id: 'b-court', name: 'Courtyard', code: 'C', outdoor: true,
      floors: [
        {
          id: 'f-court-0', name: 'Outdoors', aspect: 1.8, hasPlan: false,
          zones: [
            zone('z-garden', 'Garden', [60, 100, 420, 780], 1, { spawn: true }),
            zone('z-plaza', 'Plaza', [540, 100, 400, 780], 0, { spawn: true, core: true }),
          ],
        },
      ],
    },
  ],
  checkpoints: [
    station('s-atrium', 'z-atrium', 'Atrium desk', 200, 240),
    station('s-stairs', 'z-atrium', 'Atrium pillar', 380, 380, false),
    station('s-cafe', 'z-cafe', 'Café noticeboard', 740, 240),
    station('s-lobby', 'z-lobby', 'East lobby sofa', 260, 740),
    station('s-library', 'z-library', 'Library shelf', 260, 480),
    station('s-terrace', 'z-terrace', 'Terrace bench', 740, 320),
    station('s-games', 'z-games', 'Games table', 260, 280),
    station('s-training', 'z-training', 'Training screen', 730, 280),
    station('s-garden', 'z-garden', 'Garden arch', 260, 480),
    station('s-plaza', 'z-plaza', 'Plaza fountain', 740, 480),
  ],
  missions: [
    mission('m-atrium-code', 's-atrium', 'breaker', 'The front desk safe', 100, { brief: 'It locks for good after a few wrong tries.' }),
    mission('m-atrium-grid', 's-atrium', 'circuit', 'Lights for the lobby', 90, { minPresent: 1 }),
    mission('m-pillar-echo', 's-stairs', 'echo', 'Tapping in the pipes', 90),
    mission('m-cafe-display', 's-cafe', 'display', 'Order number nine', 100, { brief: 'The order screen has seen better days.' }),
    mission('m-lobby-laser', 's-lobby', 'laser', 'Night alarm', 120),
    mission('m-library-lineup', 's-library', 'lineup', 'The locked reading room', 130, { difficulty: 3, minPresent: 3 }),
    mission('m-library-question', 's-library', 'question', 'Quiet question', 60, {
      minPresent: 1, question: 'Sample question: which planet is known as the Red Planet?', answers: ['Mars'],
    }),
    mission('m-terrace-relay', 's-terrace', 'relay', 'Dead drop', 150, { minPresent: 1, route: ['s-garden', 's-plaza'] }),
    mission('m-games-lights', 's-games', 'lights', 'High score', 110, { difficulty: 2, minPresent: 1 }),
    mission('m-training-laser', 's-training', 'laser', 'Slide forty-two', 140, { difficulty: 2 }),
    mission('m-garden-cameras', 's-garden', 'cameras', 'Under the arch', 120),
    mission('m-plaza-display', 's-plaza', 'display', 'Beneath the fountain', 130, { difficulty: 2 }),
  ],
});
