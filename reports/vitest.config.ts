import { defineConfig } from 'vitest/config';

// UTC, as in production: PGlite takes its timezone from the process.
process.env.TZ = 'UTC';

export default defineConfig({
  test: {
    environment: 'node',
    // PGlite takes seconds to start and migrate, longer on a busy machine.
    hookTimeout: 60_000,
    testTimeout: 20_000,
    include: ['src/**/*.test.ts'],
    // Show logs only when a test fails.
    silent: 'passed-only'
  }
});
