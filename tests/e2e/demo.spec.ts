import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { Role } from '../../src/shared/constants.ts';

/* The desk demo in docs/DESK_DEMO.md, step by step. When a button changes its name, this test says so before a guest does. */

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

/** A private window on the same laptop. It has no camera, so codes are typed. */
async function player(browser: Browser, match: string, squad: string, role: Role, name: string, invite = ''): Promise<{ page: Page; invite: string }> {
  const page = await (await browser.newContext({ viewport: { width: 420, height: 860 }, permissions: [] })).newPage();
  await page.goto(`/join/${match}${invite && `?squad=${invite}`}`);
  await page.getByLabel('Your nickname').fill(name);
  if (!invite) await page.getByLabel('Squad name').fill(squad);
  await page.locator(`.role-card.role-${role}`).click();
  await page.getByLabel('I will play by these rules').check();
  await page.getByRole('button', { name: 'Join the match' }).click();
  await expect(page.getByRole('heading', { name: squad })).toBeVisible();
  return { page, invite: invite || (await page.locator('.code-text').innerText()) };
}

test('the ten-minute desk demo works as written', async ({ browser }) => {
  const host = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const open = (name: string) => host.getByRole('navigation').getByRole('button', { name }).click();
  let codes: Record<string, string> = {};

  await test.step('A. set the table', async () => {
    await host.goto('/host');
    await host.getByLabel('Host password').fill('e2e host password');
    await host.getByRole('button', { name: 'Sign in' }).click();
    await open('Campus');
    await host.getByRole('button', { name: 'Load the sample campus' }).click();
    await expect(host.getByText('This is the sample campus')).toBeVisible();
    await open('Missions');
    await host.getByRole('button', { name: /The locked reading room/ }).click();
    await host.getByLabel('In use').uncheck();
    await host.getByRole('button', { name: 'Save missions' }).click();
    await expect(host.getByText('Unsaved changes')).toHaveCount(0);
    await open('Rules');
    await host.getByRole('button', { name: 'Practice defaults' }).click();
    await host.getByLabel(/^Players must share their location/).uncheck();
    await host.getByLabel('QR codes to solve for the pass').fill('1');
    await host.getByRole('button', { name: 'Save rules' }).click();
    await expect(host.getByText('Rules saved')).toBeVisible();
    await open('Print');
    await host.getByLabel('Posters per A4 page').selectOption('6');
    for (const article of await host.locator('.sheets article').all()) codes[(await article.locator('header b').innerText()).replace('QR', '')] = await article.locator('footer strong').innerText();
    expect(Object.keys(codes)).toHaveLength(10);
    await open('Control');
  });

  const match = await host.locator('.match-code').innerText();
  const { page: owlBoss, invite: owls } = await player(browser, match, 'Night Owls', 'gunner', 'Asha');
  const { page: owlHacker } = await player(browser, match, 'Night Owls', 'decoder', 'Kabir', owls);
  const { page: tigerBoss, invite: tigers } = await player(browser, match, 'Paper Tigers', 'gunner', 'Meena');
  const { page: tigerHacker } = await player(browser, match, 'Paper Tigers', 'decoder', 'Ravi', tigers);
  const type = async (page: Page, qr: number) => {
    await page.getByRole('button', { name: 'Scan', exact: true }).click();
    await page.getByLabel('Code printed on the station poster').fill(codes[qr]!);
    await page.getByLabel('Code printed on the station poster').press('Enter');
    await expect(page.locator('.camera')).toHaveCount(0);
  };

  await test.step('B. start', async () => {
    await host.getByRole('button', { name: 'Start deployment' }).click();
    await host.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(owlBoss.getByText('Walk to your spawn').first()).toBeVisible();
    await host.getByRole('button', { name: 'Go live now' }).click();
    await host.getByRole('button', { name: 'Go live', exact: true }).click();
    await expect(owlBoss.locator('.phase')).toContainText('Live');
  });

  await test.step('C. two phones get two halves of one puzzle, and a closed station costs nothing', async () => {
    for (const p of [tigerBoss, tigerHacker]) await type(p, 3);
    await tigerHacker.locator('.mission', { hasText: 'Order number nine' }).getByRole('button', { name: 'Start challenge' }).click();
    for (const p of [tigerBoss, tigerHacker]) await expect(p.locator('.mission.active .arena')).toBeVisible();
    await shot(tigerHacker, 'demo-puzzle');
    await host.getByRole('button', { name: 'All 10' }).click();
    await host.locator('.floors button').first().click();
    await host.getByRole('button', { name: /Café noticeboard/ }).first().click();
    await host.getByRole('button', { name: 'Close this station now' }).click();
    await expect(tigerHacker.locator('.mission.active')).toHaveCount(0);
    await expect(tigerBoss.getByText('You lose nothing').first()).toBeVisible();
  });

  await test.step('D. a solved QR code earns the pass', async () => {
    for (const p of [owlBoss, owlHacker]) await type(p, 5);
    const quiz = owlHacker.locator('.mission', { hasText: 'Quiet question' });
    await quiz.getByRole('button', { name: 'Start challenge' }).click();
    await quiz.getByRole('textbox').fill('Mars');
    await quiz.getByRole('button', { name: 'Submit' }).click();
    await expect(owlBoss.getByRole('heading', { name: 'Your pass to the final' })).toBeVisible();
  });

  await test.step('the health number stays readable on narrow phones', async () => {
    const size = owlBoss.viewportSize()!;
    await owlBoss.getByRole('button', { name: 'Map', exact: true }).click();
    for (const width of [320, 360, 375, 390, 412]) {
      await owlBoss.setViewportSize({ width, height: 640 });
      // The longest role name is the hard case for this card.
      const [card, health] = await owlBoss.locator('.vitals').evaluate((el) => {
        el.querySelector('.role-name')!.textContent = 'THE STALKER';
        return [el, el.querySelector('strong.tabular')!].map((e) => e.getBoundingClientRect().right);
      });
      expect(health, `at ${width} pixels`).toBeLessThanOrEqual(card!);
      expect(await owlBoss.evaluate(() => document.documentElement.scrollWidth), `at ${width} pixels`).toBeLessThanOrEqual(width);
      await shot(owlBoss, `demo-narrow-${width}`);
    }
    await owlBoss.setViewportSize(size);
  });

  await test.step('E. a surprise', async () => {
    await open('Events');
    await host.locator('.kinds button', { hasText: 'Golden' }).click();
    await host.locator('#ev-station').selectOption(await host.locator('#ev-station option', { hasText: 'Garden arch' }).getAttribute('value'));
    await host.getByRole('button', { name: 'Start it now' }).click();
    await expect(tigerBoss.locator('.special', { hasText: 'Golden' })).toBeVisible();
    // Practice rules want five seconds between two stations. People at a desk take longer anyway.
    await tigerBoss.waitForTimeout(5_000);
    await type(tigerBoss, 9);
    await expect(host.getByText('Won by Paper Tigers (+250)')).toBeVisible();
  });

  await test.step('F. the emergency stop', async () => {
    await host.getByRole('button', { name: 'Emergency stop' }).click();
    await host.getByRole('button', { name: 'Stop now' }).click();
    for (const p of [owlBoss, owlHacker, tigerBoss, tigerHacker]) {
      await expect(p.getByRole('heading', { name: 'Stop', exact: true })).toBeVisible({ timeout: 2_000 });
      await p.getByRole('button', { name: 'I have stopped' }).click();
    }
    await expect(host.getByText('4 of 4 confirmed')).toBeVisible();
    await host.getByRole('button', { name: 'Resume match' }).click();
    await expect(owlBoss.getByRole('heading', { name: 'Stop', exact: true })).toHaveCount(0);
  });

  await test.step('G. the final', async () => {
    await open('Control');
    await host.getByRole('button', { name: 'Start finale now' }).click();
    await host.getByRole('button', { name: 'Start finale', exact: true }).click();
    const pass = await owlBoss.locator('.pass-card .code-text').innerText();
    await host.getByRole('button', { name: 'Scan a pass' }).click();
    await host.getByLabel('Code under the pass').fill(pass);
    await host.getByLabel('Code under the pass').press('Enter');
    await expect(host.locator('.pass-list .scanned')).toContainText('Night Owls');
    await host.getByRole('button', { name: 'Start the final now' }).click();
    await host.getByRole('button', { name: 'Start for everyone' }).click();
    await expect(owlBoss.getByRole('heading', { name: 'Shadow Core' })).toBeVisible();
    await expect(tigerBoss.getByRole('heading', { name: 'Shadow Core' })).toHaveCount(0);
    await shot(host, 'demo-final');
  });

  await test.step('H. results', async () => {
    await host.getByRole('button', { name: 'End match' }).click();
    await host.getByRole('dialog').getByRole('button', { name: 'End match' }).click();
    await expect(host.getByRole('heading', { name: 'Paper Tigers win' })).toBeVisible();
    await expect(owlBoss.getByText(/LinkedIn/).first()).toBeVisible();
    await open('History');
    await expect(host.getByRole('heading', { name: 'History' })).toBeVisible();
    await shot(host, 'demo-history');
  });
});
