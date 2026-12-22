import { defineConfig } from 'vitest/config';
import path from 'path';

// As in production: PGlite takes its timezone from the process.
process.env.TZ = 'UTC';

export default defineConfig({
  test: {
    environment: 'node',
    // PGlite takes seconds to start and migrate, longer on a busy machine.
    hookTimeout: 60_000,
    testTimeout: 20_000,
    silent: 'passed-only',
    // Required in production; tests use a domain no one owns.
    env: {
      PORTAL_ROOT_DOMAIN: 'recount.example.org',
      MAIL_FROM_ADDRESS: 'noreply@recount.example.org'
    }
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  }
});
