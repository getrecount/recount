import { describe, expect, test } from 'vitest';

import { missingSettings } from './requiredSettings';

describe('missingSettings', () => {
  test('names each required setting that is unset or empty in production', () => {
    expect(
      missingSettings({ NODE_ENV: 'production', PORTAL_ROOT_DOMAIN: '' })
    ).toEqual(['PORTAL_ROOT_DOMAIN', 'MAIL_FROM_ADDRESS']);
    expect(
      missingSettings({
        NODE_ENV: 'production',
        PORTAL_ROOT_DOMAIN: 'recount.example.org'
      })
    ).toEqual(['MAIL_FROM_ADDRESS']);
  });

  test('is satisfied once both are set', () => {
    expect(
      missingSettings({
        NODE_ENV: 'production',
        PORTAL_ROOT_DOMAIN: 'recount.example.org',
        MAIL_FROM_ADDRESS: 'noreply@recount.example.org'
      })
    ).toEqual([]);
  });

  test('asks for nothing outside production, where each has a local default', () => {
    expect(missingSettings({ NODE_ENV: 'development' })).toEqual([]);
  });
});
