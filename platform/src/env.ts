// Factories take the environment as a parameter (default process.env) so tests
// can pass their own.

export type Env = Record<string, string | undefined>;

// Empty counts as unset: `S3_ENDPOINT=` in an .env means the same as leaving it
// out.
export function setting(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

export function requiredSetting(env: Env, name: string): string {
  const value = setting(env, name);
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

export function choice<T extends string>(
  env: Env,
  name: string,
  choices: readonly T[],
  fallback: T
): T {
  const value = setting(env, name);
  if (value === undefined) {
    return fallback;
  }
  if (!(choices as readonly string[]).includes(value)) {
    throw new Error(
      `${name} is ${JSON.stringify(value)}; it can be ${choices.join(', ')}`
    );
  }
  return value as T;
}
