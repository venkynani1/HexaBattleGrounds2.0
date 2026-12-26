import { describe, expect, it } from 'vitest';
import type { GameConfigInput } from '../../src/shared/config.ts';
import type { PlanEvent } from '../../src/shared/protocol.ts';
import * as events from '../../src/server/engine/events.ts';
import { hostView } from '../../src/server/engine/view.ts';
import { errorCode, MIN, World } from '../helpers.ts';

function live(config: GameConfigInput = {}) {
  const w = new World({ eventEverySec: 1800, minTravelSec: 0, presenceSec: 900, eventLengthSec: 600, ...config });
  const a = w.squad('Alpha'); const b = w.squad('Bravo'); const c = w.squad('Charlie');
  w.startLive();
  const plan = (over: Partial<PlanEvent> & Pick<PlanEvent, 'kind'>) => { w.host({ type: 'event.plan', startsInSec: 0, ...over }); return w.engine.state.specials!.at(-1)!; };
  const seen = (id: string) => hostView(w.engine).specials.find((x) => x.id === id)!;
  const score = (s: typeof a) => w.engine.squad(s.id).score;
  return { w, a, b, c, plan, seen, score };
}

describe('planning', () => {
  it('starts now or later, tells phones nothing of its secrets before, and can be called off', () => {
    const { w, a, plan, seen } = live();
    const ev = plan({ kind: 'landmark', stationId: 's-cafe', text: 'Where people wait for coffee', startsInSec: 120 });
    const mine = () => w.view(a.scout).specials.find((x) => x.id === ev.id)!;
    expect(mine()).toMatchObject({ running: false, text: '' });
    expect(JSON.stringify(mine())).not.toContain('s-cafe');
    w.pass(121_000);
    expect(mine()).toMatchObject({ running: true, text: 'Where people wait for coffee' });
    w.host({ type: 'event.cancel', eventId: ev.id });
    expect(seen(ev.id).status).toBe('cancelled');
    expect(errorCode(() => w.host({ type: 'event.cancel', eventId: ev.id }))).toBe('over');
    w.everyone(a, 's-cafe');
    expect(seen(ev.id).winners).toEqual([]);
  });

  it('refuses the same kind twice at once, more than two at once, and stations that cannot take it', () => {
    const { w, plan } = live();
    plan({ kind: 'sync' });
    const code = (over: Partial<PlanEvent> & Pick<PlanEvent, 'kind'>) => errorCode(() => plan(over));
    expect(code({ kind: 'sync' })).toBe('overlap');
    plan({ kind: 'transmission' });
    expect(code({ kind: 'golden' })).toBe('overlap');
    // It may wait for its turn instead.
    plan({ kind: 'golden', startsInSec: 700 });
    w.host({ type: 'setCheckpoint', checkpointId: 's-lobby', enabled: false });
    w.pass(601_000);
    expect(code({ kind: 'control', stationId: 's-lobby' })).toBe('closed');
    expect(code({ kind: 'control', stationId: 's-atrium' })).toBe('closed');
  });

  it('only counts for the squads it is meant for', () => {
    const { w, a, b, plan, score, seen } = live();
    const ev = plan({ kind: 'golden', stationId: 's-cafe', squadIds: [b.id] });
    const before = score(a);
    w.scan(a.scout, 's-cafe');
    expect(score(a) - before).toBeLessThan(100);
    expect(w.view(a.scout).specials.find((x) => x.id === ev.id)).toMatchObject({ forUs: false, won: false });
    w.scan(b.scout, 's-cafe');
    expect(seen(ev.id).winners.map((x) => x.squad)).toEqual(['Bravo']);
  });

  it('waits while the match is paused, and ends without harm when its station closes', () => {
    const { w, plan, seen } = live();
    const ev = plan({ kind: 'golden', stationId: 's-cafe', lengthSec: 120 });
    w.host({ type: 'pause' });
    w.pass(30 * MIN);
    expect(seen(ev.id).status).toBe('running');
    w.host({ type: 'resume' });
    w.host({ type: 'setCheckpoint', checkpointId: 's-cafe', enabled: false });
    expect(seen(ev.id).status).toBe('cancelled');
    expect(w.heard({ host: true }).join(' ')).toMatch(/Nobody loses anything/);
  });

  it('expires on time, and survives a restart', () => {
    const { w, plan, seen } = live();
    const ev = plan({ kind: 'sync', lengthSec: 120 });
    w.pass(60_000); w.restart();
    expect(seen(ev.id).status).toBe('running');
    w.pass(60_000);
    expect(seen(ev.id).status).toBe('ended');
  });
});

