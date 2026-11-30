import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/live/**'],
    // Locally a quarter of the cores, so the machine stays usable; CI keeps the default.
    ...(process.env.CI ? {} : { maxWorkers: '25%' }),
  },
});
