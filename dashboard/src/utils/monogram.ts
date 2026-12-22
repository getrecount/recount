// Not charAt(0): it splits characters outside the BMP, which then render as
// a box and throw in encodeURIComponent.
export function monogramLetter(name: string): string {
  return (Array.from(name.trim())[0] ?? '').toUpperCase();
}
