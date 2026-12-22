import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/contexts/TeamContext', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/contexts/TeamContext')>();
  return { ...actual, useIsPortalContext: vi.fn() };
});

vi.mock('@/api/projects', () => ({
  getPortalBranding: vi.fn()
}));

const mockUseForcedTheme = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/ThemeContext', () => ({
  useForcedTheme: mockUseForcedTheme
}));

import { useParams } from '@tanstack/react-router';
import { useIsPortalContext } from '@/contexts/TeamContext';
import { getPortalBranding } from '@/api/projects';
import { mix } from '@/utils/color';
import type { PortalBranding } from '@/types/projectMember';
import { ApiError } from '@/api/client';
import {
  buildPortalBrandingStyle,
  PortalBrandingProvider,
  SHADE_STEPS,
  usePortalAccessStatus,
  usePortalBranding,
  useRouteSlugs
} from './PortalBrandingContext';

const emptyBranding: Omit<PortalBranding, 'title' | 'description'> = {
  logo: null,
  background: null,
  card: null,
  accent: null
};

function ShowScope() {
  const { projectSlug, portalSlug } = useRouteSlugs();
  const { isNotFound, unavailableMessage } = usePortalAccessStatus();
  return (
    <span>
      {`${portalSlug}/${projectSlug ?? 'none'}`}
      {isNotFound && ' not-found'}
      {unavailableMessage && ` ${unavailableMessage}`}
    </span>
  );
}

function ShowBranding() {
  const branding = usePortalBranding();
  return <span>title:{branding?.title ?? 'none'}</span>;
}