describe('golden codes', () => {
  it('pay the first squad only, once', () => {
    const { w, a, b, plan, seen, score } = live();
    w.scan(a.scout, 's-cafe'); w.scan(b.scout, 's-cafe');
    const ev = plan({ kind: 'golden', stationId: 's-cafe', points: 250 });
    const [x, y] = [score(a), score(b)];
    w.scan(a.medic, 's-cafe'); w.scan(b.medic, 's-cafe'); w.scan(a.gunner, 's-cafe');
    expect([score(a) - x, score(b) - y]).toEqual([250, 0]);
    expect(seen(ev.id)).toMatchObject({ status: 'ended', winners: [{ squad: 'Alpha', points: 250 }] });
  });
});

describe('squad sync', () => {
  it('needs the whole squad at one station, within the time, and pays once', () => {
    const { w, a, plan, score } = live({ syncWindowSec: 15 });
    const ev = plan({ kind: 'sync' });
    const press = (id: string) => errorCode(() => w.do(id, { type: 'event.confirm', eventId: ev.id }));
    expect(press(a.scout)).toBe('no_presence');
    for (const id of [a.gunner, a.scout, a.decoder]) w.scan(id, 's-cafe');
    w.scan(a.medic, 's-lobby');
    const before = score(a);
    for (const id of [a.gunner, a.scout, a.decoder, a.medic]) press(id);
    expect(score(a)).toBe(before);
    w.scan(a.medic, 's-cafe');
    w.pass(16_000);
    const { score: later } = w.engine.squad(a.id);
    press(a.medic);
    expect(w.engine.squad(a.id).score).toBe(later);
    for (const id of [a.gunner, a.scout, a.decoder]) press(id);
    expect(w.engine.squad(a.id).score).toBe(later + w.engine.state.config.points.events.sync);
    expect(press(a.gunner)).toBe('already');
  });
});

describe('coded transmission', () => {
  it('is one shared puzzle per squad that scores once and costs no health', () => {
    const { w, a, plan, score } = live({ wrongDamage: 5, failDamage: 20 });
    const ev = plan({ kind: 'transmission', lengthSec: 300 });
    const id = `event-${ev.id}`;
    w.do(a.scout, { type: 'event.start', eventId: ev.id });
    expect(errorCode(() => w.do(a.medic, { type: 'event.start', eventId: ev.id }))).toBe('already');
    w.miss(a.decoder, id);
    expect(w.engine.player(a.decoder).hp).toBe(100);
    w.pass(6_000);
    const before = score(a);
    expect(w.solve(a.decoder, id).correct).toBe(true);
    expect(score(a) - before).toBe(ev.points);
    expect(errorCode(() => w.do(a.scout, { type: 'event.start', eventId: ev.id }))).toBe('already');
  });
});

describe('hints', () => {
  it('are bought by The Boss, once, for the price shown', () => {
    const { w, a, plan } = live();
    w.engine.squad(a.id).score = 100;
    const ev = plan({ kind: 'golden', stationId: 's-cafe' });
    const mine = () => w.view(a.medic).specials.find((x) => x.id === ev.id)!;
    expect(mine()).toMatchObject({ hint: null, hintCost: 30 });
    expect(errorCode(() => w.do(a.medic, { type: 'event.hint', eventId: ev.id }))).toBe('wrong_role');
    w.do(a.gunner, { type: 'event.hint', eventId: ev.id });
    expect(errorCode(() => w.do(a.gunner, { type: 'event.hint', eventId: ev.id }))).toBe('already');
    expect(w.engine.squad(a.id).score).toBe(70);
    expect(mine()).toMatchObject({ hint: 'The golden code is in Café.', hintCost: null });
  });
});

