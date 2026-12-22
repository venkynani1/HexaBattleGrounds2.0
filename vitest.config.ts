import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/{unit,integration}/**/*.test.ts'],
    testTimeout: 20_000,
    // Each file empties the database first, so files that share a real one must take turns.
    fileParallelism: !process.env.TEST_DATABASE_URL,
  },
});
