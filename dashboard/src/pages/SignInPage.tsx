import { useEffect } from 'react';

import { useAuth } from '@/auth';
import SignInForm from '@/auth/SignInForm';
import { signInRedirectTarget } from '@/auth/session';
import ThemeToggle from '../components/ThemeToggle';
import { Wordmark } from '@/components/Logo';
import { getOperator } from '@/plugins';

// A full load, so the app starts up signed in.
function goOn() {
  window.location.replace(signInRedirectTarget());
}

export default function SignInPage() {
  useEffect(() => {
    document.title = 'Sign in | Recount';
  }, []);

  const { isLoaded, isSignedIn } = useAuth();
  const operator = getOperator();
  useEffect(() => {
    if (isSignedIn) {
      goOn();
    }
  }, [isSignedIn]);

  return (
    <div className="surface-panel relative isolate flex min-h-screen flex-col items-center px-4">
      <ThemeToggle className="absolute right-4 top-4" />
      <main className="flex w-full flex-1 flex-col items-center justify-center gap-10 py-12">
        <Wordmark />
        {isLoaded && !isSignedIn && <SignInForm onSignedIn={goOn} />}
      </main>
      {operator && (
        <footer className="pb-8 text-xs text-text-muted">
          &copy; {new Date().getFullYear()} {operator.name}
        </footer>
      )}
    </div>
  );
}