describe('control zone', () => {
  const setup = () => {
    const x = live({ holdSec: 60, eventLengthSec: 900 });
    const ev = x.plan({ kind: 'control', stationId: 's-cafe' });
    const held = (s: { id: string }) => x.w.engine.state.specials!.at(-1)!.entries[s.id]?.held ?? 0;
    return { ...x, ev, held };
  };

  it('is won by holding it with two people, and one is not enough', () => {
    const { w, a, ev, held, seen } = setup();
    w.scan(a.scout, 's-cafe');
    w.pass(30_000);
    expect(held(a)).toBe(0);
    w.scan(a.medic, 's-cafe');
    for (let i = 0; i < 59; i++) w.pass(1_000);
    expect(seen(ev.id).winners).toEqual([]);
    w.pass(1_000);
    expect(seen(ev.id)).toMatchObject({ status: 'ended', winners: [{ squad: 'Alpha', points: 200 }] });
  });

  it('stands still while it is contested, so that two squads can never tie', () => {
    const { w, a, b, held, seen, ev } = setup();
    for (const s of [a, b]) for (const id of [s.scout, s.medic]) w.scan(id, 's-cafe');
    for (let i = 0; i < 120; i++) w.pass(1_000);
    expect([held(a), held(b)]).toEqual([0, 0]);
    expect(seen(ev.id)).toMatchObject({ contested: true, status: 'running' });
    // Bravo leaves, and Alpha's time runs again.
    w.scan(b.scout, 's-lobby'); w.scan(b.medic, 's-lobby');
    for (let i = 0; i < 61; i++) w.pass(1_000);
    expect(seen(ev.id).winners).toHaveLength(1);
  });

  it('keeps the time held through a pause and a short absence, and loses it after a minute away', () => {
    const { w, a, held } = setup();
    for (const id of [a.scout, a.medic]) w.scan(id, 's-cafe');
    for (let i = 0; i < 30; i++) w.pass(1_000);
    w.host({ type: 'pause' }); w.pass(20 * MIN); w.host({ type: 'resume' });
    const kept = held(a);
    expect(kept).toBeGreaterThanOrEqual(30_000);
    expect(kept).toBeLessThan(33_000);
    w.scan(a.medic, 's-lobby');
    for (let i = 0; i < 50; i++) w.pass(1_000);
    expect(held(a)).toBe(kept);
    for (let i = 0; i < 12; i++) w.pass(1_000);
    expect(held(a)).toBe(0);
  });

  it('is called off when too many people gather', () => {
    const { w, a, b, c, seen, ev } = setup();
    w.engine.state.config.stationCapacity = 10;
    for (const s of [a, b, c]) for (const id of [s.gunner, s.scout, s.decoder, s.medic]) w.scan(id, 's-cafe');
    w.pass(1_000);
    expect(seen(ev.id)).toMatchObject({ status: 'cancelled', winners: [] });
  });
});

