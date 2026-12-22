import { vi } from 'vitest';

// A fresh src/config.ts loaded with VITE_PORTAL_ROOT_DOMAIN = `rootDomain`
// (it's read once at load). Unstubs env vars afterwards.
export async function configFor(
  rootDomain: string
): Promise<typeof import('@/config')> {
  vi.stubEnv('VITE_PORTAL_ROOT_DOMAIN', rootDomain);
  vi.resetModules();
  try {
    return await import('@/config');
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
}
