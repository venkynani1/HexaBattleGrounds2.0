import { describe, expect, it } from 'vitest';
import { defaultConfig, lowCostConfig, siruseriConfig } from '../../src/shared/config.ts';
import { mergePeople } from '../../src/shared/protocol.ts';
import type { PersonRow } from '../../src/shared/protocol.ts';

const ana: PersonRow = { id: 'a', name: 'Ana', squadId: 's1', squad: 1, down: false, spot: { x: 1, y: 2, at: 0, gps: true }, qr: null };
const bo: PersonRow = { ...ana, id: 'b', name: 'Bo', squadId: 's2', squad: 2 };

describe('the list of people on a phone', () => {
  it('takes a full list, then only what changed', () => {
    let list = mergePeople({}, [ana, bo], true);
    list = mergePeople(list, [{ id: 'a', spot: { x: 5, y: 6, at: 3_000, gps: true } }], false);
    expect(list.a).toEqual({ ...ana, spot: { x: 5, y: 6, at: 3_000, gps: true } });
    expect(list.b).toEqual(bo);
  });
  it('forgets a withdrawn place, and a player who has left', () => {
    let list = mergePeople({}, [ana, bo], true);
    list = mergePeople(list, [{ id: 'a', spot: null }, { id: 'b', gone: true }], false);
    expect(list).toEqual({ a: { ...ana, spot: null } });
  });
  it('ignores a change about somebody it has never heard of', () => {
    expect(mergePeople({}, [{ id: 'x', down: true }], false)).toEqual({});
  });
  it('starts again from a full list', () => {
    expect(mergePeople({ a: ana }, [bo], true)).toEqual({ b: bo });
  });
});

describe('the low data rules', () => {
  it('change nothing but how often the map moves', () => {
    expect(lowCostConfig()).toEqual({ ...siruseriConfig(), mapEverySec: 10 });
    expect(defaultConfig().mapEverySec).toBe(3);
  });
});
