import * as z from 'zod/mini';

// Mirrors the API's check (254 characters is RFC 5321's max), so the form can
// explain the error instead of showing "Bad request".
const emailSchema = z.email().check(z.maxLength(254));

export const INVALID_EMAIL = 'Enter a valid email address.';

export function isEmail(value: string): boolean {
  return emailSchema.safeParse(value).success;
}
