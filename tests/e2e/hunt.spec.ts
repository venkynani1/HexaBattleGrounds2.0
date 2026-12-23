import { devices, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { Campus } from '../../src/shared/campus.ts';
import { ROLES } from '../../src/shared/constants.ts';
import type { Role } from '../../src/shared/constants.ts';
import { fakeCamera, pointAt } from './camera.ts';

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const errors: string[] = [];
const watch = (page: Page, who: string) => {
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|Failed to load resource/.test(m.text())) errors.push(`${who}: ${m.text()}`); });
};

/** The sample garden is laid out near a made-up point, at 5 map units to the metre. */
const HOME = { latitude: 12.8, longitude: 80.2 };
const spot = (x: number, y: number) => ({ latitude: HOME.latitude - y / 5 / 111_195, longitude: HOME.longitude + x / 5 / 111_195 / Math.cos((HOME.latitude * Math.PI) / 180), accuracy: 8 });

async function phone(browser: Browser, who: string, location: boolean): Promise<Page> {
  const { defaultBrowserType: _, ...device } = devices['Pixel 7']!;
  const context = await browser.newContext({ ...device, permissions: location ? ['camera', 'geolocation'] : ['camera'], geolocation: spot(400, 480) });
  const page = await context.newPage();
  watch(page, who);
  await fakeCamera(page);
  return page;
}

