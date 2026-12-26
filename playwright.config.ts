import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/** Each spec gets a server of its own, so they can run side by side. */
const specs = { match: 3210, editor: 3211, hunt: 3212, challenges: 3213, 'event-day': 3214, demo: 3215 };
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 10_000 },
  workers: 2,
  fullyParallel: true,
  reporter: [['list']],
  use: { permissions: ['camera'], actionTimeout: 15_000 },
  projects: Object.entries(specs).map(([name, port]) => ({ name, testMatch: `${name}.spec.ts`, use: { baseURL: `http://localhost:${port}` } })),
  webServer: Object.values(specs).map((port) => ({
    command: 'node dist/server/index.js',
    url: `http://localhost:${port}/healthz`,
    env: { PORT: String(port), HOST_PASSWORD: 'e2e host password', DATA_DIR: mkdtempSync(join(tmpdir(), 'shadows-e2e-')), DATABASE_URL: '', PUBLIC_URL: '' },
    reuseExistingServer: false,
  })),
});
