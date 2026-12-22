import { createMailer, type Mailer } from 'platform/mail';

// Resend, SMTP or Mailpit, per MAILER. Lazy, so tests and scripts that send no
// email need no mail settings.
let mailer: Mailer | undefined;

export function getMailer(): Mailer {
  mailer ??= createMailer();
  return mailer;
}

export function sendEmail(
  ...args: Parameters<Mailer['send']>
): ReturnType<Mailer['send']> {
  return getMailer().send(...args);
}
