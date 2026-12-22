import type { Mailer, SendResult } from './types';

// A sign-in waits on its email.
const TIMEOUT_MS = 10_000;

// For local development: Mailpit keeps every email to read at baseUrl.
export function mailpitMailer(baseUrl: string): Mailer {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    async send(message): Promise<SendResult> {
      try {
        const res = await fetch(`${base}/api/v1/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
          body: JSON.stringify({
            From: parseAddress(message.from),
            To: [{ Email: message.to }],
            Subject: message.subject,
            HTML: message.html
          })
        });
        if (!res.ok) {
          return {
            error: {
              name: 'mailpit_error',
              message: `Mailpit answered ${res.status}: ${await res.text()}`
            }
          };
        }
        return { error: null };
      } catch (err) {
        return {
          error: {
            name: 'mailpit_unreachable',
            message: `No answer from Mailpit at ${base} (is docker-compose up?): ${String(err)}`
          }
        };
      }
    }
  };
}

// Mailpit wants the name and address separately, the name unquoted.
export function parseAddress(from: string): { Email: string; Name?: string } {
  const match = /^(.*)<([^<>]+)>\s*$/.exec(from);
  if (!match) {
    return { Email: from.trim() };
  }
  let name = match[1].trim();
  if (name.startsWith('"') && name.endsWith('"') && name.length >= 2) {
    name = name.slice(1, -1).replace(/\\(.)/g, '$1');
  }
  return name ? { Email: match[2].trim(), Name: name } : { Email: match[2] };
}
