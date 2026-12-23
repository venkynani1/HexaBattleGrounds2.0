import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { cellName, readMirrors, walk } from '../../src/shared/boards.ts';
import { ROLES, ROLE_INFO } from '../../src/shared/constants.ts';
import type { PlayerView, PuzzleView } from '../../src/shared/protocol.ts';
import { solve } from '../../scripts/solve.ts';

/** What the server has sent to each phone so far. Listening has to start before the page opens. */
const views = new WeakMap<Page, Partial<PlayerView>>();
export function listen(page: Page): void {
  views.set(page, {});
  page.on('websocket', (ws) => ws.on('framereceived', ({ payload }) => {
    const text = String(payload);
    if (text.startsWith('42["view",')) Object.assign(views.get(page)!, (JSON.parse(text.slice(2)) as [string, object])[1]);
  }));
}
export const viewOf = (page: Page): PlayerView => views.get(page) as PlayerView;

type Find = (v: PlayerView) => PuzzleView & { tries?: { code: string; exact: number; near: number }[] };

/**
 * Works out the answer from what all four phones received, then enters it on one of them with real taps, the way a
 * player would after listening to the others.
 */
export async function playBoard(at: Page, area: Locator, squad: Page[], find: Find): Promise<void> {
  const seen = squad.map((p) => find(viewOf(p)));
  const answer = solve(seen)!;
  const { board, parts } = find(viewOf(at));
  const intel = seen.flatMap((v) => v.parts.flatMap((p) => p.intel));
  const own = parts.flatMap((p) => p.intel);
  const button = (name: string | RegExp) => area.getByRole('button', { name });
  switch (board!.kind) {
    case 'laser':
      for (const [cell, dir] of readMirrors(intel)) {
        if (own.some((d) => d >> 1 === cell)) continue;
        for (let i = 0; i <= dir; i++) await button(new RegExp(`^${cellName(cell, board!.size)}:`)).click();
      }
      break;
    case 'circuit': {
      const { size } = board!;
      for (const [cell, turns] of [...answer].entries()) for (let i = 0; i < Number(turns); i++) await button(new RegExp(`^${cellName(cell, size)},`)).click();
      break;
    }
    case 'lights': for (const c of answer) await button(new RegExp(`^${cellName(parseInt(c, 36), board!.size)},`)).click(); break;
    case 'breaker': for (const d of answer) await area.locator('.keypad').getByRole('button', { name: d, exact: true }).click(); break;
    case 'echo': for (const d of answer) await area.locator('.beat-keys').getByRole('button', { name: d === '0' ? 'Silent' : ROLE_INFO[ROLES[Number(d) - 1]!].name }).click(); break;
    case 'cameras':
      await button('Draw the way').click();
      for (const c of walk(board!.size, board!.from, answer)!.slice(1)) await button(new RegExp(`^${cellName(c, board!.size)}(,|$)`)).click();
      break;
    case 'lineup':
      for (const [i, letter] of [...answer].entries()) {
        await area.locator('.agent-pool').getByRole('button', { name: new RegExp(`^${letter}`) }).click();
        await button(new RegExp(`^Place ${i + 1}:`)).click();
      }
      break;
    case 'display':
      for (let s = 0; s < board!.digits * 7; s++) {
        const others = intel.filter((x) => x === s).length - own.filter((x) => x === s).length;
        if (others % 2) await button(new RegExp(`^${Math.floor(s / 7) + 1}${'ABCDEFG'[s % 7]},`)).click();
      }
      break;
  }
}

/** Tries codes on a code breaker, reading the lock's answer after each one, until `done` shows. */
export async function crack(at: Page, area: Locator, squad: Page[], find: Find, done: Locator, onTry?: (n: number) => Promise<void>): Promise<void> {
  for (let n = 0; n < 8 && !(await done.count()); n++) {
    await playBoard(at, area, squad, find);
    await onTry?.(n);
    await area.getByRole('button', { name: 'Submit' }).click();
    await expect(done.or(area.locator('.tries .used').nth(n)).first()).toBeVisible();
  }
}
