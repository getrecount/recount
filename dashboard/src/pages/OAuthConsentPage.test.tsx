import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' })
}));
vi.mock('@/auth', () => ({
  useUser: () => ({ user: { email: 'jordan@example.com' } })
}));
vi.mock('@/api/oauth', () => ({
  getConsentRequest: vi.fn(),
  answerConsentRequest: vi.fn()
}));

import { ApiError } from '@/api/client';
import { answerConsentRequest, getConsentRequest } from '@/api/oauth';
import OAuthConsentPage from './OAuthConsentPage';

const assign = vi.fn();

function renderAt(search: string) {
  vi.stubGlobal('location', { ...window.location, search, assign });
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <OAuthConsentPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  assign.mockClear();
  vi.mocked(getConsentRequest).mockReset().mockResolvedValue({
    clientName: 'Claude',
    redirectHost: 'claude.ai'
  });
  vi.mocked(answerConsentRequest).mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('OAuthConsentPage', () => {
  it("says who's asking, as whom, and where they'll go back to", async () => {
    renderAt('?request=req-1');
    expect(
      await screen.findByRole('heading', { name: 'Connect Claude to Recount?' })
    ).toBeInTheDocument();
    expect(screen.getByText('jordan@example.com')).toBeInTheDocument();
    expect(screen.getByText('claude.ai')).toBeInTheDocument();
    expect(getConsentRequest).toHaveBeenCalledWith('req-1', expect.anything());
  });

  it("an app that didn't name itself is just an app", async () => {
    vi.mocked(getConsentRequest).mockResolvedValue({
      clientName: null,
      redirectHost: 'localhost:33418'
    });
    renderAt('?request=req-1');
    expect(
      await screen.findByRole('heading', { name: 'Connect an app to Recount?' })
    ).toBeInTheDocument();
  });

  it('allowing takes them back to the app with the code', async () => {
    vi.mocked(answerConsentRequest).mockResolvedValue({
      redirectTo: 'https://claude.ai/cb?code=abc'
    });
    renderAt('?request=req-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?code=abc')
    );
    expect(answerConsentRequest).toHaveBeenCalledWith('req-1', 'approve');
  });

  it('not allowing tells the app so', async () => {
    vi.mocked(answerConsentRequest).mockResolvedValue({
      redirectTo: 'https://claude.ai/cb?error=access_denied'
    });
    renderAt('?request=req-1');
    fireEvent.click(await screen.findByRole('button', { name: "Don't allow" }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        'https://claude.ai/cb?error=access_denied'
      )
    );
    expect(answerConsentRequest).toHaveBeenCalledWith('req-1', 'deny');
  });

  it('a failed answer says why and lets them try again', async () => {
    vi.mocked(answerConsentRequest).mockRejectedValue(
      new ApiError(400, 'This request to connect has expired.')
    );
    renderAt('?request=req-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    expect(
      await screen.findByText('This request to connect has expired.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('shows nothing to click when framed by another page', async () => {
    vi.stubGlobal('top', {});
    renderAt('?request=req-1');
    expect(
      screen.getByRole('heading', { name: 'Open this page in its own window' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('a request that has gone says it expired', async () => {
    vi.mocked(getConsentRequest).mockRejectedValue(new ApiError(404));
    renderAt('?request=req-1');
    expect(
      await screen.findByRole('heading', { name: 'This link has expired' })
    ).toBeInTheDocument();
  });

  it('no request at all says it expired, without asking', () => {
    renderAt('');
    expect(
      screen.getByRole('heading', { name: 'This link has expired' })
    ).toBeInTheDocument();
    expect(getConsentRequest).not.toHaveBeenCalled();
  });
});
