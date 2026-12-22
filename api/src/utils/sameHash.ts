import { timingSafeEqual } from 'node:crypto';

// Constant-time, so timing doesn't leak how much of a guess was right.
// Hashes of one kind share a length, so checking it first leaks nothing.
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
