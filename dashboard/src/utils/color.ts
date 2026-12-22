const HEX_PATTERN = /^#([0-9a-f]{6})$/i;

export function hexToRgb(hex: string): [number, number, number] | null {
  const match = hex.match(HEX_PATTERN);
  if (!match) {
    return null;
  }
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

// Blends `hex` toward black or white by `amount` (0-1), to derive surface
// shades from one branding colour.
export function mix(
  hex: string,
  target: 'black' | 'white',
  amount: number
): string {
  const rgb = hexToRgb(hex);
  if (!rgb) {
    return hex;
  }
  const t = target === 'white' ? 255 : 0;
  const [r, g, b] = rgb.map((c) => c + (t - c) * amount);
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

// WCAG relative luminance, 0 to 1.
export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) {
    return 1;
  }
  const [r, g, b] = rgb.map((c) => c / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isLightColor(hex: string): boolean {
  return relativeLuminance(hex) > 0.5;
}
