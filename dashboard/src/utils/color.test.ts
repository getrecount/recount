import { describe, test, expect } from 'vitest';

import { hexToRgb, mix, relativeLuminance, isLightColor } from './color';

describe('hexToRgb', () => {
  test('parses a valid hex color', () => {
    expect(hexToRgb('#ff0000')).toEqual([255, 0, 0]);
  });

  test('is case-insensitive', () => {
    expect(hexToRgb('#FF0000')).toEqual([255, 0, 0]);
  });

  test('returns null for an invalid hex color', () => {
    expect(hexToRgb('not-a-color')).toBeNull();
    expect(hexToRgb('#fff')).toBeNull();
  });
});

describe('mix', () => {
  test('blends toward black', () => {
    expect(mix('#ffffff', 'black', 0.5)).toBe('#808080');
  });

  test('blends toward white', () => {
    expect(mix('#000000', 'white', 0.5)).toBe('#808080');
  });

  test('amount 0 returns the original color', () => {
    expect(mix('#336699', 'black', 0)).toBe('#336699');
  });

  test('returns the input unchanged for an invalid hex color', () => {
    expect(mix('not-a-color', 'black', 0.5)).toBe('not-a-color');
  });
});

describe('relativeLuminance / isLightColor', () => {
  test('white is at the top of the scale and counts as light', () => {
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(isLightColor('#ffffff')).toBe(true);
  });

  test('black is at the bottom of the scale and counts as dark', () => {
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(isLightColor('#000000')).toBe(false);
  });
});
