import { defineConfig } from 'vitest/config';

// Run in UTC like production: PGlite takes its timezone from the process.
process.env.TZ = 'UTC';

export default defineConfig({
  test: {
    environment: 'node',
    // PGlite takes seconds to start and migrate, longer on a busy machine.
    hookTimeout: 60_000,
    testTimeout: 20_000,
    include: ['src/**/*.test.ts'],
    silent: 'passed-only'
  }
});
