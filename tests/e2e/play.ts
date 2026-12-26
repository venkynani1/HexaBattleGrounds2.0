import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { cellName, lineName, readCage, readLines, readMirrors, readPairs, walk } from '../../src/shared/boards.ts';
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
  const square = (c: number, size: number) => button(new RegExp(`^${cellName(c, size)}(,|$)`));
  const key = (name: string) => area.locator('.keypad').getByRole('button', { name, exact: true });
  switch (board!.kind) {
    case 'laser':
      for (const [cell, dir] of readMirrors(intel)) {
        if (own.some((d) => d >> 1 === cell)) continue;
        for (let i = 0; i <= dir; i++) await button(new RegExp(`^${cellName(cell, board!.size)}:`)).click();
      }
      break;
    case 'breaker': for (const d of answer) await key(d).click(); break;
    case 'cages': {
      // One total from a teammate goes in as a note first, because that is what players do.
      const theirs = intel.map(readCage).find((x) => !own.some((d) => readCage(d).cage === x.cage))!;
      await button('Note a total').click();
      await square(board!.cages.indexOf(theirs.cage), board!.size).click();
      for (const d of String(theirs.total)) await key(d).click();
      await button('Fill numbers').click();
      for (const [c, d] of [...answer].entries()) { await square(c, board!.size).click(); await key(d).click(); }
      break;
    }
    case 'mines': {
      const [cell, n] = [...readPairs(intel)].find(([c]) => !own.some((d) => Math.floor(d / 10) === c))!;
      await button('Note a number').click();
      await square(cell, board!.size).click();
      await key(String(n)).click();
      await button('Mark mines').click();
      for (const [c, d] of [...answer].entries()) if (d === '1') await square(c, board!.size).click();
      break;
    }
    case 'blueprint': {
      const [line, code] = [...readLines(intel)].find(([l]) => !readLines(own).has(l))!;
      const head = button(new RegExp(`^${lineName(line, board!.size)}:`));
      await head.click();
      for (const d of code) await key(d).click();
      await head.click();
      for (const [c, d] of [...answer].entries()) if (d === '1') await square(c, board!.size).click();
      break;
    }
    case 'guards': for (const [y, d] of [...answer].entries()) { const c = square(y * board!.size + Number(d) - 1, board!.size); await c.click(); await c.click(); } break;
    case 'rotor':
      await button(/^Step 4, letter 1:/).click();
      for (const c of answer) await area.locator('.alphabet').getByRole('button', { name: c, exact: true }).click();
      break;
    case 'gates':
      for (const [gate, type] of readPairs(intel)) {
        if (own.some((d) => Math.floor(d / 10) === gate)) continue;
        for (let i = 0; i <= type; i++) await button(new RegExp(`^Gate ${gate + 1}:`)).click();
      }
      for (const [i, on] of [...answer].entries()) if (on === '1') await button(new RegExp(`^Switch ${String.fromCharCode(65 + i)},`)).click();
      break;
    case 'liars': for (const [i, d] of [...answer].entries()) for (let n = 0; n < (d === '1' ? 1 : 2); n++) await button(new RegExp(`^${board!.suspects[i]}:`)).click(); break;
    case 'getaway': {
      const cells = walk(board!.size, board!.from, answer)!.slice(1);
      const tolls = readPairs(intel);
      for (const c of cells) {
        if (own.some((d) => Math.floor(d / 10) === c)) continue;
        await square(c, board!.size).click();
        await key(String(tolls.get(c))).click();
      }
      await button('Drive').click();
      for (const c of cells) await square(c, board!.size).click();
      break;
    }
  }
}

/** Tries codes on a code breaker, reading the lock's answer after each one, until `done` shows. */
export async function crack(at: Page, area: Locator, squad: Page[], find: Find, done: Locator, onTry?: (n: number) => Promise<void>): Promise<void> {
  for (let n = 0; n < 9 && !(await done.count()); n++) {
    await playBoard(at, area, squad, find);
    await onTry?.(n);
    await area.getByRole('button', { name: 'Submit' }).click();
    await expect(done.or(area.locator('.tries .used').nth(n)).first()).toBeVisible();
  }
}
