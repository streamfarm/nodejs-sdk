import { defineConfig } from 'vitest/config';

// The run against a real API (npm run test:live): see test/live/live.test.ts.
export default defineConfig({
  test: {
    include: ['test/live/**/*.test.ts'],
    testTimeout: 60_000,
    fileParallelism: false,
  },
});
