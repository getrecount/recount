import { choice, requiredSetting, setting, type Env } from '../env';
import { mailpitMailer } from './mailpit';
import { resendMailer } from './resend';
import { smtpMailer } from './smtp';
import type { Mailer } from './types';

export type { MailMessage, Mailer, SendOptions, SendResult } from './types';
export { parseAddress } from './mailpit';

// By MAILER:
//
//   resend    Resend's API, with RESEND_API_KEY.
//   smtp      Any SMTP server at SMTP_URL.
//   mailpit   Mailpit's HTTP API at MAILPIT_URL, for local development.
//
// Defaults to whichever is configured: MAILPIT_URL, then SMTP_URL, else Resend.
export const MAILERS = ['resend', 'smtp', 'mailpit'] as const;
export type MailerKind = (typeof MAILERS)[number];

export function mailerKind(env: Env = process.env): MailerKind {
  const inferred: MailerKind = setting(env, 'MAILPIT_URL')
    ? 'mailpit'
    : setting(env, 'SMTP_URL')
      ? 'smtp'
      : 'resend';
  return choice(env, 'MAILER', MAILERS, inferred);
}

export function createMailer(env: Env = process.env): Mailer {
  switch (mailerKind(env)) {
    case 'resend':
      return resendMailer(requiredSetting(env, 'RESEND_API_KEY'));
    case 'smtp':
      return smtpMailer(requiredSetting(env, 'SMTP_URL'));
    case 'mailpit':
      return mailpitMailer(requiredSetting(env, 'MAILPIT_URL'));
  }
}
