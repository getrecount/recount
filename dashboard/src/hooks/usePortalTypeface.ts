import { useEffect } from 'react';

const STYLESHEET =
  'https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700&display=swap';

// Loaded on demand rather than in index.html, so the dashboard never waits
// on it.
export function usePortalTypeface(enabled = true) {
  useEffect(() => {
    if (!enabled || document.querySelector(`link[href="${STYLESHEET}"]`)) {
      return;
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = STYLESHEET;
    document.head.appendChild(link);
  }, [enabled]);
}
