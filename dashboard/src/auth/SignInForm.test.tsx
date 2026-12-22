import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/api/auth', () => ({
  requestSignInCode: vi.fn(),
  verifySignInCode: vi.fn()
}));

vi.mock('@/api/users', () => ({ getSelf: vi.fn() }));

import { requestSignInCode, verifySignInCode } from '@/api/auth';
import { getSelf } from '@/api/users';
import { ApiError } from '@/api/client';
import SignInForm from './SignInForm';

const user = {
  id: 'user-1',
  firstName: 'Jordan',
  lastName: 'Lee',
  email: 'jordan@example.com',
  dateCreated: '2026-11-01T00:00:00.000Z'
};

const onSignedIn = vi.fn();

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function askForCode() {
  render(<SignInForm onSignedIn={onSignedIn} />);
  type('Email address', ' jordan@example.com ');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByLabelText('Sign-in code');
}

describe('SignInForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requestSignInCode).mockResolvedValue({ attemptId: 'attempt-1' });
    vi.mocked(verifySignInCode).mockResolvedValue({
      status: 'signed_in',
      user
    });
    vi.mocked(getSelf).mockResolvedValue({ ...user, ownedTeams: [] });
  });

  it('asks for a code for the address typed, then for the code', async () => {
    await askForCode();
    expect(requestSignInCode).toHaveBeenCalledWith(
      'jordan@example.com',
      undefined
    );
    expect(screen.getByText('jordan@example.com')).toBeInTheDocument();
  });

  it("doesn't send an address that isn't one, and says why", () => {
    render(<SignInForm onSignedIn={onSignedIn} />);
    type('Email address', 'jordan@example');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      screen.getByText('Enter a valid email address.')
    ).toBeInTheDocument();
    expect(requestSignInCode).not.toHaveBeenCalled();
  });

  it("won't continue without an address", () => {
    render(<SignInForm onSignedIn={onSignedIn} />);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('signs in as soon as the last digit is typed', async () => {
    await askForCode();
    type('Sign-in code', '482913');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(verifySignInCode).toHaveBeenCalledWith({
      attemptId: 'attempt-1',
      code: '482913'
    });
  });

  it('takes only digits, and only six of them', async () => {
    await askForCode();
    type('Sign-in code', '48 29-13 77');
    expect(screen.getByLabelText('Sign-in code')).toHaveValue('482913');
  });

  it('says so when the code is wrong, and lets them try again', async () => {
    vi.mocked(verifySignInCode).mockRejectedValueOnce(
      new ApiError(400, "That code isn't right. Check it and try again.")
    );
    await askForCode();
    type('Sign-in code', '000000');
    expect(
      await screen.findByText(/That code isn't right/)
    ).toBeInTheDocument();
    expect(onSignedIn).not.toHaveBeenCalled();

    type('Sign-in code', '482913');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
  });

  it('says so when no more codes can be sent', async () => {
    vi.mocked(requestSignInCode).mockRejectedValueOnce(
      new ApiError(429, 'Too many codes requested for this email.')
    );
    render(<SignInForm onSignedIn={onSignedIn} />);
    type('Email address', 'jordan@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText('Too many codes requested for this email.')
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Sign-in code')).not.toBeInTheDocument();
  });

  it("doesn't show a server error's own words", async () => {
    vi.mocked(requestSignInCode).mockRejectedValueOnce(
      new ApiError(500, 'Sign-in code email not sent: provider down')
    );
    render(<SignInForm onSignedIn={onSignedIn} />);
    type('Email address', 'jordan@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText('Something went wrong. Please try again.')
    ).toBeInTheDocument();
  });

  it('sends a new code, to be used with its own attempt', async () => {
    await askForCode();
    vi.mocked(requestSignInCode).mockResolvedValue({ attemptId: 'attempt-2' });
    fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByText('We sent a new code.')).toBeInTheDocument();
    expect(requestSignInCode).toHaveBeenLastCalledWith(
      'jordan@example.com',
      undefined
    );

    type('Sign-in code', '482913');
    await waitFor(() =>
      expect(verifySignInCode).toHaveBeenCalledWith({
        attemptId: 'attempt-2',
        code: '482913'
      })
    );
  });

  it("on a portal, says only 'Sign in' and asks in the portal's name", async () => {
    render(
      <SignInForm
        onSignedIn={onSignedIn}
        portalSlug="harbour"
        title="Sign in"
        buttonVariant="accent"
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Sign in' })
    ).toBeInTheDocument();
    type('Email address', 'jordan@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByLabelText('Sign-in code');
    expect(requestSignInCode).toHaveBeenCalledWith(
      'jordan@example.com',
      'harbour'
    );
  });

  it('can send a new code from the name step, keeping the name typed', async () => {
    vi.mocked(verifySignInCode)
      .mockResolvedValueOnce({ status: 'profile_required' })
      .mockRejectedValueOnce(
        new ApiError(400, 'That code has expired. Request a new one.')
      )
      .mockResolvedValueOnce({ status: 'profile_required' });
    await askForCode();
    type('Sign-in code', '482913');
    await screen.findByLabelText('First name');
    type('First name', 'Jordan');
    type('Last name', 'Lee');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText(/That code has expired/)
    ).toBeInTheDocument();

    vi.mocked(requestSignInCode).mockResolvedValue({ attemptId: 'attempt-2' });
    fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
    await screen.findByLabelText('Sign-in code');
    type('Sign-in code', '111222');

    expect(await screen.findByLabelText('First name')).toHaveValue('Jordan');
    expect(screen.getByLabelText('Last name')).toHaveValue('Lee');
  });

  it("says so when the browser doesn't keep the session, rather than going on", async () => {
    vi.mocked(getSelf).mockRejectedValue(new ApiError(401, 'Unauthorized'));
    await askForCode();
    type('Sign-in code', '482913');
    expect(
      await screen.findByText(/Your browser didn't keep you signed in/)
    ).toBeInTheDocument();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('goes on when asking whether the session was kept fails some other way', async () => {
    // The code's used up by now: this isn't a failed sign-in.
    vi.mocked(getSelf).mockRejectedValue(new TypeError('Failed to fetch'));
    await askForCode();
    type('Sign-in code', '482913');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument();
  });

  it('stays switched off once signed in, while the page goes', async () => {
    await askForCode();
    type('Sign-in code', '482913');
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Sign-in code')).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Send a new code' })
    ).toBeDisabled();
  });

  it('goes back to the address to use a different one', async () => {
    await askForCode();
    fireEvent.click(
      screen.getByRole('button', { name: 'Use a different email' })
    );
    expect(screen.getByLabelText('Email address')).toBeInTheDocument();
  });

  it('asks someone new for their name, then signs them in with the same code', async () => {
    vi.mocked(verifySignInCode).mockResolvedValueOnce({
      status: 'profile_required'
    });
    await askForCode();
    type('Sign-in code', '482913');

    await screen.findByLabelText('First name');
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Create account' })
    ).toBeDisabled();

    type('First name', ' Jordan ');
    type('Last name', 'Lee');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(verifySignInCode).toHaveBeenLastCalledWith({
      attemptId: 'attempt-1',
      code: '482913',
      firstName: 'Jordan',
      lastName: 'Lee'
    });
  });
});
