import { createTransport } from 'nodemailer';

import type { Mailer } from './types';

// A sign-in waits on its email, so fail within seconds, not nodemailer's
// default of minutes.
const CONNECTION_TIMEOUT_MS = 10_000;
const SOCKET_TIMEOUT_MS = 30_000;

// smtps://user:pass@host:465, or smtp://user:pass@host:587 (STARTTLS when
// offered).
export function smtpMailer(url: string): Mailer {
  const transport = createTransport({
    url,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    greetingTimeout: CONNECTION_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS
  });
  return {
    async send({ from, to, subject, html }) {
      try {
        await transport.sendMail({ from, to, subject, html });
        return { error: null };
      } catch (err) {
        return {
          error: {
            name: 'smtp_error',
            message: err instanceof Error ? err.message : String(err)
          }
        };
      }
    }
  };
}
