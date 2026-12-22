import z from 'zod';
import { brandingKey } from 'db';

const hexColor = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i)
  .nullable()
  .optional();

// Only the hash is stored; the URL is built on read, so a CDN domain change
// needs no migration.
const logoHash = z
  .string()
  .regex(/^[a-f0-9]{64}$/i, 'Logo must be a valid asset hash')
  .nullable()
  .optional();

// One theme per portal; the client derives text contrast from the background.
export const brandingSchema = z
  .object({
    logo: logoHash,
    background: hexColor,
    card: hexColor,
    accent: hexColor
  })
  .nullable()
  .optional();

export type PortalBrandingShape = {
  logo?: string | null;
  background?: string | null;
  card?: string | null;
  accent?: string | null;
};

export type PortalBrandingResponse = PortalBrandingShape & {
  title: string | null;
  description: string | null;
};

export function buildLogoUrl(teamSlug: string, hash: string): string {
  const cdnBaseUrl = process.env.CDN_BASE_URL;
  if (!cdnBaseUrl) {
    throw new Error('CDN_BASE_URL not set');
  }
  return `${cdnBaseUrl}/${brandingKey(teamSlug, hash)}`;
}

// Shared by the authenticated and public branding endpoints. Omit `teamSlug`
// only when there's no portal.
export function buildPortalBrandingResponse(
  portal: {
    name: string;
    description: string | null;
    branding: unknown;
  } | null,
  teamSlug?: string
): PortalBrandingResponse {
  const branding = (portal?.branding ?? {}) as PortalBrandingShape;
  return {
    title: portal?.name ?? null,
    description: portal?.description ?? null,
    logo:
      branding.logo && teamSlug ? buildLogoUrl(teamSlug, branding.logo) : null,
    background: branding.background ?? null,
    card: branding.card ?? null,
    accent: branding.accent ?? null
  };
}
