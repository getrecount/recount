export type MailMessage = {
  // "Name <address>", the name quoted if needed.
  from: string;
  to: string;
  subject: string;
  html: string;
};

export type SendOptions = {
  // Resend sends once per key. Other transports ignore it.
  idempotencyKey?: string;
};

// Refusals are returned, not thrown, as Resend's client does, so every
// transport behaves the same.
export type SendResult = { error: { name: string; message: string } | null };

export interface Mailer {
  send(message: MailMessage, options?: SendOptions): Promise<SendResult>;
}
