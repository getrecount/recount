import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Served by the dashboard itself, so visitors' browsers never contact a font
// host. Each is only fetched on pages that use it.
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource-variable/hanken-grotesk';
import './index.css';
import SessionWatcher from './auth/SessionWatcher';
import { onForeignHost, resolvePortalHost } from './config';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1
    }
  }
});

function NotAPortal() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg-base px-6 text-center text-sm text-text-muted">
      Nothing's here yet.
    </div>
  );
}

async function start() {
  const root = createRoot(document.getElementById('root')!);

  const host = onForeignHost() ? await resolvePortalHost() : null;
  if (onForeignHost() && !host) {
    root.render(<NotAPortal />);
    return;
  }
  // Imported after resolving the host, which decides the router.
  const { default: App } = await import('./App.tsx');

  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <SessionWatcher />
        <App />
      </QueryClientProvider>
    </StrictMode>
  );
}

start();
