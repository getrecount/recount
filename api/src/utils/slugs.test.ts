import { afterEach, describe, expect, test, vi } from 'vitest';

import { toSlug, isReservedTeamSlug } from './slugs';

describe('toSlug', () => {
  test('lowercases input', () => {
    expect(toSlug('MyProject')).toBe('myproject');
  });

  test('trims whitespace', () => {
    expect(toSlug('  hello  ')).toBe('hello');
  });

  test('replaces spaces with hyphens', () => {
    expect(toSlug('my project name')).toBe('my-project-name');
  });

  test('collapses multiple spaces into one hyphen', () => {
    expect(toSlug('my  project')).toBe('my-project');
  });

  test('strips non-alphanumeric non-hyphen characters', () => {
    expect(toSlug('hello! world@2024')).toBe('hello-world2024');
  });

  test('handles empty string', () => {
    expect(toSlug('')).toBe('');
  });

  test('preserves existing hyphens', () => {
    expect(toSlug('my-project')).toBe('my-project');
  });

  test('strips leading and trailing hyphens', () => {
    expect(toSlug('-my project-')).toBe('my-project');
  });

  test('an all-punctuation name produces an empty slug', () => {
    expect(toSlug('   ')).toBe('');
  });

  // Non-slug pages sit behind '-', which only works while no slug is one.
  test.each(['-', '--', ' - ', '-!-', '- -'])(
    "never makes '-': '%s'",
    (name) => {
      expect(toSlug(name)).toBe('');
    }
  );
});

describe('isReservedTeamSlug', () => {
  afterEach(() => vi.unstubAllEnvs());

  test.each(['app', 'api', 'cdn', 'domains', 'www', 'portal'])(
    'flags a host of ours, or one that would pass for ours: %s',
    (slug) => {
      expect(isReservedTeamSlug(slug)).toBe(true);
    }
  );

  test.each(['acme', 'mcp', 'token', 'teams', 'projects', 'users'])(
    "doesn't flag a name that's only a path's: %s",
    (slug) => {
      expect(isReservedTeamSlug(slug)).toBe(false);
    }
  );

  test('flags what RESERVED_TEAM_SLUGS adds, as well as its own', () => {
    vi.stubEnv('RESERVED_TEAM_SLUGS', 'grafana, Example-Co,');
    expect(isReservedTeamSlug('grafana')).toBe(true);
    expect(isReservedTeamSlug('example-co')).toBe(true);
    expect(isReservedTeamSlug('app')).toBe(true);
    expect(isReservedTeamSlug('acme')).toBe(false);
    expect(isReservedTeamSlug('')).toBe(false);
  });
});
