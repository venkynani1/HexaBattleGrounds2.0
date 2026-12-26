import { expect, test } from '@playwright/test';

test('a host draws a campus from nothing and gets it ready to play', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/host');
  await page.getByLabel('Host password').fill('e2e host password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Mark one zone with a station as the Shadow Core.')).toBeVisible();
  await page.getByRole('button', { name: 'Campus' }).click();
  await page.getByRole('button', { name: 'Add a building' }).click();
  await page.getByLabel('Name', { exact: true }).first().fill('Head office');

  // A plan image, made here so that no real one is ever in the repository.
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 800; c.height = 400;
    const x = c.getContext('2d')!;
    x.fillStyle = '#dde3e6'; x.fillRect(0, 0, 800, 400); x.strokeRect(20, 20, 360, 360);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  await page.getByLabel('Floor plan image').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.locator('.floor image')).toBeVisible();

  const map = page.locator('.floor');
  const at = async (x: number, y: number) => { const b = (await map.boundingBox())!; return [b.x + b.width * x, b.y + b.height * y] as const; };
  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...(await at(...from)));
    await page.mouse.down();
    await page.mouse.move(...(await at(...to)), { steps: 4 });
    await page.mouse.up();
  };
  await page.getByRole('button', { name: 'Rectangle zone' }).click();
  await drag([0.05, 0.1], [0.45, 0.9]);
  await page.getByLabel('Name', { exact: true }).fill('Atrium');
  await page.getByLabel('Squads can spawn here').check();
  await page.getByLabel('Shadow Core: hosts the finale').check();

  await page.getByRole('button', { name: 'Outline zone' }).click();
  for (const [x, y] of [[0.6, 0.1], [0.95, 0.2], [0.8, 0.5], [0.6, 0.1]] as const) await page.mouse.click(...(await at(x, y)));
  await page.getByLabel('Name', { exact: true }).fill('Server room');
  await page.getByLabel('Restricted: nobody may enter').check();

  const place = async (x: number, y: number) => { await page.getByRole('button', { name: 'Station', exact: true }).click(); await page.mouse.click(...(await at(x, y))); };
  await place(0.78, 0.25);
  await expect(page.getByText('Place stations inside a play zone')).toBeVisible();
  await place(0.15, 0.4);
  await page.getByLabel('Label on the poster').fill('Front desk');
  await place(0.35, 0.4);
  await page.getByLabel('Label on the poster').fill('Coat rack');
  await drag([0.35, 0.4], [0.35, 0.7]);
  await page.getByRole('button', { name: 'Save campus' }).click();
  await expect(page.getByText('Campus saved')).toBeVisible();
  await expect(page.getByText('Before a match can start')).toHaveCount(0);

  await page.getByRole('button', { name: 'Missions' }).click();
  await page.getByRole('button', { name: '+ Mission at Front desk' }).click();
  await page.getByLabel('Title').fill('Founding year');
  await page.getByLabel('Type').selectOption('question');
  await page.getByRole('button', { name: 'Save missions' }).click();
  await expect(page.getByText('Founding year needs a question and an answer')).toBeVisible();
  await page.getByLabel('Question').fill('When did the company start?');
  await page.getByLabel('Accepted answers, one per line').fill('1999\nnineteen ninety-nine');
  await page.getByRole('button', { name: 'Save missions' }).click();
  await expect(page.getByText('Campus saved')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Campus' }).click();
  await expect(page.locator('.floor image')).toBeVisible();
  const saved = await page.evaluate(async () => (await (await fetch('/api/host/campus')).json()).campus);
  expect(saved.buildings[0].floors[0].aspect).toBe(2);
  expect(saved.checkpoints.map((c: { label: string }) => c.label)).toEqual(['Front desk', 'Coat rack']);
  expect(saved.checkpoints[1].position.y).toBeGreaterThan(650);
  expect(saved.missions[0].answers).toEqual(['1999', 'nineteen ninety-nine']);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/editor.png` });

  // A copy in a file brings back everything, plan included, after the campus is gone.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save to a file' }).click();
  const copy = await (await download).path();
  await page.getByRole('button', { name: 'Delete building' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  // The file is opened while the save is still on its way, and must survive it.
  await page.route('**/api/host/campus', async (route) => { if (route.request().method() === 'PUT') await new Promise((r) => { setTimeout(r, 700); }); await route.continue(); });
  await page.getByRole('button', { name: 'Save campus' }).click();
  await expect(page.getByText('Draw your campus')).toBeVisible();
  await page.getByLabel('Campus file').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(page.getByText('That is not a campus file')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open a file' })).toBeEnabled();
  await page.getByLabel('Campus file').setInputFiles(copy);

  // A file opens as a draft. What players get changes only after a clear yes.
  await expect(page.getByRole('heading', { name: 'Campus draft' })).toBeVisible();
  await expect(page.locator('.floor image')).toBeVisible();
  const current = async () => page.evaluate(async () => (await (await fetch('/api/host/campus')).json()).campus);
  expect((await current()).buildings).toEqual([]);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/draft.png` });
  await page.getByRole('button', { name: 'Make this the current campus' }).click();
  await expect(page.getByRole('dialog')).toContainText('Stations: 2, with 2 open for play');
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/activate.png` });
  await page.getByRole('button', { name: 'Make it current', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Campus', exact: true })).toBeVisible();
  await expect(page.locator('.floor image')).toBeVisible();
  expect(await current()).toEqual(saved);

  // Going back restores the version before, and the draft is still there to use again.
  await page.getByRole('button', { name: 'Drafts and versions' }).click();
  await page.getByRole('button', { name: 'Compare and go back' }).first().click();
  await page.getByRole('button', { name: 'Go back to this version' }).click();
  await expect.poll(async () => (await current()).buildings.length).toBe(0);
  await page.getByRole('button', { name: 'Open', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Campus draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Make this the current campus' }).click();
  await page.getByRole('button', { name: 'Make it current', exact: true }).click();
  await expect.poll(current).toEqual(saved);

  await page.getByRole('button', { name: 'Print' }).click();
  await expect(page.locator('.sheets article')).toHaveCount(2);
  await expect(page.locator('.sheets')).not.toContainText('Front desk');
  if (process.env.E2E_SHOTS) await page.pdf({ path: `${process.env.E2E_SHOTS}/posters.pdf`, preferCSSPageSize: true });
  expect(errors).toEqual([]);
});
