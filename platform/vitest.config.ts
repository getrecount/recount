import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // PGlite takes seconds to start and migrate, longer on a busy machine.
    hookTimeout: 60_000,
    testTimeout: 20_000,
    include: ['src/**/*.test.ts'],
    // Some tests drive failure paths that log.
    silent: 'passed-only'
  }
});
