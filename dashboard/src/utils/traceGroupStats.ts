// One decimal under 1%; never rounds to 0% or 100%.
export function formatRate(part: number, whole: number): string {
  if (whole === 0 || part === 0) {
    return '0%';
  }
  const pct = (part / whole) * 100;
  if (pct < 0.1) {
    return '<0.1%';
  }
  if (pct < 1) {
    return `${pct.toFixed(1)}%`;
  }
  return part < whole ? `${Math.min(Math.round(pct), 99)}%` : '100%';
}
