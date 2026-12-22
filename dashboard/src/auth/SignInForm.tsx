import { useEffect, useRef, useState } from 'react';

import { ApiError, SESSION_COOKIE_TOKEN } from '@/api/client';
import { requestSignInCode, verifySignInCode } from '@/api/auth';
import { getSelf } from '@/api/users';
import Button from '@/components/Button';
import CodeInput, { CODE_LENGTH } from '@/components/CodeInput';
import type { ComponentProps } from 'react';
import ErrorMessage from '@/components/ErrorMessage';
import FormField from '@/components/FormField';
import { INVALID_EMAIL, isEmail } from '@/utils/email';

// Email, then code, then (for new addresses only) a name. There's no separate sign-up.

type Step =
  | { name: 'email' }
  | { name: 'code'; email: string; attemptId: string }
  | { name: 'profile'; email: string; attemptId: string; code: string };

// The code was right but the browser dropped the cookie: on a host
// outside the API's domain it's cross-site, which Safari before 26.2 refuses.
class SessionNotKept extends Error {}

// Only a 401 means it wasn't kept. Other errors carry on as signed in: the
// code's used up anyway.
async function sessionKept(): Promise<boolean> {
  try {
    await getSelf(SESSION_COOKIE_TOKEN);
    return true;
  } catch (err) {
    return !(err instanceof ApiError && err.status === 401);
  }
}

function messageFor(err: unknown): string {
  if (err instanceof SessionNotKept) {
    return "Your browser didn't keep you signed in. Update it to the latest version, or try another browser.";
  }
  return err instanceof ApiError && err.status !== 500
    ? err.message
    : 'Something went wrong. Please try again.';
}

const linkClassName =
  'text-sm text-text-secondary underline-offset-2 hover:text-text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-60';