describe('prop photos', () => {
  const setup = () => {
    const x = live();
    const ev = x.plan({ kind: 'photo', points: 150 });
    const send = (who: string, id: string) => events.addPhoto(x.w.engine, who, ev.id, id);
    const judge = (id: string, approve: boolean) => x.w.host({ type: 'event.review', photoId: id, approve, reason: approve ? '' : 'The prop is not in it' });
    const won = () => x.seen(ev.id).winners.map((q) => q.squad);
    return { ...x, ev, send, judge, won };
  };

  it('are judged in the order they arrived: a later one that is approved first does not win yet', () => {
    const { a, b, send, judge, won, score } = setup();
    const before = [score(a), score(b)];
    expect(send(a.scout, 'photo-a')).toBeLessThan(send(b.scout, 'photo-b'));
    judge('photo-b', true);
    expect(won()).toEqual([]);
    judge('photo-a', true);
    expect(won()).toEqual(['Alpha']);
    expect([score(a) - before[0]!, score(b) - before[1]!]).toEqual([150, 0]);
  });

  it('pass the win on when the earlier one is turned down, and that squad may try again only if nobody has won', () => {
    const { w, a, b, send, judge, won, ev } = setup();
    send(a.scout, 'photo-a'); send(b.scout, 'photo-b');
    judge('photo-b', true);
    judge('photo-a', false);
    expect(won()).toEqual(['Bravo']);
    expect(errorCode(() => events.checkEntry(w.engine, w.engine.player(a.scout), ev.id))).toBe('over');
    expect(w.view(a.medic).specials.find((x) => x.id === ev.id)!.photo).toMatchObject({ status: 'rejected', reason: 'The prop is not in it' });
  });

  it('take a reward back with its points when a decision is reversed, and give it once to the next', () => {
    const { a, b, send, judge, won, score } = setup();
    const before = [score(a), score(b)];
    send(a.scout, 'photo-a'); send(b.scout, 'photo-b');
    judge('photo-a', true); judge('photo-b', true);
    expect(won()).toEqual(['Alpha']);
    judge('photo-a', false);
    expect(won()).toEqual(['Bravo']);
    expect([score(a) - before[0]!, score(b) - before[1]!]).toEqual([0, 150]);
    judge('photo-a', true);
    expect(won()).toEqual(['Alpha']);
    expect([score(a) - before[0]!, score(b) - before[1]!]).toEqual([150, 0]);
  });

  it('take one entry per squad at a time, and the same upload sent again is not a second one', () => {
    const { w, a, send, seen, ev } = setup();
    const seq = send(a.scout, 'photo-a');
    expect(send(a.scout, 'photo-a')).toBe(seq);
    expect(errorCode(() => send(a.medic, 'photo-a2'))).toBe('already');
    expect(seen(ev.id).photos).toHaveLength(1);
    expect(JSON.stringify(w.engine.state)).not.toContain('data:image');
  });

  it('can be replaced by the word on the prop card, which needs no camera and no judge', () => {
    const { w, a, seen, plan } = live();
    const ev = plan({ kind: 'photo', answer: 'Marigold' });
    expect(JSON.stringify(w.view(a.scout))).not.toMatch(/marigold/i);
    w.do(a.scout, { type: 'event.answer', eventId: ev.id, answer: 'Rose' });
    expect(errorCode(() => w.do(a.scout, { type: 'event.answer', eventId: ev.id, answer: 'marigold' }))).toBe('locked');
    w.pass(10_000);
    expect(w.do(a.scout, { type: 'event.answer', eventId: ev.id, answer: 'marigold' })).toMatchObject({ correct: true });
    expect(seen(ev.id).winners).toEqual([{ squad: 'Alpha', points: 150 }]);
  });

  it('that came in time can still be judged after the event, and not after the match', () => {
    const { w, a, send, judge, won } = setup();
    send(a.scout, 'photo-a');
    w.pass(11 * MIN);
    expect(errorCode(() => send(a.scout, 'photo-late'))).toBe('over');
    judge('photo-a', true);
    expect(won()).toEqual(['Alpha']);
    w.host({ type: 'end' });
    expect(errorCode(() => judge('photo-a', false))).toBe('ended');
  });
});

describe('events that start by themselves', () => {
  it('leave photos to the Game Master and never overlap', () => {
    const { w } = live({ eventLengthSec: 60 });
    for (let i = 0; i < 12; i++) {
      // Asking twice in a row must not give the same kind twice at once.
      events.surprise(w.engine); events.surprise(w.engine); events.surprise(w.engine);
      const running = w.engine.state.specials!.filter((x) => x.status === 'running');
      expect(running.length).toBeLessThanOrEqual(2);
      expect(new Set(running.map((x) => x.kind)).size).toBe(running.length);
      w.pass(61_000);
    }
    const kinds = new Set(w.engine.state.specials!.map((x) => x.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(4);
    expect(kinds.has('photo')).toBe(false);
  });
  it('are part of the timetable when the rule is on', () => {
    const { w } = live({ eventEverySec: 60, surpriseEvents: true, eventLengthSec: 50, durationMin: 60 });
    w.goTo(w.engine.state.timeline!.finaleAt);
    expect(w.engine.state.specials!.length).toBeGreaterThan(2);
  });
});
