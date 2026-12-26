import { devices, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { ROLES } from '../../src/shared/constants.ts';
import type { Role } from '../../src/shared/constants.ts';
import { fakeCamera, pointAt } from './camera.ts';

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const errors: string[] = [];
const watch = (page: Page, who: string) => page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));

/** A phone whose owner says no to the camera, or yes, as `camera` says. Location is never allowed unless asked for. */
async function phone(browser: Browser, who: string, { camera, location }: { camera: boolean; location: boolean }): Promise<Page> {
  const { defaultBrowserType: _, ...device } = devices['Pixel 7']!;
  const context = await browser.newContext({ ...device, permissions: location ? ['geolocation'] : [], geolocation: { latitude: 12.8, longitude: 80.2 } });
  const page = await context.newPage();
  watch(page, who);
  if (camera) await fakeCamera(page);
  else await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('No', 'NotAllowedError'); }; });
  return page;
}

async function join(page: Page, match: string, role: Role, name: string, squad: string, invite = ''): Promise<string> {
  await page.goto(invite ? `/join/${match}?squad=${invite}` : `/join/${match}`);
  await page.getByLabel('Your nickname').fill(name);
  if (!invite) await page.getByLabel('Squad name').fill(squad);
  await page.locator(`.role-card.role-${role}`).click();
  await page.getByLabel('I will play by these rules').check();
  await page.getByRole('button', { name: 'Join the match' }).click();
  await expect(page.getByRole('heading', { name: squad })).toBeVisible();
  return page.locator('.code-text').first().innerText();
}

