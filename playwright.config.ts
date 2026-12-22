import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

const port = 3210;
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${port}`, permissions: ['camera'] },
  webServer: {
    command: 'node dist/server/index.js',
    url: `http://localhost:${port}/healthz`,
    env: { PORT: String(port), HOST_PASSWORD: 'e2e host password', DATA_DIR: mkdtempSync(join(tmpdir(), 'shadows-e2e-')), DATABASE_URL: '', PUBLIC_URL: '' },
    reuseExistingServer: false,
  },
});