export default function SignInForm({
  onSignedIn,
  portalSlug,
  title = 'Sign in or create an account',
  buttonVariant = 'primary'
}: {
  onSignedIn: () => void;
  // So the code's email is sent in the portal's name.
  portalSlug?: string;
  title?: string;
  buttonVariant?: ComponentProps<typeof Button>['variant'];
}) {
  const [step, setStep] = useState<Step>({ name: 'email' });
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Bumped per failed code, to shake the boxes.
  const [misses, setMisses] = useState(0);

  // Disabling the field while checking drops focus; this restores it.
  const codeInput = useRef<HTMLInputElement>(null);
  // Keeps the form disabled after sign-in until the page goes.
  const leaving = useRef(false);
  const onCodeStep = step.name === 'code';
  useEffect(() => {
    if (onCodeStep && !busy) {
      codeInput.current?.focus();
    }
  }, [onCodeStep, busy]);

  async function run(action: () => Promise<void>, onFailed?: () => void) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(messageFor(err));
      onFailed?.();
    } finally {
      if (!leaving.current) {
        setBusy(false);
      }
    }
  }

  const sendCode = (to: string, resent = false) =>
    run(async () => {
      const { attemptId } = await requestSignInCode(to, portalSlug);
      setCode('');
      setStep({ name: 'code', email: to, attemptId });
      if (resent) {
        setNotice('We sent a new code.');
      }
    });

  const verify = (
    attempt: { email: string; attemptId: string },
    typed: string,
    profile?: { firstName: string; lastName: string }
  ) =>
    run(
      async () => {
        const result = await verifySignInCode({
          attemptId: attempt.attemptId,
          code: typed,
          ...profile
        });
        if (result.status === 'profile_required') {
          setStep({
            name: 'profile',
            email: attempt.email,
            attemptId: attempt.attemptId,
            code: typed
          });
          return;
        }
        if (!(await sessionKept())) {
          throw new SessionNotKept();
        }
        leaving.current = true;
        onSignedIn();
      },
      () => {
        setCode('');
        setMisses((n) => n + 1);
      }
    );

  function startOver() {
    setStep({ name: 'email' });
    setCode('');
    setError(null);
    setNotice(null);
  }

  if (step.name === 'email') {
    return (
      <Card
        step="email"
        title={title}
        description="We'll email you a code to sign in with."
      >
        {/* Validated here, not by the browser, for a consistent inline message. */}
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const to = email.trim();
            if (!isEmail(to)) {
              setError(INVALID_EMAIL);
              return;
            }
            void sendCode(to);
          }}
        >
          <FormField
            id="sign-in-email"
            label="Email address"
            type="email"
            autoComplete="email"
            autoFocus
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          {error && <ErrorMessage message={error} />}
          <Button
            type="submit"
            variant={buttonVariant}
            loading={busy}
            disabled={!email.trim()}
          >
            Continue
          </Button>
        </form>
      </Card>
    );
  }

  if (step.name === 'code') {
    return (
      <Card
        step="code"
        title="Check your email"
        description={
          <>
            Enter the code we sent to{' '}
            <span className="font-medium text-text-primary">{step.email}</span>.
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void verify(step, code);
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="sign-in-code"
              className="text-sm font-medium text-text-secondary"
            >
              Sign-in code
            </label>
            <CodeInput
              id="sign-in-code"
              inputRef={codeInput}
              value={code}
              disabled={busy}
              misses={misses}
              onChange={(typed) => {
                setCode(typed);
                // Submit on the last digit.
                if (typed.length === CODE_LENGTH && typed !== code) {
                  void verify(step, typed);
                }
              }}
            />
          </div>
          {error && <ErrorMessage message={error} />}
          {notice && <p className="text-xs text-text-muted">{notice}</p>}
          <Button
            type="submit"
            variant={buttonVariant}
            loading={busy}
            disabled={code.length !== CODE_LENGTH}
          >
            Sign in
          </Button>
          <div className="flex items-center justify-between">
            <button
              type="button"
              className={linkClassName}
              disabled={busy}
              onClick={() => void sendCode(step.email, true)}
            >
              Send a new code
            </button>
            <button
              type="button"
              className={linkClassName}
              disabled={busy}
              onClick={startOver}
            >
              Use a different email
            </button>
          </div>
        </form>
      </Card>
    );
  }

  return (
    <Card
      step="profile"
      title="Create your account"
      description={
        <>
          You're new here. Tell us your name to finish setting up{' '}
          <span className="font-medium text-text-primary">{step.email}</span>.
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void verify(step, step.code, {
            firstName: firstName.trim(),
            lastName: lastName.trim()
          });
        }}
      >
        <FormField
          id="sign-in-first-name"
          label="First name"
          autoComplete="given-name"
          autoFocus
          required
          maxLength={50}
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
        />
        <FormField
          id="sign-in-last-name"
          label="Last name"
          autoComplete="family-name"
          required
          maxLength={50}
          value={lastName}
          onChange={(e) => setLastName(e.target.value)}
        />
        {error && <ErrorMessage message={error} />}
        <Button
          type="submit"
          variant={buttonVariant}
          loading={busy}
          disabled={!firstName.trim() || !lastName.trim()}
        >
          Create account
        </Button>
        {/* The code can expire while a name's typed; the name is kept. */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            className={linkClassName}
            disabled={busy}
            onClick={() => void sendCode(step.email, true)}
          >
            Send a new code
          </button>
          <button
            type="button"
            className={linkClassName}
            disabled={busy}
            onClick={startOver}
          >
            Use a different email
          </button>
        </div>
      </form>
    </Card>
  );
}

function Card({
  step,
  title,
  description,
  children
}: {
  step: Step['name'];
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="auth-card w-full max-w-sm p-8">
      <div key={step} className="auth-step">
        <h1 className="text-xl font-semibold tracking-tight text-text-primary">
          {title}
        </h1>
        <p className="mb-6 mt-1.5 text-sm leading-relaxed text-text-secondary">
          {description}
        </p>
        {children}
      </div>
    </div>
  );
}
