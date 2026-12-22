import { Resend } from 'resend';

import type { Mailer } from './types';

// Through Resend's API.
export function resendMailer(apiKey: string): Mailer {
  const resend = new Resend(apiKey);
  return {
    async send(message, options) {
      const { error } = await resend.emails.send(message, options);
      return { error: error && { name: error.name, message: error.message } };
    }
  };
}
