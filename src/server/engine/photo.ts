import type { Engine } from './engine.ts';
import { must } from './state.ts';
import type { Player } from './state.ts';

/** The Boss takes the squad's photo. Someone else can when nobody is The Boss, or that player is away. */
export const canPhoto = (e: Engine, p: Player): boolean =>
  (e.state.status === 'lobby' || e.state.status === 'deploy') && (p.role === 'gunner' || e.roleAbsent(p.squadId, 'gunner'));

export function checkPhotographer(e: Engine, playerId: string): Player {
  const p = e.player(playerId);
  must(e.state.status === 'lobby' || e.state.status === 'deploy', 'started', 'The squad photo is taken before the match starts');
  must(canPhoto(e, p), 'wrong_role', 'The Boss takes the squad photo');
  return p;
}

export function setPhoto(e: Engine, playerId: string, id: string): void {
  const p = checkPhotographer(e, playerId);
  const squad = e.squad(p.squadId);
  squad.photo = { id, by: p.name };
  e.emit({ squadId: squad.id }, 'photo', `${p.name} added the squad photo`, 'good', { playerId: p.id });
}

export function clearPhoto(e: Engine, squadId: string, by: string): void {
  const squad = e.squad(squadId);
  must(squad.photo, 'no_photo', 'There is no squad photo');
  squad.photo = null;
  e.emit({ squadId }, 'photo', `${by} removed the squad photo`);
}
