import { devices, expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { Campus } from '../../src/shared/campus.ts';
import { MISSION_INFO, ROLES } from '../../src/shared/constants.ts';
import type { MissionType, Role } from '../../src/shared/constants.ts';
import { fakeCamera, pointAt } from './camera.ts';
import type { PlayerView } from '../../src/shared/protocol.ts';
import { crack, listen, playBoard } from './play.ts';

const SHOTS = process.env.E2E_SHOTS;
const KINDS = ['cages', 'mines', 'blueprint', 'guards', 'rotor', 'gates', 'liars', 'getaway', 'laser', 'breaker'] as const satisfies MissionType[];

test('a squad plays every kind of challenge with real taps', async ({ browser }) => {
  const errors: string[] = [];
  const watch = (page: Page) => {
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  };
  const host = await (await browser.newContext()).newPage();
  watch(host);
  await host.goto('/host');
  await host.getByLabel('Host password').fill('e2e host password');
  await host.getByRole('button', { name: 'Sign in' }).click();
  await expect(host.locator('.match-code')).toBeVisible();
  const codes = await host.evaluate(async (kinds) => {
    const headers = { 'x-office-shadows': '1', 'content-type': 'application/json' };
    const api = async (method: string, path: string, body?: unknown) => (await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined })).json();
    const { revision } = await api('GET', '/api/host/campus');
    const { campus, revision: next } = (await api('POST', '/api/host/campus/sample', { revision })) as { campus: Campus; revision: number };
    const [first] = campus.missions;
    campus.missions = kinds.map((type, i) => ({ ...first!, id: `m-${type}`, type, title: `Test ${type}`, brief: '', difficulty: ((i + 2) % 3) + 1, minPresent: 2 }));
    return (await api('PUT', '/api/host/campus', { campus, revision: next })).codes as Record<string, string>;
  }, KINDS);
  await host.getByRole('button', { name: 'Rules' }).click();
  await host.getByRole('button', { name: 'Practice defaults' }).click();
  await host.getByLabel(/^Live location game/).uncheck();
  await host.getByLabel(/^Cooldown seconds between challenges/).fill('3');
  await host.getByRole('button', { name: 'Save rules' }).click();
  await expect(host.getByText('Rules saved')).toBeVisible();
  await host.reload();
  const matchCode = await host.locator('.match-code').innerText();

  const squad = {} as Record<Role, Page>;
  let invite = '';
  for (const [i, role] of ROLES.entries()) {
    const { defaultBrowserType: _, ...device } = devices[i % 2 ? 'Pixel 7' : 'iPhone 14']!;
    const page = await (await browser.newContext({ ...device, permissions: ['camera'] })).newPage();
    watch(page);
    listen(page);
    await fakeCamera(page);
    await page.goto(invite ? `/join/${matchCode}?squad=${invite}` : `/join/${matchCode}`);
    await page.getByLabel('Your nickname').fill(`Owl ${role}`);
    if (!invite) await page.getByLabel('Squad name').fill('Night Owls');
    await page.locator(`.role-card.role-${role}`).click();
    await page.getByLabel('I will play by these rules').check();
    await page.getByRole('button', { name: 'Join the match' }).click();
    invite ||= await page.locator('.code-text').innerText();
    await page.getByRole('button', { name: 'I’m ready' }).click();
    // There is no shooter in this match, so nothing about it may show.
    await expect(page.getByText(/badge|weapon|ammo/i)).toHaveCount(0);
    squad[role] = page;
  }
  await host.getByRole('button', { name: 'Start deployment' }).click();
  await host.getByRole('button', { name: 'Start', exact: true }).click();
  await host.getByRole('button', { name: 'Go live now' }).click();
  await host.getByRole('button', { name: 'Go live', exact: true }).click();
  await expect(squad.gunner.getByRole('button', { name: 'Command' })).toBeVisible();
  await expect(squad.gunner.getByRole('button', { name: 'Aim' })).toHaveCount(0);
  for (const page of Object.values(squad)) {
    await expect(page.locator('.phase')).toContainText('Live');
    await pointAt(page, `OSC1:${codes['s-atrium']}`);
    await page.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect(page.locator('.camera')).toHaveCount(0, { timeout: 15_000 });
    await pointAt(page, null);
  }
  const pages = ROLES.map((r) => squad[r]);
  if (SHOTS) await squad.medic.screenshot({ path: `${SHOTS}/challenge-list.png` });

  for (const [n, kind] of KINDS.entries()) {
    await test.step(MISSION_INFO[kind].name, async () => {
      const title = `Test ${kind}`;
      const by = squad.decoder;
      await squad.scout.locator('.mission', { hasText: title }).getByRole('button', { name: 'Start challenge' }).click();
      for (const page of pages) await expect(page.locator('.mission.active .arena')).toBeVisible();
      const area = by.locator('.mission.active');
      if (kind === 'breaker') await expect(squad.medic.getByText('Tell The Hacker. They enter the answer.')).toBeVisible();
      const done = by.getByText(`${n + 1} of ${KINDS.length} solved here`);
      const find = (v: PlayerView) => v.missions.find((m) => m.type === kind)!;
      // Pictures wait for the last splash to clear.
      const picture = async () => {
        if (!SHOTS) return;
        await expect(by.locator('.splash')).toHaveCount(0);
        await area.scrollIntoViewIfNeeded();
        await by.screenshot({ path: `${SHOTS}/challenge-${kind}.png` });
      };
      if (kind === 'breaker') await crack(by, area, pages, find, done, async (i) => { if (i === 1) await picture(); });
      else {
        await playBoard(by, area, pages, find);
        await picture();
        await area.getByRole('button', { name: 'Submit' }).click();
      }
      await expect(done).toBeVisible();
      if (SHOTS && kind === 'cages') await by.screenshot({ path: `${SHOTS}/challenge-won.png` });
    });
  }
  await expect(squad.decoder.getByRole('heading', { name: 'All solved here' })).toBeVisible();
  await expect(squad.medic.locator('.vitals strong.tabular')).toHaveText('100');
  expect(errors).toEqual([]);
});
