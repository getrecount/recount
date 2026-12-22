import z from 'zod';

export const boolInt = z.coerce
  .number()
  .pipe(z.union([z.literal(0), z.literal(1)]))
  .transform((v) => v === 1);

export const entityName = z
  .string()
  .min(3)
  .max(25)
  .regex(
    /^[a-zA-Z0-9 ]+$/,
    'Name can only contain letters, numbers and spaces'
  );

// Min 1: short names like "Tax" are real, and a refused name loses the trace.
export const traceName = z.string().min(1).max(500);

export const keyName = z.string().min(3).max(100);

const supportedTimezones = new Set(Intl.supportedValuesOf('timeZone'));
export const timezone = z
  .string()
  .refine((tz) => supportedTimezones.has(tz), 'Unrecognized IANA timezone');
