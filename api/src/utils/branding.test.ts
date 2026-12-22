import { describe, test, expect, afterEach } from 'vitest';

import {
  brandingSchema,
  buildLogoUrl,
  buildPortalBrandingResponse
} from './branding';

const HASH = 'a'.repeat(64);

describe('brandingSchema', () => {
  test('accepts a valid sha256 logo hash', () => {
    const result = brandingSchema.safeParse({ logo: HASH });
    expect(result.success).toBe(true);
  });

  test('rejects a full URL as a logo value', () => {
    const result = brandingSchema.safeParse({
      logo: 'https://cdn.recount.example.org/team-1/proj-1/hash.png'
    });
    expect(result.success).toBe(false);
  });

  test('rejects a malformed hash', () => {
    const result = brandingSchema.safeParse({ logo: 'not-a-hash' });
    expect(result.success).toBe(false);
  });

  test('allows an unset logo', () => {
    const result = brandingSchema.safeParse({
      background: '#fefefe'
    });
    expect(result.success).toBe(true);
  });

  test('accepts a fully empty branding object', () => {
    const result = brandingSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  test('rejects a malformed hex color', () => {
    const result = brandingSchema.safeParse({
      background: 'not-a-color'
    });
    expect(result.success).toBe(false);
  });
});

describe('buildLogoUrl', () => {
  const originalCdnBaseUrl = process.env.CDN_BASE_URL;

  afterEach(() => {
    process.env.CDN_BASE_URL = originalCdnBaseUrl;
  });

  test("joins the CDN base URL with the team's portal logo key", () => {
    process.env.CDN_BASE_URL = 'https://cdn.recount.example.org';
    expect(buildLogoUrl('team-1', HASH)).toBe(
      `https://cdn.recount.example.org/branding/team-1/_portals/${HASH}.png`
    );
  });

  test('throws when CDN_BASE_URL is unset', () => {
    delete process.env.CDN_BASE_URL;
    expect(() => buildLogoUrl('team-1', HASH)).toThrow();
  });
});

describe('buildPortalBrandingResponse', () => {
  const originalCdnBaseUrl = process.env.CDN_BASE_URL;

  afterEach(() => {
    process.env.CDN_BASE_URL = originalCdnBaseUrl;
  });

  test('returns an all-null response for a null portal', () => {
    expect(buildPortalBrandingResponse(null)).toEqual({
      title: null,
      description: null,
      logo: null,
      background: null,
      card: null,
      accent: null
    });
  });

  test('shapes title/description and resolves the logo hash into a CDN URL', () => {
    process.env.CDN_BASE_URL = 'https://cdn.recount.example.org';
    const result = buildPortalBrandingResponse(
      {
        name: 'Acme Auditors',
        description: 'Read-only audit access',
        branding: { accent: '#123456', logo: HASH }
      },
      'team-1'
    );
    expect(result).toEqual({
      title: 'Acme Auditors',
      description: 'Read-only audit access',
      logo: `https://cdn.recount.example.org/branding/team-1/_portals/${HASH}.png`,
      background: null,
      card: null,
      accent: '#123456'
    });
  });

  test('drops the logo when the team is omitted, keeping the colors', () => {
    const result = buildPortalBrandingResponse({
      name: 'Acme Auditors',
      description: 'Read-only audit access',
      branding: { accent: '#123456', logo: HASH }
    });
    expect(result.logo).toBeNull();
    expect(result.accent).toBe('#123456');
  });

  test('defaults every field to null when the portal has no branding set', () => {
    const result = buildPortalBrandingResponse({
      name: 'Acme Auditors',
      description: null,
      branding: null
    });
    expect(result.logo).toBeNull();
    expect(result.background).toBeNull();
    expect(result.accent).toBeNull();
  });
});
