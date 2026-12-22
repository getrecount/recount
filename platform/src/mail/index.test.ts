import { afterEach, describe, expect, test, vi } from 'vitest';

import { createMailer, mailerKind, parseAddress } from '.';

const resendSend = vi.hoisted(() =>
  vi.fn(async () => ({ data: { id: 'email-1' }, error: null }) as unknown)
);
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: resendSend };
  }
}));

const sendMail = vi.hoisted(() => vi.fn(async () => ({ messageId: 'm-1' })));
const createTransport = vi.hoisted(() => vi.fn(() => ({ sendMail })));
vi.mock('nodemailer', () => ({ createTransport }));

const message = {
  from: '"Acme, Inc. via Recount" <noreply@recount.example.org>',
  to: 'sam@example.com',
  subject: 'Hello',
  html: '<p>Hi</p>'
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('mailerKind', () => {
  test('is MAILER when set', () => {
    expect(mailerKind({ MAILER: 'smtp', MAILPIT_URL: 'http://x' })).toBe(
      'smtp'
    );
  });

  test("is otherwise the one whose setting is there, or Resend's", () => {
    expect(mailerKind({ MAILPIT_URL: 'http://localhost:8025' })).toBe(
      'mailpit'
    );
    expect(mailerKind({ SMTP_URL: 'smtp://mail:25' })).toBe('smtp');
    expect(mailerKind({ RESEND_API_KEY: 're_1' })).toBe('resend');
    expect(mailerKind({})).toBe('resend');
  });

  test('refuses an unknown mailer', () => {
    expect(() => mailerKind({ MAILER: 'ses' })).toThrow(
      'MAILER is "ses"; it can be resend, smtp, mailpit'
    );
  });
});

describe('createMailer', () => {
  test("names the chosen mailer's missing setting", () => {
    expect(() => createMailer({})).toThrow('RESEND_API_KEY is not set');
    expect(() => createMailer({ MAILER: 'smtp' })).toThrow(
      'SMTP_URL is not set'
    );
  });
});

describe('Resend', () => {
  const mailer = createMailer({ RESEND_API_KEY: 're_1' });

  test('sends with its options', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(await mailer.send(message, { idempotencyKey: 'k' })).toEqual({
      error: null
    });
    expect(resendSend).toHaveBeenCalledWith(message, { idempotencyKey: 'k' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('passes on a refusal', async () => {
    resendSend.mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', message: 'Bad address' }
    });

    expect(await mailer.send(message)).toEqual({
      error: { name: 'validation_error', message: 'Bad address' }
    });
  });
});

describe('SMTP', () => {
  test('sends through the server at SMTP_URL', async () => {
    const mailer = createMailer({ SMTP_URL: 'smtp://u:p@mail.example.com' });

    expect(await mailer.send(message, { idempotencyKey: 'k' })).toEqual({
      error: null
    });
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'smtp://u:p@mail.example.com' })
    );
    expect(sendMail).toHaveBeenCalledWith(message);
    expect(resendSend).not.toHaveBeenCalled();
  });

  test("gives up on a server that doesn't answer within seconds", () => {
    createMailer({ SMTP_URL: 'smtp://mail.example.com' });

    const options = (
      createTransport.mock.calls[0] as unknown as [Record<string, number>]
    )[0];
    for (const timeout of [
      'connectionTimeout',
      'greetingTimeout',
      'socketTimeout'
    ]) {
      expect(options[timeout]).toBeLessThanOrEqual(30_000);
    }
  });

  test("resolves with the server's refusal", async () => {
    sendMail.mockRejectedValueOnce(new Error('550 Mailbox unavailable'));
    const mailer = createMailer({ SMTP_URL: 'smtp://mail.example.com' });

    expect(await mailer.send(message)).toEqual({
      error: { name: 'smtp_error', message: '550 Mailbox unavailable' }
    });
  });
});

describe('Mailpit', () => {
  test('keeps the email in Mailpit', async () => {
    const fetchMock = vi.fn(async () => new Response('{"ID":"abc"}'));
    vi.stubGlobal('fetch', fetchMock);
    const mailer = createMailer({ MAILPIT_URL: 'http://localhost:8025/' });

    expect(await mailer.send(message)).toEqual({ error: null });
    expect(resendSend).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit
    ];
    expect(url).toBe('http://localhost:8025/api/v1/send');
    expect(init.method).toBe('POST');
    // Bounded, as a sign-in waits on it.
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual({
      From: {
        Email: 'noreply@recount.example.org',
        Name: 'Acme, Inc. via Recount'
      },
      To: [{ Email: 'sam@example.com' }],
      Subject: 'Hello',
      HTML: '<p>Hi</p>'
    });
  });

  test('resolves with an error when Mailpit refuses or is down', async () => {
    const mailer = createMailer({ MAILPIT_URL: 'http://localhost:8025' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 400 }))
    );
    const refused = await mailer.send(message);
    expect(refused.error?.message).toContain('400');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      })
    );
    const down = await mailer.send(message);
    expect(down.error?.name).toBe('mailpit_unreachable');
  });
});

describe('parseAddress', () => {
  test('takes a name and address apart', () => {
    expect(parseAddress('Recount <noreply@recount.example.org>')).toEqual({
      Email: 'noreply@recount.example.org',
      Name: 'Recount'
    });
    expect(parseAddress('"Say \\"hi\\" via Recount" <a@b.co>')).toEqual({
      Email: 'a@b.co',
      Name: 'Say "hi" via Recount'
    });
    expect(parseAddress('a@b.co')).toEqual({ Email: 'a@b.co' });
  });
});
