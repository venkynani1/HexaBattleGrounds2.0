import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { devices } from '@playwright/test';
import { ROLES } from '../../src/shared/constants.ts';
import type { Role } from '../../src/shared/constants.ts';
import { fakeCamera, pointAt, showModules } from './camera.ts';

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const errors: string[] = [];
const watch = (page: Page, who: string) => {
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|Failed to load resource/.test(m.text())) errors.push(`${who}: ${m.text()}`); });
};

async function phone(browser: Browser, who: string, ios: boolean): Promise<Page> {
  const { defaultBrowserType: _, ...device } = devices[ios ? 'iPhone 14' : 'Pixel 7']!;
  const context = await browser.newContext({ ...device, permissions: ['camera'] });
  const page = await context.newPage();
  watch(page, who);
  await fakeCamera(page);
  return page;
}

/** Reads the clue a phone is showing for its own role. */
const clue = async (page: Page, title: string) => (await page.locator('.mission', { hasText: title }).locator('.clues strong').allInnerTexts()).join(' ');

// Driving nine browsers at once takes a while, most of it in the pages and not the game.
test('two squads play a whole match by the classic rules, from sign-up to results', async ({ browser }) => {
  const hostContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const host = await hostContext.newPage();
  watch(host, 'host');

  await test.step('the host signs in, loads a campus and sets practice rules', async () => {
    await host.goto('/host');
    await host.getByLabel('Host password').fill('wrong password!');
    await host.getByRole('button', { name: 'Sign in' }).click();
    await expect(host.getByRole('alert')).toContainText('not right');
    await host.getByLabel('Host password').fill('e2e host password');
    await host.getByRole('button', { name: 'Sign in' }).click();
    await host.getByRole('button', { name: 'Campus' }).click();
    await host.getByRole('button', { name: 'Load the sample campus' }).click();
    await expect(host.getByText('This is the sample campus')).toBeVisible();
    await shot(host, 'host-campus');
    await host.getByRole('button', { name: 'Missions' }).click();
    await host.getByRole('button', { name: /The front desk safe/ }).click();
    await shot(host, 'host-missions');
    await host.getByRole('button', { name: 'Rules' }).click();
    await host.getByRole('button', { name: 'Practice defaults' }).click();
    await host.getByLabel('Deployment seconds').fill('60');
    // tests/e2e/hunt.spec.ts plays the live location game.
    await host.getByLabel(/^Live location game/).uncheck();
    await host.getByLabel('Knockout seconds').fill('15');
    await host.getByRole('button', { name: 'Save rules' }).click();
    await expect(host.getByText('Rules saved')).toBeVisible();
    await shot(host, 'host-rules');
  });

  const codes: Record<string, string> = await host.evaluate(async () => (await (await fetch('/api/host/campus')).json()).codes);
  const badges = await host.evaluate(async () => (await (await fetch('/api/host/badges', { method: 'POST', headers: { 'x-office-shadows': '1', 'content-type': 'application/json' }, body: '{"count":8}' })).json()).badges as { code: string }[]);
  await host.getByRole('button', { name: 'Control' }).click();
  const matchCode = await host.locator('.match-code').innerText();
  const team: Record<string, Record<Role, Page>> = {};

  await test.step('eight people join from phones', async () => {
    for (const squad of ['Night Owls', 'Paper Tigers']) {
      const pages = {} as Record<Role, Page>;
      let invite = '';
      for (const [i, role] of ROLES.entries()) {
        const page = await phone(browser, `${squad} ${role}`, i % 2 === 0);
        await page.goto(invite ? `/join/${matchCode}?squad=${invite}` : `/join/${matchCode}`);
        await page.getByLabel('Your nickname').fill(`${squad.split(' ')[1]} ${role}`);
        if (invite) await expect(page.getByText(`You are joining ${squad}`)).toBeVisible();
        else await page.getByLabel('Squad name').fill(squad);
        await page.locator(`.role-card.role-${role}`).click();
        await page.getByLabel('I will play by these rules').check();
        if (!invite && squad === 'Night Owls') await shot(page, 'phone-join');
        await page.getByRole('button', { name: 'Join the match' }).click();
        await expect(page.getByRole('heading', { name: squad })).toBeVisible();
        invite ||= await page.locator('.code-text').innerText();
        pages[role] = page;
        if (role === 'scout' && squad === 'Night Owls') await shot(page, 'phone-lobby');
        await page.getByRole('button', { name: 'I’m ready' }).click();
      }
      team[squad] = pages;
    }
    await expect(host.getByText('8 ready, 8 online')).toBeVisible();
    await shot(host, 'host-lobby');
  });

  await test.step('The Boss adds a squad selfie once everyone agrees', async () => {
    const boss = team['Night Owls']!.gunner;
    await expect(team['Night Owls']!.scout.getByRole('button', { name: 'Take selfie' })).toHaveCount(0);
    // A drawn picture stands in for a photo of real people.
    const picture = await boss.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1600; c.height = 1200;
      const g = c.getContext('2d')!;
      g.fillStyle = '#28506e'; g.fillRect(0, 0, 1600, 1200);
      ['#ffb81c', '#33d6f5', '#b794ff', '#45d98a'].forEach((colour, i) => {
        g.fillStyle = colour; g.beginPath(); g.arc(290 + i * 340, 560, 130, 0, 7); g.fill(); g.fillRect(140 + i * 340, 720, 300, 480);
      });
      return c.toDataURL('image/jpeg').split(',')[1]!;
    });
    await boss.getByLabel('Squad selfie').setInputFiles({ name: 'selfie.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(picture, 'base64') });
    await expect(boss.getByRole('button', { name: 'Use this photo' })).toBeDisabled();
    await boss.getByLabel(/Everyone in this photo agrees/).check();
    await shot(boss, 'phone-selfie');
    await boss.getByRole('button', { name: 'Use this photo' }).click();
    for (const page of Object.values(team['Night Owls']!)) await expect(page.getByAltText('Night Owls, squad photo')).toBeVisible();
    await expect(team['Paper Tigers']!.gunner.getByAltText('Night Owls, squad photo')).toHaveCount(0);
    await shot(boss, 'phone-lobby-photo');
  });
  const owls = team['Night Owls']!;
  const tigers = team['Paper Tigers']!;

  await test.step('a printed badge is linked by camera', async () => {
    await tigers.medic.getByRole('button', { name: 'Link badge' }).click();
    await pointAt(tigers.medic, `OST1:${badges[0]!.code}`);
    await expect(tigers.medic.getByText('You wear badge 1.')).toBeVisible();
    await pointAt(tigers.medic, null);
  });

  const scan = async (page: Page, station: string) => {
    await pointAt(page, `OSC1:${codes[station]}`);
    await page.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect(page.locator('.camera')).toHaveCount(0, { timeout: 15_000 });
    await pointAt(page, null);
  };

  await test.step('deployment starts and squads scan their spawn', async () => {
    await host.getByRole('button', { name: 'Start deployment' }).click();
    await host.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(owls.scout.getByText('Walk to your spawn')).toBeVisible();
    await shot(owls.scout, 'phone-deploy');
    const spawn = await owls.scout.locator('.sign h2').innerText();
    const id = await owls.scout.evaluate((s) => (({ 'Atrium desk': 's-atrium', 'Atrium pillar': 's-stairs', 'Café noticeboard': 's-cafe', 'Terrace bench': 's-terrace', 'Games table': 's-games', 'Garden arch': 's-garden', 'Plaza fountain': 's-plaza' }) as Record<string, string>)[s]!, spawn);
    await owls.scout.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect(owls.scout.locator('.camera video')).toBeVisible();
    await shot(owls.scout, 'phone-scanner');
    await owls.scout.getByRole('button', { name: 'Close camera' }).click();
    await scan(owls.scout, id);
    await expect(owls.scout.getByText('You are in position')).toBeVisible();
    await host.getByRole('button', { name: 'Go live now' }).click();
    await host.getByRole('button', { name: 'Go live', exact: true }).click();
    await expect(owls.gunner.locator('.phase')).toContainText('Live');
    await expect(owls.gunner.getByText('The operation is live').first()).toBeVisible();
  });

  await test.step('a squad opens a vault by sharing clues', async () => {
    await owls.scout.waitForTimeout(5_100);
    for (const role of ROLES) await scan(owls[role], 's-atrium');
    await owls.scout.locator('.mission', { hasText: 'The front desk safe' }).getByRole('button', { name: 'Start mission' }).click();
    const value: Record<string, string> = {};
    for (const role of ROLES) {
      await expect(owls[role].locator('.mission.active')).toBeVisible();
      for (const [, glyph, digit] of (await clue(owls[role], 'The front desk safe')).matchAll(/([●■▲★]) = (\d)/g)) value[glyph!] = digit!;
    }
    expect(Object.keys(value)).toHaveLength(4);
    await shot(owls.decoder, 'phone-mission');
    const order = (await owls.decoder.locator('.mission.active .prompt').innerText()).match(/[●■▲★]/g)!;
    const form = owls.decoder.locator('.mission.active');
    await form.getByLabel('Answer').fill(order.map((g) => value[g]).join(''));
    await form.getByRole('button', { name: 'Submit' }).click();
    await expect(owls.gunner.getByText('“The front desk safe” complete').first()).toBeVisible();
  });

  await test.step('The Boss locks on by camera and knocks out a rival', async () => {
    for (const role of ['medic', 'scout'] as const) await scan(tigers[role], 's-atrium');
    const { gunner } = owls;
    await gunner.getByRole('button', { name: 'Aim' }).click();
    await pointAt(gunner, `OST1:${badges[0]!.code}`, 260, 330);
    await expect(gunner.getByText('Centre a target badge')).toBeVisible();
    await pointAt(gunner, `OST1:${badges[0]!.code}`, 260);
    await expect(gunner.getByText('Target locked')).toBeVisible();
    await shot(gunner, 'phone-aim');
    for (let i = 1; i <= 4; i++) {
      await gunner.getByRole('button', { name: 'Fire' }).click();
      await expect(gunner.locator('.impact')).toContainText(i < 4 ? '−25' : 'is down');
      if (i === 1) await shot(gunner, 'phone-hit');
      await expect(gunner.locator('.magazine strong')).toHaveText(String(8 - i));
      await expect(tigers.medic.locator('.vitals strong')).toHaveText(String(100 - i * 25));
    }
    await expect(tigers.medic.getByRole('heading', { name: 'Knocked out' })).toBeVisible();
    await shot(tigers.medic, 'phone-down');
    await pointAt(gunner, null);
    await gunner.getByRole('button', { name: 'Fire' }).click();
    await expect(gunner.locator('.impact')).toContainText('No target');
    await gunner.getByRole('button', { name: 'Reload' }).click();
    await expect(gunner.getByText('Reloading', { exact: true })).toBeVisible();
    await expect(gunner.locator('.magazine strong')).toHaveText('8');
    await gunner.getByRole('button', { name: 'Lower the weapon' }).click();
  });

  await test.step('a live badge on one phone is read by another', async () => {
    const target = tigers.scout;
    const { gunner } = owls;
    await target.getByRole('button', { name: 'Show my target badge' }).click();
    await expect(target.locator('.badge-code .qr')).toBeVisible();
    await shot(target, 'phone-badge');
    await gunner.getByRole('button', { name: 'Aim' }).click();
    // Copy the code off one screen and hold it up to the other phone's camera.
    const path = await target.locator('.badge-code .qr path').getAttribute('d');
    await showModules(gunner, path!);
    await expect(gunner.getByText('Target locked')).toBeVisible();
    await gunner.getByRole('button', { name: 'Fire' }).click();
    await expect(gunner.locator('.impact')).toContainText('−25');
    await gunner.getByRole('button', { name: 'Lower the weapon' }).click();
    await pointAt(gunner, null);
    await target.getByRole('button', { name: 'Close' }).click();
  });

  await test.step('the knocked-out player recovers', async () => {
    await expect(tigers.medic.getByRole('heading', { name: 'Knocked out' })).toHaveCount(0, { timeout: 60_000 });
    await expect(tigers.medic.locator('.vitals strong')).toHaveText('50');
    await tigers.medic.getByRole('button', { name: 'Treat' }).click();
    await tigers.medic.locator('.roster li', { hasText: '(you)' }).getByRole('button', { name: 'Heal' }).click();
    await expect(tigers.medic.locator('.vitals strong')).toHaveText('100');
    await shot(tigers.medic, 'phone-squad');
    await owls.gunner.getByRole('button', { name: 'Squad', exact: true }).click();
    await owls.gunner.getByRole('button', { name: 'Regroup on me' }).click();
    await expect(owls.medic.locator('.order-line')).toContainText('Regroup at');
    await owls.gunner.locator('.desk').scrollIntoViewIfNeeded();
    await shot(owls.gunner, 'phone-boss');
    await owls.scout.getByRole('button', { name: 'Squad', exact: true }).click();
    await owls.scout.locator('.targets').getByRole('button', { name: 'Mark target' }).first().click();
    await expect(owls.medic.getByText(/marked/).first()).toBeVisible();
    await owls.scout.locator('.desk').scrollIntoViewIfNeeded();
    await shot(owls.scout, 'phone-stalker');
  });

  await test.step('an emergency stop reaches every phone', async () => {
    await shot(host, 'host-live');
    await host.getByRole('button', { name: 'Emergency stop' }).click();
    await host.getByLabel('Message (optional)').fill('Fire alarm test. Stay where you are.');
    await host.getByRole('button', { name: 'Stop now' }).click();
    for (const page of [...Object.values(owls), ...Object.values(tigers)]) await expect(page.getByRole('heading', { name: 'Stop' })).toBeVisible();
    await shot(owls.medic, 'phone-emergency');
    await host.getByRole('button', { name: 'Resume match' }).click();
    await expect(owls.medic.getByRole('heading', { name: 'Stop' })).toHaveCount(0);
  });

  await test.step('a phone that reloads or loses signal comes back to its place', async () => {
    await owls.medic.reload();
    await expect(owls.medic.locator('.vitals strong')).toHaveText('100');
    await owls.medic.context().setOffline(true);
    await expect(owls.medic.getByText('Reconnecting')).toBeVisible({ timeout: 45_000 });
    await owls.medic.context().setOffline(false);
    await expect(owls.medic.getByText('Reconnecting')).toHaveCount(0, { timeout: 20_000 });
  });

  await test.step('a supply drop is announced and collected', async () => {
    await host.getByLabel('Station').selectOption({ label: 'Library shelf' });
    await host.getByRole('button', { name: 'Trigger' }).click();
    await owls.scout.getByRole('button', { name: 'Map' }).click();
    await expect(owls.scout.getByText('Supply drop: Library shelf')).toBeVisible();
    await shot(owls.scout, 'phone-map');
    await scan(owls.scout, 's-library');
    await expect(owls.scout.getByText(/Supply drop: \+40/).first()).toBeVisible();
  });

  await test.step('the finale is won at the Shadow Core', async () => {
    await host.getByRole('button', { name: 'Start finale now' }).click();
    await host.getByRole('button', { name: 'Start finale', exact: true }).click();
    await expect(owls.gunner.getByRole('heading', { name: 'Shadow Core' })).toBeVisible();
    await owls.scout.waitForTimeout(5_100);
    for (const role of ROLES) await scan(owls[role], 's-atrium');
    const value: Record<string, number> = {};
    for (const role of ROLES) {
      for (const [, glyph, a, b] of (await clue(owls[role], 'Shadow Core')).matchAll(/([●■▲★]) = (\d)(?: \+ (\d))?/g)) value[glyph!] = Number(a) + Number(b ?? 0);
    }
    const core = owls.decoder.locator('.mission.core');
    await shot(owls.decoder, 'phone-core');
    const order = (await core.locator('.prompt').innerText()).match(/[●■▲★]/g)!;
    await core.getByLabel('Answer').fill(order.map((g) => value[g]).join(''));
    await core.getByRole('button', { name: 'Submit' }).click();
    for (const role of ['gunner', 'scout', 'medic'] as const) await owls[role].getByRole('button', { name: 'Link now' }).click();
    await expect(core.getByText('Intercepted text')).toBeVisible();
    const by = Number(/back by (\d+)/.exec(await clue(owls.scout, 'Shadow Core'))![1]);
    const text = /text: (\w+)/.exec(await clue(owls.decoder, 'Shadow Core'))![1]!;
    const word = [...text].map((c) => String.fromCharCode(((c.charCodeAt(0) - 65 - by + 26) % 26) + 65)).reverse().join('');
    await expect(core.getByText('Tell The Boss. They enter the answer.')).toBeVisible();
    const final = owls.gunner.locator('.mission.core');
    await final.getByLabel('Answer').fill(word);
    await final.getByRole('button', { name: 'Submit' }).click();
    await expect(owls.gunner.getByRole('heading', { name: 'Core captured' })).toBeVisible();
  });

  await test.step('results are shown and kept', async () => {
    await host.getByRole('button', { name: 'End match' }).click();
    await host.getByRole('dialog').getByRole('button', { name: 'End match' }).click();
    await expect(owls.gunner.getByText('Winners')).toBeVisible();
    await expect(tigers.scout.getByText('2nd')).toBeVisible();
    await expect(owls.gunner.getByAltText('Memory card for Night Owls')).toBeVisible();
    await expect(owls.gunner.getByLabel('Your LinkedIn post')).toHaveValue(/I played as The Boss for Night Owls, with Owls scout/);
    await shot(owls.gunner, 'phone-results');
    if (SHOTS) await owls.gunner.getByAltText('Memory card for Night Owls').screenshot({ path: `${SHOTS}/memory-card.png` });
    await expect(tigers.scout.getByAltText('Memory card for Paper Tigers')).toBeVisible();
    if (SHOTS) await tigers.scout.getByAltText('Memory card for Paper Tigers').screenshot({ path: `${SHOTS}/memory-card-plain.png` });
    await host.getByRole('button', { name: 'History' }).click();
    await expect(host.getByText('1. Night Owls')).toBeVisible();
    await host.getByRole('button', { name: 'Print' }).click();
    await expect(host.locator('.sheets article')).toHaveCount(10);
    await shot(host, 'host-print');
    await host.getByRole('button', { name: 'Control' }).click();
    await host.getByRole('button', { name: 'New match, same squads' }).click();
    await expect(tigers.scout.getByRole('heading', { name: 'Paper Tigers' })).toBeVisible();
    await expect(tigers.scout.getByRole('button', { name: 'I’m ready' })).toBeVisible();
  });

  expect(errors).toEqual([]);
});