test('two squads play the live location game up to the final challenge', async ({ browser }) => {
  const host = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['camera'] })).newPage();
  watch(host, 'host');
  await fakeCamera(host);
  await host.goto('/host');
  await host.getByLabel('Host password').fill('e2e host password');
  await host.getByRole('button', { name: 'Sign in' }).click();
  await expect(host.locator('.match-code')).toBeVisible();

  const { codes, aspect, plaza } = await host.evaluate(async ([lat, lng]) => {
    const headers = { 'x-office-shadows': '1', 'content-type': 'application/json' };
    const api = async (method: string, path: string, body?: unknown) => (await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined })).json();
    const { revision } = await api('GET', '/api/host/campus');
    const { campus, revision: next } = (await api('POST', '/api/host/campus/sample', { revision })) as { campus: Campus; revision: number };
    const floor = campus.buildings.find((b) => b.outdoor)!.floors[0]!;
    for (const c of campus.checkpoints) {
      if (!floor.zones.some((z) => z.id === c.zoneId)) continue;
      c.geo = { lat: lat! - c.position.y / 5 / 111_195, lng: lng! + (c.position.x * floor.aspect) / 5 / 111_195 / Math.cos((lat! * Math.PI) / 180), radiusM: 1000 };
    }
    for (const c of campus.checkpoints) c.clue = 'Look where the light falls';
    const saved = await api('PUT', '/api/host/campus', { campus, revision: next });
    return { codes: saved.codes as Record<string, string>, aspect: floor.aspect, plaza: campus.checkpoints.find((c) => c.id === 's-plaza')!.position };
  }, [HOME.latitude, HOME.longitude]);

  await host.getByRole('button', { name: 'Rules' }).click();
  await host.getByRole('button', { name: 'Practice defaults' }).click();
  await expect(host.getByLabel(/^Live location game/)).toBeChecked();
  await host.getByLabel('QR codes to solve for the pass').fill('1');
  await host.getByLabel('Seconds to scan passes before the final').fill('600');
  await host.getByRole('button', { name: 'Save rules' }).click();
  await expect(host.getByText('Rules saved')).toBeVisible();
  await shot(host, 'hunt-host-rules');
  // The campus was changed behind the page's back.
  await host.reload();
  const matchCode = await host.locator('.match-code').innerText();
  const team: Record<string, Record<Role, Page>> = {};

  await test.step('players turn on location before they can get ready', async () => {
    for (const [squad, roles] of [['Night Owls', ROLES], ['Paper Tigers', ['gunner', 'scout']]] as const) {
      const pages = {} as Record<Role, Page>;
      let invite = '';
      for (const role of roles) {
        const refuses = squad === 'Night Owls' && role === 'medic';
        const page = await phone(browser, `${squad} ${role}`, !refuses);
        await page.goto(invite ? `/join/${matchCode}?squad=${invite}` : `/join/${matchCode}`);
        await page.getByLabel('Your nickname').fill(`${squad.split(' ')[1]} ${role}`);
        if (invite) await expect(page.getByText(`You are joining ${squad}`)).toBeVisible();
        else await page.getByLabel('Squad name').fill(squad);
        await page.locator(`.role-card.role-${role}`).click();
        await page.getByLabel('I will play by these rules').check();
        await page.getByRole('button', { name: 'Join the match' }).click();
        await expect(page.getByRole('heading', { name: squad })).toBeVisible();
        invite ||= await page.locator('.code-text').innerText();
        pages[role] = page;
        await expect(page.getByRole('button', { name: 'Turn on location first' })).toBeDisabled();
        if (squad === 'Night Owls' && role === 'gunner') { await page.locator('.location-gate').scrollIntoViewIfNeeded(); await shot(page, 'hunt-gate'); }
        if (refuses) {
          await page.getByRole('button', { name: 'Turn on location', exact: true }).click();
          await expect(page.getByText('Your phone blocked location')).toBeVisible();
          await host.getByRole('button', { name: 'Squads' }).click();
          await host.getByRole('button', { name: /Owls medic/ }).click();
          await host.getByRole('button', { name: 'Let them play without location' }).click();
          await host.getByRole('button', { name: 'Close' }).click();
          await host.getByRole('button', { name: 'Control' }).click();
        } else await page.getByRole('button', { name: 'Turn on location', exact: true }).click();
        await page.getByRole('button', { name: 'I’m ready' }).click();
      }
      team[squad] = pages;
    }
    await expect(host.getByText('6 ready, 6 online, 5 sharing location')).toBeVisible();
  });
  const owls = team['Night Owls']!;
  const tigers = team['Paper Tigers']!;
  const scan = async (page: Page, station: string) => {
    await pointAt(page, `OSC1:${codes[station]}`);
    await page.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect(page.locator('.camera')).toHaveCount(0, { timeout: 15_000 });
    await pointAt(page, null);
  };

  await test.step('rivals appear on the map and move', async () => {
    await host.getByRole('button', { name: 'Start deployment' }).click();
    await host.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(owls.scout.getByText('Walk to your spawn, your first circle')).toBeVisible();
    await host.getByRole('button', { name: 'Go live now' }).click();
    await host.getByRole('button', { name: 'Go live', exact: true }).click();
    await expect(owls.scout.locator('.phase')).toContainText('Live');
    const garden = owls.scout.locator('.plates button', { hasText: 'Courtyard' });
    await expect(garden.locator('.rival-count')).toHaveText('2', { timeout: 20_000 });
    await garden.click();
    const rival = owls.scout.locator('.person.rival').first();
    await expect(rival).toBeVisible();
    await tigers.scout.waitForTimeout(8_500);
    await tigers.scout.context().setGeolocation(spot(plaza.x * aspect, plaza.y));
    await expect(owls.scout.locator(`.person.rival[style*="translate(${plaza.x * aspect}px"]`)).toHaveCount(1, { timeout: 20_000 });

    await shot(owls.scout, 'hunt-map');
  });

  await test.step('The Stalker gets a clue to a hidden QR code', async () => {
    await owls.scout.getByRole('button', { name: 'Find QR' }).click();
    await expect(owls.medic.getByRole('heading', { name: 'Clues' })).toBeVisible();
    await expect(owls.medic.getByText('Look where the light falls').first()).toBeVisible();
    await owls.scout.getByRole('heading', { name: 'Clues' }).scrollIntoViewIfNeeded();
    await shot(owls.scout, 'hunt-clue');
  });

  let pass = '';
  await test.step('solving enough QR codes earns the pass', async () => {
    for (const role of ROLES) await scan(owls[role], 's-atrium');
    await owls.scout.locator('.mission', { hasText: 'The front desk safe' }).getByRole('button', { name: 'Start mission' }).click();
    const value: Record<string, string> = {};
    for (const role of ROLES) {
      await expect(owls[role].locator('.mission.active')).toBeVisible();
      for (const text of await owls[role].locator('.mission.active .clues strong').allInnerTexts()) for (const [, glyph, digit] of text.matchAll(/([●■▲★]) = (\d)/g)) value[glyph!] = digit!;
    }
    const form = owls.decoder.locator('.mission.active');
    const order = (await form.locator('.prompt').innerText()).match(/[●■▲★]/g)!;
    await form.getByLabel('Answer').fill(order.map((g) => value[g]).join(''));
    await form.getByRole('button', { name: 'Submit' }).click();
    await expect(owls.gunner.getByRole('heading', { name: 'Your pass to the final' })).toBeVisible();
    pass = await owls.gunner.locator('.pass-card .code-text').innerText();
    await owls.gunner.locator('.pass-card').scrollIntoViewIfNeeded();
    await shot(owls.gunner, 'hunt-pass');
    await expect(tigers.gunner.getByText('Night Owls earned a pass').first()).toBeVisible();
  });

  if (SHOTS) {
    await owls.gunner.getByRole('button', { name: 'Map' }).click();
    await owls.gunner.waitForTimeout(7_500);
    await shot(owls.gunner, 'hunt-map-indoors');
    await host.locator('.floors button', { hasText: 'C ·' }).click();
    await host.locator('.floors').scrollIntoViewIfNeeded();
    await shot(host, 'hunt-host-map');
  }

  await test.step('the host scans the pass by camera and starts the final for that squad only', async () => {
    await host.getByRole('button', { name: 'Start finale now' }).click();
    await host.getByRole('button', { name: 'Start finale', exact: true }).click();
    await expect(tigers.gunner.getByRole('heading', { name: 'No pass this time' })).toBeVisible();
    await shot(tigers.gunner, 'hunt-no-pass');
    await expect(owls.gunner.getByRole('heading', { name: 'Shadow Core' })).toHaveCount(0);
    await pointAt(host, `OSP1:${pass}`);
    await host.getByRole('button', { name: 'Scan a pass' }).click();
    await expect(host.locator('.pass-list .scanned')).toContainText('Night Owls');
    await expect(owls.medic.getByRole('heading', { name: 'You are in the final challenge' })).toBeVisible();
    await shot(host, 'hunt-host-final');
    await host.getByRole('button', { name: 'Start the final now' }).click();
    await host.getByRole('button', { name: 'Start for everyone' }).click();
    await expect(owls.gunner.getByRole('heading', { name: 'Shadow Core' })).toBeVisible();
    await expect(tigers.gunner.getByRole('heading', { name: 'Shadow Core' })).toHaveCount(0);
  });

  expect(errors).toEqual([]);
});
