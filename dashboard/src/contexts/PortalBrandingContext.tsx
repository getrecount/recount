import { createContext, useContext, useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useAuth } from '@/auth';
import { useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';

import { getPortalBranding } from '@/api/projects';
import { ApiError } from '@/api/client';
import type {
  PortalBranding,
  PortalBrandingFields,
  PortalProjectSummary
} from '@/types/projectMember';
import { queryKeys } from '@/api/queryKeys';
import { mix, isLightColor } from '@/utils/color';
import { useForcedTheme } from './ThemeContext';
import { useIsPortalContext, useResolvedTeamId } from './TeamContext';

type PortalBrandingContextValue = {
  branding: PortalBranding | null;
  // The branding request found the viewer is neither a team nor portal member.
  isNotFound: boolean;
  isPending: boolean;
  // Why the portal can't be shown when that request failed any other way
  // (e.g. the team no longer has portals).
  unavailableMessage: string | null;
};

const PortalBrandingContext = createContext<PortalBrandingContextValue>({
  branding: null,
  isNotFound: false,
  isPending: false,
  unavailableMessage: null
});

// Null outside a portal. The project comes back with the branding, since
// portal URLs name only the portal's own slug for it.
type PortalScope = {
  // `<portal>/<project>` on a project's pages, `<portal>` on the overview.
  portalSlug: string;
  projectSlug: string | undefined;
  projects: PortalProjectSummary[];
  project: PortalProjectSummary | null;
};

const PortalScopeContext = createContext<PortalScope | null>(null);

// Use this rather than route params in anything a portal renders.
export function useRouteSlugs(): {
  projectSlug: string | undefined;
  portalSlug: string | undefined;
} {
  const { projectSlug, portalSlug } = useParams({ strict: false }) as {
    projectSlug?: string;
    portalSlug?: string;
  };
  const scope = useContext(PortalScopeContext);
  return scope
    ? { projectSlug: scope.projectSlug, portalSlug: scope.portalSlug }
    : { projectSlug, portalSlug };
}

// Empty outside a portal.
export function usePortalProjects(): {
  projects: PortalProjectSummary[];
  project: PortalProjectSummary | null;
} {
  const scope = useContext(PortalScopeContext);
  return {
    projects: scope?.projects ?? [],
    project: scope?.project ?? null
  };
}

export function usePortalBranding(): PortalBranding | null {
  return useContext(PortalBrandingContext).branding;
}

export function usePortalAccessStatus(): {
  isNotFound: boolean;
  isPending: boolean;
  unavailableMessage: string | null;
} {
  const { isNotFound, isPending, unavailableMessage } = useContext(
    PortalBrandingContext
  );
  return { isNotFound, isPending, unavailableMessage };
}

// A portal has one look. A dark brand background (or card) gets the app's
// dark palette for everything branding doesn't set; no colors means light.
export function resolveBrandMode(
  branding: PortalBrandingFields | null
): 'light' | 'dark' {
  const base = branding?.background ?? branding?.card;
  if (!base) {
    return 'light';
  }
  return isLightColor(base) ? 'light' : 'dark';
}

const CSS_VAR_BY_FIELD = {
  background: '--color-bg-base',
  card: '--color-bg-surface',
  accent: '--color-accent'
} as const;

// Branding sets 3 colors; the other theme vars are derived with mix steps
// measured off index.css's stock themes, so stock colors reproduce the
// dashboard. Inputs step into the card rather than up off it, as the stock
// themes do.
export const SHADE_STEPS = {
  light: {
    elevated: 0.045,
    overlay: 0.08,
    muted: 0.02,
    border: 0.083,
    borderStrong: 0.157,
    input: 0.6
  },
  dark: {
    elevated: 0.03,
    overlay: 0.065,
    muted: 0.01,
    border: 0.08,
    borderStrong: 0.14,
    input: 0.25
  }
} as const;

function deriveShadeVars({
  mode,
  background,
  card,
  accent
}: {
  mode: 'light' | 'dark';
  background: string | null;
  card: string | null;
  accent: string | null;
}): Record<string, string> {
  const vars: Record<string, string> = {};
  const away = mode === 'light' ? 'black' : 'white';
  const into = mode === 'light' ? 'white' : 'black';
  const step = SHADE_STEPS[mode];

  // Elevated panels sit inside cards, so derive them from the card color.
  const surfaceBase = card ?? background;
  if (surfaceBase) {
    vars['--color-bg-elevated'] = mix(surfaceBase, away, step.elevated);
    vars['--color-bg-overlay'] = mix(surfaceBase, away, step.overlay);
    vars['--color-bg-input'] = mix(surfaceBase, into, step.input);
  }
  if (background) {
    vars['--color-bg-muted'] = mix(background, away, step.muted);
    vars['--color-border'] = mix(background, away, step.border);
    vars['--color-border-strong'] = mix(background, away, step.borderStrong);
  }
  if (accent) {
    // Text on a solid accent fill (Button's accent variant).
    vars['--color-accent-contrast'] = isLightColor(accent)
      ? '#000000'
      : '#ffffff';
    vars['--color-accent-hover'] = isLightColor(accent)
      ? mix(accent, 'black', 0.15)
      : mix(accent, 'white', 0.2);
    vars['--color-accent-muted'] = mix(
      accent,
      mode === 'light' ? 'white' : 'black',
      0.9
    );
  }
  return vars;
}

// Primary buttons in plain ink, never Recount's amber: a portal wears its
// customer's brand.
const PORTAL_PRIMARY_BUTTON = {
  light: {
    '--color-btn-primary-bg': '#18181b',
    '--color-btn-primary-bg-hover': '#2e2e34',
    '--color-btn-primary-text': '#ffffff',
    '--color-btn-primary-border': 'transparent'
  },
  dark: {
    '--color-btn-primary-bg': '#edebe7',
    '--color-btn-primary-bg-hover': '#ffffff',
    '--color-btn-primary-text': '#0d0c0b',
    '--color-btn-primary-border': 'transparent'
  }
} as const;

export function buildPortalBrandingStyle(
  branding: PortalBrandingFields | null
): { brandMode: 'light' | 'dark'; style: CSSProperties } {
  const brandMode = resolveBrandMode(branding);

  const style: CSSProperties = {};
  for (const [field, cssVar] of Object.entries(CSS_VAR_BY_FIELD)) {
    const value = branding?.[field as keyof typeof CSS_VAR_BY_FIELD];
    if (value) {
      (style as Record<string, string>)[cssVar] = value;
    }
  }
  Object.assign(
    style,
    deriveShadeVars({
      mode: brandMode,
      background: branding?.background ?? null,
      card: branding?.card ?? null,
      accent: branding?.accent ?? null
    }),
    // Portal fields focus in its accent; set here so it resolves to the brand's.
    {
      '--field-focus':
        'color-mix(in srgb, var(--color-accent) 60%, transparent)'
    }
  );

  Object.assign(style, PORTAL_PRIMARY_BUTTON[brandMode]);

  return { brandMode, style };
}

export function PortalBrandingProvider({ children }: { children: ReactNode }) {
  const teamId = useResolvedTeamId();
  const { portalSlug, portalProjectSlug } = useParams({ strict: false }) as {
    portalSlug?: string;
    portalProjectSlug?: string;
  };
  const { getToken } = useAuth();
  const isPortalContext = useIsPortalContext();

  const brandingQueryEnabled = isPortalContext && !!teamId && !!portalSlug;

  const brandingQuery = useQuery({
    queryKey: queryKeys.portalBranding(teamId!, portalSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getPortalBranding(token, teamId!, portalSlug!, signal);
    },
    enabled: brandingQueryEnabled
  });

  const branding = isPortalContext ? (brandingQuery.data ?? null) : null;
  const { brandMode, style } = buildPortalBrandingStyle(branding);
  // Light until branding loads: black before a light brand looked broken.
  const portalMode = isPortalContext && branding ? brandMode : null;
  // The whole document, so content portalled to <body> matches.
  useForcedTheme(portalMode);

  const { error } = brandingQuery;
  const isNotFound =
    isPortalContext && error instanceof ApiError && error.status === 404;
  const contextValue: PortalBrandingContextValue = {
    branding,
    isNotFound,
    isPending: brandingQueryEnabled && brandingQuery.isPending,
    unavailableMessage:
      isPortalContext && error && !isNotFound
        ? error instanceof ApiError
          ? error.message
          : "This portal couldn't be loaded. Please try again."
        : null
  };

  const projects = brandingQuery.data?.projects;
  const scope = useMemo((): PortalScope | null => {
    if (!isPortalContext || !portalSlug) {
      return null;
    }
    const all = projects ?? [];
    const project = portalProjectSlug
      ? (all.find((p) => p.slug === portalProjectSlug) ?? null)
      : null;
    return {
      portalSlug: portalProjectSlug
        ? `${portalSlug}/${portalProjectSlug}`
        : portalSlug,
      // Portal pages reach the project through its portal slug, so it stands in.
      projectSlug: project?.slug,
      projects: all,
      project
    };
  }, [isPortalContext, portalSlug, portalProjectSlug, projects]);

  return (
    <PortalBrandingContext.Provider value={contextValue}>
      <PortalScopeContext.Provider value={scope}>
        <div
          className={`min-h-screen bg-bg-base ${portalMode ?? ''}`}
          style={style}
        >
          {children}
        </div>
      </PortalScopeContext.Provider>
    </PortalBrandingContext.Provider>
  );
}
