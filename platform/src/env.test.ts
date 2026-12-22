import { describe, expect, test } from 'vitest';

import { choice, requiredSetting, setting } from './env';

describe('setting', () => {
  test('treats empty and blank values as unset', () => {
    expect(setting({ A: '' }, 'A')).toBeUndefined();
    expect(setting({ A: '  ' }, 'A')).toBeUndefined();
    expect(setting({}, 'A')).toBeUndefined();
    expect(setting({ A: ' x ' }, 'A')).toBe('x');
  });

  test('requiredSetting names a missing setting', () => {
    expect(() => requiredSetting({}, 'DATABASE_URL')).toThrow(
      'DATABASE_URL is not set'
    );
  });
});

describe('choice', () => {
  const choices = ['sqs', 'postgres'] as const;

  test('takes the value, or the fallback when unset', () => {
    expect(choice({ QUEUE: 'postgres' }, 'QUEUE', choices, 'sqs')).toBe(
      'postgres'
    );
    expect(choice({}, 'QUEUE', choices, 'sqs')).toBe('sqs');
  });

  test('refuses anything else, listing the choices', () => {
    expect(() => choice({ QUEUE: 'kafka' }, 'QUEUE', choices, 'sqs')).toThrow(
      'QUEUE is "kafka"; it can be sqs, postgres'
    );
  });
});
