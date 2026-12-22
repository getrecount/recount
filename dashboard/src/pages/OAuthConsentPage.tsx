import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clock, ShieldCheck } from 'lucide-react';

import { useUser } from '@/auth';
import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import { Wordmark } from '@/components/Logo';
import { ApiError } from '@/api/client';
import { answerConsentRequest, getConsentRequest } from '@/api/oauth';
import { queryKeys } from '@/api/queryKeys';

// OAuth consent for MCP clients.

// Clickjacking guard, in case the frame-ancestors header is ever missing.
function framed(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    // A cross-origin parent can't even be looked at.
    return true;
  }
}

function requestIdFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get('request');
}

export default function OAuthConsentPage() {
  const { user } = useUser();
  const [requestId] = useState(requestIdFromUrl);

  useEffect(() => {
    document.title = 'Connect an app | Recount';
  }, []);

  const requestQuery = useQuery({
    queryKey: queryKeys.oauthConsentRequest(requestId),
    queryFn: ({ signal }) => getConsentRequest(requestId!, signal),
    enabled: !!requestId,
    retry: false,
    staleTime: Infinity
  });

  const [answering, setAnswering] = useState<'approve' | 'deny' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function answer(choice: 'approve' | 'deny') {
    setAnswering(choice);
    setError(null);
    try {
      const { redirectTo } = await answerConsentRequest(requestId!, choice);
      // Buttons stay disabled until the page goes.
      window.location.assign(redirectTo);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Something went wrong. Please try again.'
      );
      setAnswering(null);
    }
  }

  const request = requestQuery.data;
  const expired =
    !requestId ||
    (requestQuery.error instanceof ApiError &&
      requestQuery.error.status === 404);
  const appName = request?.clientName ?? null;

  return (
    <div className="surface-panel relative isolate flex min-h-screen flex-col items-center justify-center gap-10 px-4 py-12">
      <Wordmark />
      {framed() ? (
        <div className="auth-card w-full max-w-sm p-8">
          <h1 className="text-xl font-semibold tracking-tight text-text-primary">
            Open this page in its own window
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
            For your safety, apps can only be connected from Recount's own page,
            not one shown inside another site.
          </p>
        </div>
      ) : expired || requestQuery.isError ? (
        <div className="auth-card w-full max-w-sm p-8">
          <div className="auth-step">
            <div className="mb-5 flex size-11 items-center justify-center rounded-surface bg-text-muted/10 text-text-secondary ring-1 ring-inset ring-border">
              <Clock className="size-5" strokeWidth={1.75} aria-hidden />
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">
              {expired ? 'This link has expired' : "Couldn't load this request"}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
              {expired
                ? 'Requests to connect only last a little while. Start connecting again from the app.'
                : 'Something went wrong. Refresh the page to try again.'}
            </p>
          </div>
        </div>
      ) : !request ? (
        <div className="auth-card h-80 w-full max-w-sm" aria-busy="true" />
      ) : (
        <div className="auth-card w-full max-w-sm p-8">
          <div className="auth-step">
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">
              Connect {appName ?? 'an app'} to Recount?
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
              {appName ?? 'It'} is asking to read your Recount data
              {user?.email && (
                <>
                  {' '}
                  as{' '}
                  <span className="font-medium text-text-primary">
                    {user.email}
                  </span>
                </>
              )}
              .
            </p>

            <ul className="mt-6 space-y-3 rounded-surface bg-bg-elevated p-4 text-sm text-text-secondary">
              <li className="flex gap-2.5">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-accent"
                  aria-hidden
                />
                <span>
                  Read-only: it can search traces, open one, and read daily
                  summaries in the teams and projects you can see.
                </span>
              </li>
              <li className="flex gap-2.5">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-accent"
                  aria-hidden
                />
                <span>
                  You can disconnect it at any time from your account settings.
                </span>
              </li>
            </ul>

            <p className="mt-4 text-xs leading-relaxed text-text-muted">
              You'll be sent back to{' '}
              <span className="font-medium text-text-secondary">
                {request.redirectHost}
              </span>
              . Only connect apps you trust.
            </p>

            {error && (
              <div className="mt-4">
                <ErrorMessage message={error} />
              </div>
            )}

            <div className="mt-6 flex flex-col gap-2">
              <Button
                loading={answering === 'approve'}
                disabled={!!answering}
                onClick={() => void answer('approve')}
              >
                Allow
              </Button>
              <Button
                variant="secondary"
                loading={answering === 'deny'}
                disabled={!!answering}
                onClick={() => void answer('deny')}
              >
                Don't allow
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