describe('PortalBrandingProvider', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    vi.mocked(useParams).mockReturnValue({
      teamId: 'acme',
      projectSlug: 'alpha',
      portalSlug: 'status'
    });
    vi.mocked(useIsPortalContext).mockReturnValue(false);
  });

  const wrap = (ui: React.ReactElement) =>
    render(ui, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      )
    });

  const payments = {
    slug: 'payments',
    label: 'Payments platform',
    description: null
  };

  it("gives a portal project's pages the project, from the portal's branding", async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(useParams).mockReturnValue({
      teamId: 'acme',
      portalSlug: 'status',
      portalProjectSlug: 'payments'
    });
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [payments],
      title: null,
      description: null,
      ...emptyBranding
    });

    const { getByText } = wrap(
      <PortalBrandingProvider>
        <ShowScope />
      </PortalBrandingProvider>
    );

    await waitFor(() =>
      expect(getByText('status/payments/payments')).toBeInTheDocument()
    );
    expect(getPortalBranding).toHaveBeenCalledWith(
      'token',
      expect.any(String),
      'status',
      expect.anything()
    );
  });

  it('gives its own pages no project', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(useParams).mockReturnValue({
      teamId: 'acme',
      portalSlug: 'status'
    });
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [payments],
      title: null,
      description: null,
      ...emptyBranding
    });

    const { getByText } = wrap(
      <PortalBrandingProvider>
        <ShowScope />
      </PortalBrandingProvider>
    );

    await waitFor(() => expect(getByText('status/none')).toBeInTheDocument());
  });

  it('says why when the portal is there but unavailable', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockRejectedValue(
      new ApiError(403, "This portal isn't available right now")
    );

    const { getByText } = wrap(
      <PortalBrandingProvider>
        <ShowScope />
      </PortalBrandingProvider>
    );

    await waitFor(() =>
      expect(
        getByText("status/none This portal isn't available right now")
      ).toBeInTheDocument()
    );
  });

  it('calls a portal the viewer has no access to not found, not unavailable', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockRejectedValue(new ApiError(404));

    const { getByText } = wrap(
      <PortalBrandingProvider>
        <ShowScope />
      </PortalBrandingProvider>
    );

    await waitFor(() =>
      expect(getByText('status/none not-found')).toBeInTheDocument()
    );
  });

  it('does not fetch branding outside portal context', () => {
    vi.mocked(useIsPortalContext).mockReturnValue(false);

    wrap(
      <PortalBrandingProvider>
        <div>content</div>
      </PortalBrandingProvider>
    );

    expect(getPortalBranding).not.toHaveBeenCalled();
  });

  it('exposes fetched branding to consumers, without overriding any colours when unset', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      ...emptyBranding
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    const style = (container.firstChild as HTMLElement).style;
    expect(
      Array.from(style).filter(
        (prop) =>
          prop.startsWith('--color-') && !prop.startsWith('--color-btn-primary')
      )
    ).toEqual([]);
    expect(style.getPropertyValue('--color-btn-primary-bg')).toBe('#18181b');
    expect(style.getPropertyValue('--field-focus')).toContain(
      'var(--color-accent)'
    );
    expect(container.firstChild).toHaveClass('light');
  });

  it('applies the configured colors, in the light palette for a light background', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      background: '#fefefe',
      accent: '#123456'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    const style = (container.firstChild as HTMLElement).style;
    expect(style.getPropertyValue('--color-bg-base')).toBe('#fefefe');
    expect(style.getPropertyValue('--color-accent')).toBe('#123456');
    expect(style.getPropertyValue('--field-focus')).toBe(
      'color-mix(in srgb, var(--color-accent) 60%, transparent)'
    );
    expect(container.firstChild).toHaveClass('light');
    expect(mockUseForcedTheme).toHaveBeenLastCalledWith('light');
  });

  it('renders the whole portal in the dark palette when the background is dark', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      background: '#101418',
      accent: '#ff6600'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    expect(container.firstChild).toHaveClass('dark');
    // the visitor's own theme preference doesn't get a say
    expect(mockUseForcedTheme).toHaveBeenLastCalledWith('dark');
  });

  it('goes by the card color when no background is set', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      card: '#1a1a1a'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    expect(container.firstChild).toHaveClass('dark');
  });

  it("leaves the visitor's theme alone until the portal's branding is in", () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockReturnValue(new Promise(() => {}));

    const { container } = wrap(
      <PortalBrandingProvider>
        <div>content</div>
      </PortalBrandingProvider>
    );

    expect(mockUseForcedTheme).toHaveBeenLastCalledWith(null);
    expect(container.firstChild).not.toHaveClass('light');
    expect(container.firstChild).not.toHaveClass('dark');
  });

  it('does not force a theme outside portal context', () => {
    vi.mocked(useIsPortalContext).mockReturnValue(false);

    wrap(
      <PortalBrandingProvider>
        <div>content</div>
      </PortalBrandingProvider>
    );

    expect(mockUseForcedTheme).toHaveBeenLastCalledWith(null);
  });

  it('derives elevated, border and input shades from the configured background and card colors', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      background: '#ffffff',
      card: '#ffffff'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    const style = (container.firstChild as HTMLElement).style;
    // stock light colors derive (near enough) the .light theme's own shades
    expect(style.getPropertyValue('--color-bg-elevated')).toBe('#f4f4f4');
    expect(style.getPropertyValue('--color-bg-overlay')).toBe('#ebebeb');
    expect(style.getPropertyValue('--color-border')).toBe('#eaeaea');
    expect(style.getPropertyValue('--color-border-strong')).toBe('#d7d7d7');
    // a field on a white card stays white, as in the stock light theme
    expect(style.getPropertyValue('--color-bg-input')).toBe('#ffffff');
  });

  it('derives elevated/overlay from the card color, not the page background, when they differ', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      // elevated shades must derive from the white card, not the pink page
      background: '#f6d9d9',
      card: '#ffffff'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    const style = (container.firstChild as HTMLElement).style;
    expect(style.getPropertyValue('--color-bg-elevated')).toBe(
      mix('#ffffff', 'black', SHADE_STEPS.light.elevated)
    );
    expect(style.getPropertyValue('--color-bg-overlay')).toBe(
      mix('#ffffff', 'black', SHADE_STEPS.light.overlay)
    );
  });

  it('sets a dark portal’s input fields into its card, not to the stock colour', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      background: '#0f1b2d',
      card: '#16253a'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    const style = (container.firstChild as HTMLElement).style;
    // a darker navy than the card - not the stock near-black
    expect(style.getPropertyValue('--color-bg-input')).toBe(
      mix('#16253a', 'black', SHADE_STEPS.dark.input)
    );
  });

  it('falls back to deriving elevated/overlay from background when card is not set', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      background: '#f6d9d9'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    const style = (container.firstChild as HTMLElement).style;
    expect(style.getPropertyValue('--color-bg-elevated')).toBe(
      mix('#f6d9d9', 'black', SHADE_STEPS.light.elevated)
    );
  });

  it('derives a legible accent-hover shade regardless of whether the accent itself is light or dark', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      accent: '#fefefe'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    const style = (container.firstChild as HTMLElement).style;
    // a near-white accent darkens on hover
    expect(style.getPropertyValue('--color-accent-hover')).toBe('#d8d8d8');
  });

  it('does not derive shades for colors that were never configured', async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getPortalBranding).mockResolvedValue({
      projects: [],
      title: 'Acme Status',
      description: null,
      accent: '#ff6600'
    });

    const { container, getByText } = wrap(
      <PortalBrandingProvider>
        <ShowBranding />
      </PortalBrandingProvider>
    );

    await waitFor(() => {
      expect(getByText('title:Acme Status')).toBeInTheDocument();
    });
    const style = (container.firstChild as HTMLElement).style;
    expect(style.getPropertyValue('--color-bg-input')).toBe('');
    expect(style.getPropertyValue('--color-bg-elevated')).toBe('');
  });
});

describe('buildPortalBrandingStyle - primary buttons', () => {
  const button = (branding: Parameters<typeof buildPortalBrandingStyle>[0]) => {
    const style = buildPortalBrandingStyle(branding).style as Record<
      string,
      string
    >;
    return {
      bg: style['--color-btn-primary-bg'],
      text: style['--color-btn-primary-text'],
      border: style['--color-btn-primary-border']
    };
  };

  it('are dark ink on a light brand, flat', () => {
    expect(button({ ...emptyBranding, background: '#ffffff' })).toEqual({
      bg: '#18181b',
      text: '#ffffff',
      border: 'transparent'
    });
  });

  it('are light ink on a dark brand, flat', () => {
    expect(button({ ...emptyBranding, background: '#101418' })).toEqual({
      bg: '#edebe7',
      text: '#0d0c0b',
      border: 'transparent'
    });
  });

  it("aren't the portal's accent either - that's for the accent variant", () => {
    expect(
      button({ ...emptyBranding, background: '#ffffff', accent: '#ff6600' }).bg
    ).toBe('#18181b');
  });
});