test('a full match copes with phones that are not ready, surprise events and an emergency', async ({ browser }) => {
  const host = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  watch(host, 'host');
  await host.goto('/host');
  await host.getByLabel('Host password').fill('e2e host password');
  await host.getByRole('button', { name: 'Sign in' }).click();
  await expect(host.locator('.match-code')).toBeVisible();
  const codes = await host.evaluate(async () => {
    const headers = { 'x-office-shadows': '1', 'content-type': 'application/json' };
    const { revision } = await (await fetch('/api/host/campus')).json();
    return (await (await fetch('/api/host/campus/sample', { method: 'POST', headers, body: JSON.stringify({ revision }) })).json()).codes as Record<string, string>;
  });
  await host.getByRole('button', { name: 'Rules' }).click();
  await host.getByRole('button', { name: 'Siruseri event, low data' }).click();
  await expect(host.getByLabel('Seconds between map updates')).toHaveValue('10');
  await host.getByRole('button', { name: 'Siruseri event', exact: true }).click();
  await expect(host.getByLabel('Seconds between map updates')).toHaveValue('3');
  await host.getByLabel('QR codes to solve for the pass').fill('3');
  await host.getByRole('button', { name: 'Save rules' }).click();
  await expect(host.getByText('Rules saved')).toBeVisible();
  await host.reload();
  const match = await host.locator('.match-code').innerText();

  const boss = await phone(browser, 'boss', { camera: true, location: true });
  const clutch = await phone(browser, 'clutch', { camera: false, location: false });
  await test.step('the equipment check decides who can get ready', async () => {
    const invite = await join(boss, match, 'gunner', 'Asha', 'Night Owls');
    await expect(boss.getByRole('button', { name: 'Turn on location first' })).toBeDisabled();
    await boss.getByRole('button', { name: 'Turn on location', exact: true }).click();
    await expect(boss.getByRole('button', { name: 'Check your camera first' })).toBeDisabled();
    await boss.getByRole('button', { name: 'Check camera' }).click();
    await expect(boss.getByText('Works, and is off again')).toBeVisible();
    await expect(boss.locator('video')).toHaveCount(0);
    await boss.locator('.equipment').scrollIntoViewIfNeeded();
    await shot(boss, 'day-equipment');
    await boss.getByRole('button', { name: 'I’m ready' }).click();

    await join(clutch, match, 'medic', 'Ravi', 'Night Owls', invite);
    await clutch.getByRole('button', { name: 'Check camera' }).click();
    await expect(clutch.getByText('Blocked for this page')).toBeVisible();
    await clutch.locator('.equipment').scrollIntoViewIfNeeded();
    await shot(clutch, 'day-camera-denied');

    // Six more people joined on phones that have since gone to sleep.
    const add = async (role: Role, name: string, squad: object) => {
      const r = await host.request.post('/api/join', { data: { matchCode: match, name, role, squad } });
      expect(r.ok()).toBe(true);
    };
    await add('scout', 'Meena', { mode: 'join', code: invite });
    await add('decoder', 'Kabir', { mode: 'join', code: invite });
    await add('gunner', 'Tiger 1', { mode: 'create', name: 'Paper Tigers' });
    await host.getByRole('button', { name: 'Squads' }).click();
    const other = (await host.locator('.squad-card', { hasText: 'Paper Tigers' }).innerText()).match(/Code (\w{6})/)![1]!;
    for (const role of ROLES.filter((r) => r !== 'gunner')) await add(role, `Tiger ${role}`, { mode: 'join', code: other });
  });

  await test.step('the Game Master sees every gap, solves some and starts without the rest', async () => {
    await host.getByRole('button', { name: 'Control', exact: true }).click();
    await expect(host.getByRole('heading', { name: 'Phones: 1 of 8 ready' })).toBeVisible();
    await expect(host.getByRole('button', { name: 'Start deployment' })).toBeDisabled();
    const ravi = host.locator('.ready-list li', { hasText: 'Ravi' });
    await ravi.getByRole('button', { name: 'Let them play with QR codes only' }).click();
    await ravi.getByRole('button', { name: 'Let them type codes' }).click();
    await clutch.getByRole('button', { name: 'I’m ready' }).click();
    await expect(host.getByRole('heading', { name: 'Phones: 2 of 8 ready' })).toBeVisible();
    await shot(host, 'day-readiness');
    await host.getByRole('button', { name: 'Start without 6 phones' }).click();
    await host.getByLabel(/^Reason\./).fill('Six phones follow in the briefing room');
    await shot(host, 'day-override');
    await host.getByRole('button', { name: 'Start the match anyway' }).click();
    await expect(boss.getByText('Walk to your spawn').first()).toBeVisible();
    await host.getByRole('button', { name: 'Go live now' }).click();
    await host.getByRole('button', { name: 'Go live', exact: true }).click();
    await expect(boss.locator('.phase')).toContainText('Live');
  });

  await test.step('someone without camera or location plays by typing codes', async () => {
    await clutch.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect(clutch.getByText(/camera/i).first()).toBeVisible();
    await shot(clutch, 'day-scan-denied');
    await clutch.getByLabel('Code printed on the station poster').fill(codes['s-atrium']!);
    await clutch.getByLabel('Code printed on the station poster').press('Enter');
    await expect(clutch.locator('.camera')).toHaveCount(0);
    await expect(clutch.locator('.mission').first()).toBeVisible();
  });

  await test.step('turning location off in play tells the server, and only QR codes stay', async () => {
    await boss.getByRole('button', { name: 'Squad', exact: true }).click();
    await host.getByRole('button', { name: 'Squads' }).click();
    await host.getByRole('button', { name: 'Night Owls', exact: true }).click();
    const asha = host.getByRole('dialog').getByRole('row', { name: /Asha/ });
    await expect(asha).toContainText('Shared');
    await boss.getByLabel('Share my location during the match').click();
    await expect(asha).toContainText('Off');
    await expect(boss.getByLabel('Share my location during the match')).not.toBeChecked();
    await boss.getByLabel('Share my location during the match').click();
    await expect(asha).toContainText('Shared');
    await host.getByRole('button', { name: 'Close' }).click();
  });

  await test.step('a golden QR rewards once, and a photo prop is judged in order', async () => {
    await host.getByRole('button', { name: 'Events' }).click();
    await host.locator('.kinds button', { hasText: 'Golden' }).click();
    await host.getByLabel('Station', { exact: true }).first().selectOption(await host.locator('#ev-station option', { hasText: 'Café' }).getAttribute('value'));
    await host.getByRole('button', { name: 'Start it now' }).click();
    await shot(host, 'day-events');
    await boss.getByRole('button', { name: 'Missions' }).click();
    await expect(boss.locator('.special', { hasText: 'Golden' })).toBeVisible();
    await shot(boss, 'day-golden');
    await pointAt(boss, `OSC1:${codes['s-cafe']}`);
    await boss.getByRole('button', { name: 'Scan it' }).click();
    await expect(boss.locator('.topbar')).toContainText('270', { timeout: 15_000 });
    await expect(boss.locator('.special')).toHaveCount(0);
    await expect(host.getByText('Won by Night Owls (+250)')).toBeVisible();

    await host.locator('.kinds button', { hasText: 'photo' }).click();
    await host.getByRole('button', { name: 'Start it now' }).click();
    const special = boss.locator('.special.photo');
    await expect(special).toBeVisible();
    const jpeg = await host.evaluate(() => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const x = c.getContext('2d')!; x.fillStyle = '#c83'; x.fillRect(0, 0, 640, 480); return c.toDataURL('image/jpeg').split(',')[1]!; });
    await special.getByLabel('Prop photo').setInputFiles({ name: 'prop.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64') });
    await expect(boss.getByRole('heading', { name: 'Check your photo' })).toBeVisible();
    await expect(boss.getByRole('button', { name: 'Use this photo' })).toBeDisabled();
    await shot(boss, 'day-photo-check');
    await boss.getByRole('dialog').getByRole('checkbox').check();
    await boss.getByRole('button', { name: 'Use this photo' }).click();
    await expect(special).toContainText('number 1 in line');
    await expect(host.locator('.entries img')).toBeVisible();
    await shot(host, 'day-judging');
    await host.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(special).toContainText('Your squad has the reward');
    await host.getByRole('button', { name: 'Take back' }).click();
    await host.getByLabel('Reason, shown to the squad').fill('The prop is not in it');
    await host.getByRole('button', { name: 'Turn it down' }).click();
    await expect(special).toContainText('The prop is not in it');
    await expect(special).not.toContainText('Your squad has the reward');
  });

  await test.step('an emergency reaches a phone that was offline when it began', async () => {
    await clutch.context().setOffline(true);
    await expect(clutch.getByText('No connection for')).toBeVisible();
    await host.getByRole('button', { name: 'Emergency stop' }).click();
    await host.getByRole('dialog').getByRole('button', { name: /stop/i }).first().click();
    await expect(boss.getByRole('heading', { name: 'Stop', exact: true })).toBeVisible({ timeout: 2_000 });
    await boss.getByRole('button', { name: 'I have stopped' }).click();
    await expect(boss.getByText('The Game Master knows that you have seen this')).toBeVisible();
    await host.getByRole('button', { name: 'Control', exact: true }).click();
    await expect(host.locator('.ack-count')).toContainText('1 of 8');
    await expect(clutch.locator('.offline.long')).toContainText('may have stopped the match', { timeout: 20_000 });
    await shot(clutch, 'day-offline');
    await shot(host, 'day-emergency');
    await clutch.context().setOffline(false);
    await expect(clutch.getByRole('heading', { name: 'Stop', exact: true })).toBeVisible({ timeout: 10_000 });
    await clutch.reload();
    await clutch.getByRole('button', { name: 'I have stopped' }).click();
    await expect(host.locator('.ack-count')).toContainText('2 of 8');
  });

  await test.step('the squad drawer and the log have the whole story', async () => {
    await host.getByRole('button', { name: 'Squads' }).click();
    await host.getByRole('button', { name: 'Night Owls', exact: true }).click();
    await expect(host.getByRole('dialog')).toContainText('QR codes only');
    await shot(host, 'day-drawer');
    await host.getByRole('button', { name: 'Close' }).click();
    await host.getByRole('button', { name: 'Insights' }).click();
    await expect(host.getByText('Six phones follow in the briefing room').first()).toBeVisible();
    await shot(host, 'day-insights');
  });
  expect(errors).toEqual([]);
});
