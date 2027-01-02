import { describe, test, expect, vi, beforeEach, onTestFinished } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { UNLIMITED_ENTITLEMENTS } from 'db';

const mockEnqueueIngestMessage = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('@/services/ingestQueue', () => ({
  enqueueIngestMessage: mockEnqueueIngestMessage
}));

const {
  ingestSchema,
  parseIngestBody,
  default: ingestController
} = await import('./ingest');

// --- schema tests ---

const minSpan = {
  name: 'My span',
  order: 0,
  type: 'json' as const,
  input: { x: 1 }
};

describe('ingestSchema', () => {
  // 1.0+ SDKs send visibility, earlier ones public; both are stored as public.
  describe('span visibility', () => {
    const parseSpan = (span: Record<string, unknown>) =>
      parseIngestBody({ name: 'My trace', spans: [{ ...minSpan, ...span }] })
        .spans[0];

    test.each([
      ['portal', true],
      ['internal', false]
    ] as const)('stores visibility: %s as public: %s', (visibility, stored) => {
      const span = parseSpan({ visibility });
      expect(span).toMatchObject({ public: stored });
      expect(span).not.toHaveProperty('visibility');
    });

    test.each([true, false])('still takes public: %s', (value) => {
      expect(parseSpan({ public: value })).toMatchObject({ public: value });
    });

    test('defaults to not public', () => {
      expect(parseSpan({})).toMatchObject({ public: false });
    });

    test('takes visibility over public', () => {
      expect(parseSpan({ visibility: 'internal', public: true })).toMatchObject(
        { public: false }
      );
      expect(parseSpan({ visibility: 'portal', public: false })).toMatchObject({
        public: true
      });
    });

    test('rejects a visibility it does not know', () => {
      const result = ingestSchema.safeParse({
        name: 'My trace',
        spans: [{ ...minSpan, visibility: 'Portal' }]
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['spans', 0, 'visibility']);
    });

    test("ignores a group's, which comes from its children", () => {
      const { spans } = parseIngestBody({
        name: 'My trace',
        spans: [
          { type: 'group', name: 'Checks', order: 0, visibility: 'portal' },
          { ...minSpan, order: 1, parentOrder: 0 }
        ]
      });
      expect(spans[0]).not.toHaveProperty('visibility');
      expect(spans[0]).not.toHaveProperty('public');
    });
  });

  describe('top-level fields', () => {
    test('accepts minimal payload', () => {
      const result = ingestSchema.safeParse({
        name: 'My trace',
        spans: [minSpan]
      });
      expect(result.success).toBe(true);
    });

    test('rejects missing name', () => {
      const result = ingestSchema.safeParse({});
      expect(result.success).toBe(false);
    });

    test('accepts short trace and span names', () => {
      const result = ingestSchema.safeParse({
        name: 'Fee',
        spans: [{ ...minSpan, name: 'T' }]
      });
      expect(result.success).toBe(true);
    });

    test('rejects an empty trace or span name', () => {
      expect(
        ingestSchema.safeParse({ name: '', spans: [minSpan] }).success
      ).toBeFalsy();
      expect(
        ingestSchema.safeParse({
          name: 'My trace',
          spans: [{ ...minSpan, name: '' }]
        }).success
      ).toBeFalsy();
    });

    test('rejects empty spans array', () => {
      const result = ingestSchema.safeParse({ name: 'My trace', spans: [] });
      expect(result.success).toBe(false);
    });

    test('defaults retentionPeriod to 30d', () => {
      const body = { name: 'My trace', spans: [minSpan] };
      expect(ingestSchema.parse(body).retentionPeriod).toBe('30d');
    });

    test('rejects invalid retentionPeriod', () => {
      const result = ingestSchema.safeParse({
        name: 'My trace',
        retentionPeriod: '5d'
      });
      expect(result.success).toBe(false);
    });
  });

  describe('metadata validation', () => {
    test('accepts valid metadata', () => {
      const result = ingestSchema.safeParse({
        name: 'My trace',
        spans: [minSpan],
        metadata: { env: 'prod', version: '1.0', flag: true, count: 42 }
      });
      expect(result.success).toBe(true);
    });

    test('rejects metadata with more than 10 keys', () => {
      const metadata = Object.fromEntries(
        Array.from({ length: 11 }, (_, i) => [`key${i}`, 'val'])
      );
      const result = ingestSchema.safeParse({ name: 'My trace', metadata });
      expect(result.success).toBe(false);
    });

    test('rejects metadata key longer than 64 chars', () => {
      const result = ingestSchema.safeParse({
        name: 'My trace',
        spans: [minSpan],
        metadata: { ['a'.repeat(65)]: 'val' }
      });
      expect(result.success).toBe(false);
    });

    test('rejects metadata string value longer than 256 chars', () => {
      const result = ingestSchema.safeParse({
        name: 'My trace',
        spans: [minSpan],
        metadata: { key: 'a'.repeat(257) }
      });
      expect(result.success).toBe(false);
    });

    test('accepts exactly 10 keys', () => {
      const metadata = Object.fromEntries(
        Array.from({ length: 10 }, (_, i) => [`key${i}`, 'val'])
      );
      const result = ingestSchema.safeParse({
        name: 'My trace',
        spans: [minSpan],
        metadata
      });
      expect(result.success).toBe(true);
    });

    test('accepts key of exactly 64 chars', () => {
      const result = ingestSchema.safeParse({
        name: 'My trace',
        spans: [minSpan],
        metadata: { ['a'.repeat(64)]: 'val' }
      });
      expect(result.success).toBe(true);
    });

    test('accepts string value of exactly 256 chars', () => {
      const result = ingestSchema.safeParse({
        name: 'My trace',
        spans: [minSpan],
        metadata: { key: 'a'.repeat(256) }
      });
      expect(result.success).toBe(true);
    });
  });

  describe('span validation', () => {
    const baseSpan = { name: 'My span', order: 0 };

    test('rejects span with only description (no input or output)', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'json', description: 'Fetches user data' }]
      });
      expect(result.success).toBe(false);
    });

    test('rejects description longer than 1000 chars', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'json', description: 'a'.repeat(1001) }]
      });
      expect(result.success).toBe(false);
    });

    test('accepts json span', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'json', input: { foo: 'bar' } }]
      });
      expect(result.success).toBe(true);
    });

    test('accepts table span with valid tableData output', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: { columns: ['A', 'B'], rows: [['x', 'y']] }
          }
        ]
      });
      expect(result.success).toBe(true);
    });

    test('rejects table span with array of tableData (use group span instead)', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: [
              { columns: ['A', 'B'], rows: [['x', 'y']] },
              { title: 'T2', columns: ['X'], rows: [['x1']] }
            ]
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects table span with mismatched row length', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: { columns: ['A', 'B'], rows: [['x', 'y', 'z']] }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects table span with missing columns', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: { rows: [['x', 'y']] }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects table span with neither rows nor sections', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: { columns: ['A', 'B'] }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects table span with both rows and sections', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: {
              columns: ['A', 'B'],
              rows: [['x', 'y']],
              sections: [{ rows: [['a', 'b']] }]
            }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('accepts table span with sections', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: {
              columns: ['A', 'B'],
              sections: [
                {
                  title: 'Section 1',
                  rows: [['x', 'y']],
                  summary: [{ text: 'Total: $100', highlight: 'info' }]
                },
                { title: 'Section 2', rows: [['a', 'b']] }
              ]
            }
          }
        ]
      });
      expect(result.success).toBe(true);
    });

    test('rejects table span with sections containing mismatched row length', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: {
              columns: ['A', 'B'],
              sections: [{ rows: [['x', 'y', 'z']] }]
            }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects table span with sections and top-level rowHighlights', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: {
              columns: ['A', 'B'],
              sections: [{ rows: [['x', 'y']] }],
              rowHighlights: ['info']
            }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects table span with sections and top-level cellHighlights', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: {
              columns: ['A', 'B'],
              sections: [{ rows: [['x', 'y']] }],
              cellHighlights: [['info', null]]
            }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects table span with empty sections array', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'table',
            output: { columns: ['A', 'B'], sections: [] }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('accepts chart span with valid chartData output', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'chart',
            output: {
              type: 'line',
              labels: ['Jan', 'Feb', 'Mar'],
              series: [{ name: 'Revenue', data: [100, 200, 150] }]
            }
          }
        ]
      });
      expect(result.success).toBe(true);
    });

    test('rejects chart span with array of chartData (use group span instead)', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'chart',
            output: [
              { type: 'bar', labels: ['A', 'B'], series: [{ data: [1, 2] }] },
              { type: 'pie', labels: ['X', 'Y'], series: [{ data: [30, 70] }] }
            ]
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects chart span with invalid chart type', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'chart',
            output: {
              type: 'donut',
              labels: ['A'],
              series: [{ data: [1] }]
            }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects chart span with non-numeric series data', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'chart',
            output: {
              type: 'bar',
              labels: ['A'],
              series: [{ data: ['not-a-number'] }]
            }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('accepts http span with valid input and output', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'http',
            input: { method: 'GET', url: 'https://example.com' },
            output: { status: 200 }
          }
        ]
      });
      expect(result.success).toBe(true);
    });

    test('rejects http span with invalid method', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'http',
            input: { method: 'FETCH', url: 'https://example.com' },
            output: { status: 200 }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects http span with invalid status code', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'http',
            input: { method: 'GET', url: 'https://example.com' },
            output: { status: 999 }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects db span with only metadata (no input or output)', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          {
            ...baseSpan,
            type: 'db',
            metadata: { collection: 'users' }
          }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('accepts message span with text and level', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'message', text: 'hello', level: 'warn' }]
      });
      expect(result.success).toBe(true);
    });

    test('accepts message span without text', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'message', level: 'info' }]
      });
      expect(result.success).toBe(true);
    });

    test('accepts message span with only description (no text)', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'message', description: 'checkpoint' }]
      });
      expect(result.success).toBe(true);
    });

    test('rejects span with no input or output', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'json' }]
      });
      expect(result.success).toBe(false);
    });

    test('rejects spans with duplicate order values', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          { ...baseSpan, type: 'json', order: 0, input: { x: 1 } },
          { name: 'Other', order: 0, type: 'json', input: { y: 2 } }
        ]
      });
      expect(result.success).toBe(false);
    });

    test('rejects group span with no children', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'group' }]
      });
      expect(result.success).toBe(false);
    });

    test('accepts group span with at least one child', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [
          { ...baseSpan, type: 'group' },
          {
            name: 'Child',
            order: 1,
            parentOrder: 0,
            type: 'json',
            input: { x: 1 }
          }
        ]
      });
      expect(result.success).toBe(true);
    });

    test('accepts message span without level (defaults to info)', () => {
      const result = ingestSchema.safeParse({
        name: 'trace',
        spans: [{ ...baseSpan, type: 'message', text: 'hi' }]
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const span = result.data.spans[0] as { level: string };
        expect(span.level).toBe('info');
      }
    });

    describe('alerts', () => {
      test('accepts alert with label, level, and checks', () => {
        const result = ingestSchema.safeParse({
          name: 'trace',
          spans: [
            {
              ...baseSpan,
              type: 'json',
              input: { x: 1 },
              alerts: [
                {
                  label: 'Over threshold',
                  level: 'error',
                  checks: [{ target: 'x', value: 1 }]
                }
              ]
            }
          ]
        });
        expect(result.success).toBe(true);
      });

      test('accepts alert without checks', () => {
        const result = ingestSchema.safeParse({
          name: 'trace',
          spans: [
            {
              ...baseSpan,
              type: 'json',
              input: { x: 1 },
              alerts: [{ label: 'Just a flag', level: 'warn' }]
            }
          ]
        });
        expect(result.success).toBe(true);
      });

      test('accepts alert with missing label (legacy SDKs sent label as optional)', () => {
        const result = ingestSchema.safeParse({
          name: 'trace',
          spans: [
            {
              ...baseSpan,
              type: 'json',
              input: { x: 1 },
              alerts: [{ level: 'warn', checks: [{ value: 1 }] }]
            }
          ]
        });
        expect(result.success).toBe(true);
      });

      test('drops the gt/lt thresholds Node SDKs before 0.7 sent', () => {
        const { spans } = parseIngestBody({
          name: 'trace',
          spans: [
            {
              ...baseSpan,
              type: 'json',
              input: { x: 1 },
              alerts: [
                {
                  label: 'Max DTI (40%)',
                  level: 'error',
                  gt: 0.4,
                  lt: 0.1,
                  checks: [{ target: 'DTI', value: 0.45 }]
                }
              ]
            }
          ]
        });
        const alert = spans[0].alerts?.[0];
        expect(alert).toMatchObject({ label: 'Max DTI (40%)', level: 'error' });
        expect(alert).not.toHaveProperty('gt');
        expect(alert).not.toHaveProperty('lt');
      });

      test('rejects alert with empty checks array', () => {
        const result = ingestSchema.safeParse({
          name: 'trace',
          spans: [
            {
              ...baseSpan,
              type: 'json',
              input: { x: 1 },
              alerts: [{ label: 'x', level: 'warn', checks: [] }]
            }
          ]
        });
        expect(result.success).toBe(false);
      });

      test('rejects alert with invalid level', () => {
        const result = ingestSchema.safeParse({
          name: 'trace',
          spans: [
            {
              ...baseSpan,
              type: 'json',
              input: { x: 1 },
              alerts: [{ label: 'x', level: 'critical' }]
            }
          ]
        });
        expect(result.success).toBe(false);
      });

      test('rejects more than 10 alerts on a span', () => {
        const result = ingestSchema.safeParse({
          name: 'trace',
          spans: [
            {
              ...baseSpan,
              type: 'json',
              input: { x: 1 },
              alerts: Array.from({ length: 11 }, (_, i) => ({
                label: `alert ${i}`,
                level: 'warn' as const
              }))
            }
          ]
        });
        expect(result.success).toBe(false);
      });
    });
  });
});

// --- controller tests ---

function makeReqRes(
  overrides: Partial<Request> = {},
  headers: Record<string, string> = {}
) {
  const res: Partial<Response> = {
    status: vi.fn(function (this: Partial<Response>) {
      return this as Response;
    }),
    json: vi.fn()
  };
  const next: ReturnType<typeof vi.fn> = vi.fn();
  const req: Partial<Request> = {
    body: {},
    recountProject: { id: 'project-1' } as Request['recountProject'],
    recountSandbox: false,
    // Case-insensitive, like Express's req.get.
    get: ((name: string) =>
      Object.entries(headers).find(
        ([key]) => key.toLowerCase() === name.toLowerCase()
      )?.[1]) as Request['get'],
    ...overrides
  };
  return { req, res, next };
}

// Provider-shaped llm spans (pre-1.0 SDKs) are stored as text.
describe('ingestSchema - json and chart values the SDKs send', () => {
  const parseSpan = (span: Record<string, unknown>) =>
    parseIngestBody({
      name: 'My trace',
      spans: [{ name: 'Step', order: 0, ...span }]
    }).spans[0] as { input?: unknown; output?: unknown };

  test.each([
    ['a number', 42],
    ['text', 'approved'],
    ['a boolean', false]
  ])('a json span takes %s, as a callback returns it, as { value }', (_, v) => {
    expect(parseSpan({ type: 'json', output: v }).output).toEqual({ value: v });
    expect(parseSpan({ type: 'json', input: v }).input).toEqual({ value: v });
  });

  test('a json span keeps an object or a list as it is, and a null is no value', () => {
    expect(parseSpan({ type: 'json', output: { a: 1 } }).output).toEqual({
      a: 1
    });
    expect(parseSpan({ type: 'json', output: [1, 2] }).output).toEqual([1, 2]);
    const span = parseSpan({ type: 'json', input: { a: 1 }, output: null });
    expect(span.output).toBeUndefined();
  });

  test('a chart point of null, as the SDKs send NaN, is kept as a gap', () => {
    const span = parseSpan({
      type: 'chart',
      input: {
        type: 'line',
        labels: ['Jan', 'Feb', 'Mar'],
        series: [{ data: [1, null, 3] }],
        referenceLines: [{ value: null, label: 'Target' }, { value: 2 }]
      }
    });
    expect(span.input).toEqual({
      type: 'line',
      labels: ['Jan', 'Feb', 'Mar'],
      series: [{ data: [1, null, 3] }],
      referenceLines: [{ value: 2 }]
    });
  });
});

describe('ingestSchema - llm spans', () => {
  const parseLlm = (span: Record<string, unknown>) =>
    parseIngestBody({
      name: 'My trace',
      spans: [{ name: 'Call', order: 0, type: 'llm', ...span }]
    }).spans[0] as { input?: unknown; output?: unknown };

  test('takes any role, and content blocks and null content as text', () => {
    const span = parseLlm({
      input: {
        system: [{ type: 'text', text: 'Be brief' }],
        messages: [
          { role: 'developer', content: 'Rules' },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Look up 1' },
              { type: 'image', source: { type: 'base64', data: 'AA' } }
            ]
          },
          {
            role: 'assistant',
            content: [
              { type: 'tool_use', id: 't', name: 'lookup', input: { id: 1 } }
            ]
          },
          {
            role: 'user',
            content: [
              { type: 'tool_result', tool_use_id: 't', content: 'none' }
            ]
          },
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'c',
                type: 'function',
                function: { name: 'f', arguments: '{}' }
              }
            ]
          }
        ]
      }
    });
    expect(span.input).toEqual({
      system: 'Be brief',
      messages: [
        { role: 'developer', content: 'Rules' },
        { role: 'user', content: 'Look up 1\n[image]' },
        { role: 'assistant', content: '[tool call: lookup({"id":1})]' },
        { role: 'user', content: '[tool result] none' },
        { role: 'assistant', content: '[tool call: f()]' }
      ]
    });
  });

  test('a tool call with no arguments reads as name()', () => {
    const span = parseLlm({
      input: {
        messages: [
          { role: 'assistant', content: [{ type: 'tool_use', name: 'now' }] },
          {
            role: 'assistant',
            content: null,
            tool_calls: [{ function: { name: 'now', arguments: '' } }]
          }
        ]
      }
    });
    expect(span.input).toEqual({
      messages: [
        { role: 'assistant', content: '[tool call: now()]' },
        { role: 'assistant', content: '[tool call: now()]' }
      ]
    });
  });

  test('a null response is no response', () => {
    expect(
      parseLlm({ output: { response: null, stopReason: 'tool_calls' } }).output
    ).toEqual({ stopReason: 'tool_calls' });
  });

  test('takes redacted messages, content, system and response', () => {
    const redacted = { __redacted: true };
    const span = parseLlm({
      input: { system: redacted, messages: redacted },
      output: { response: redacted }
    });
    expect(span.input).toEqual({ system: redacted, messages: redacted });
    expect(span.output).toEqual({ response: redacted });
    expect(
      parseLlm({ input: { messages: [{ role: 'user', content: redacted }] } })
        .input
    ).toEqual({ messages: [{ role: 'user', content: redacted }] });
  });

  // The ingest failures page shows which field failed.
  test.each([
    [
      { messages: [{ content: 'hi' }] },
      'spans.0.input.messages.0.role',
      /expected string/
    ],
    [
      { messages: [{ role: 'user', content: 5 }] },
      'spans.0.input.messages.0.content',
      /text or a list of content blocks/
    ],
    [{ messages: 'hi' }, 'spans.0.input.messages', /expected array/]
  ])('says which field is wrong: %j', (input, path, message) => {
    const result = ingestSchema.safeParse({
      name: 'My trace',
      spans: [{ name: 'Call', order: 0, type: 'llm', input }]
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues[0];
    expect(issue.path.join('.')).toBe(path);
    expect(issue.message).toMatch(message);
  });

  test('still refuses text over the limit', () => {
    expect(() => parseLlm({ input: { system: 'x'.repeat(65_537) } })).toThrow();
  });
});

describe('ingestController', () => {
  beforeEach(() => {
    mockEnqueueIngestMessage.mockClear();
    mockEnqueueIngestMessage.mockResolvedValue(undefined);
  });

  describe('Idempotency-Key', () => {
    const body = {
      name: 'My trace',
      spans: [
        { name: 'Step 1', order: 0, type: 'json', input: { x: 1 } },
        { name: 'Step 2', order: 1, type: 'json', input: { x: 2 } }
      ]
    };

    async function idsFor(
      headers: Record<string, string>,
      overrides: Partial<Request> = {}
    ) {
      mockEnqueueIngestMessage.mockClear();
      const { req, res, next } = makeReqRes({ body, ...overrides }, headers);
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      expect(next).not.toHaveBeenCalled();
      const message = (
        mockEnqueueIngestMessage.mock.calls[0] as unknown[]
      )[0] as { traceId: string; spanIds: string[] };
      return { traceId: message.traceId, spanIds: message.spanIds };
    }

    test('an upload sent again with the same key gets the same IDs, so the worker stores it once', async () => {
      const first = await idsFor({ 'Idempotency-Key': 'key-1' });
      const again = await idsFor({ 'idempotency-key': 'key-1' });
      expect(again).toEqual(first);
      expect(new Set(first.spanIds).size).toBe(2);
      expect(first.spanIds).not.toContain(first.traceId);
    });

    test('a different key, project or sandbox gets different IDs', async () => {
      const first = await idsFor({ 'Idempotency-Key': 'key-1' });
      const ids = [
        await idsFor({ 'Idempotency-Key': 'key-2' }),
        await idsFor(
          { 'Idempotency-Key': 'key-1' },
          { recountProject: { id: 'project-2' } as Request['recountProject'] }
        ),
        await idsFor({ 'Idempotency-Key': 'key-1' }, { recountSandbox: true })
      ];
      for (const other of ids) {
        expect(other.traceId).not.toBe(first.traceId);
        expect(other.spanIds).not.toContain(first.spanIds[0]);
      }
    });

    test('without a key, every upload is a new trace', async () => {
      const first = await idsFor({});
      const again = await idsFor({});
      expect(again.traceId).not.toBe(first.traceId);
    });

    test('responds with the IDs it derived', async () => {
      const { req, res, next } = makeReqRes(
        { body },
        { 'Idempotency-Key': 'k' }
      );
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      const message = (
        mockEnqueueIngestMessage.mock.calls[0] as unknown[]
      )[0] as { traceId: string };
      const response = vi.mocked(res.json!).mock.calls[0][0] as {
        data: { trace: { id: string } };
      };
      expect(response.data.trace.id).toBe(message.traceId);
    });

    test.each([
      ['empty', ''],
      ['too long', 'k'.repeat(256)],
      ['with a space', 'key 1'],
      ['not ASCII', 'clé']
    ])('rejects a key that is %s, without queueing', async (_, key) => {
      const { req, res, next } = makeReqRes(
        { body },
        { 'Idempotency-Key': key }
      );
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      expect(mockEnqueueIngestMessage).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({ status: 400 })
      );
    });
  });

  test('transforms message span text and level into output', async () => {
    const { req, res, next } = makeReqRes({
      body: {
        name: 'My trace',
        spans: [
          {
            name: 'My step',
            order: 0,
            type: 'message',
            text: 'done',
            level: 'warn'
          }
        ]
      }
    });
    await ingestController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const args = mockEnqueueIngestMessage.mock.calls[0] as unknown[];
    const message = args[0] as { body: { spans: Record<string, unknown>[] } };
    const span = message.body.spans[0];
    expect(span.output).toEqual({ text: 'done', level: 'warn' });
    expect(span.metadata).toBeUndefined();
  });

  test('transforms message span with no text into output with just level', async () => {
    const { req, res, next } = makeReqRes({
      body: {
        name: 'My trace',
        spans: [{ name: 'My step', order: 0, type: 'message', level: 'info' }]
      }
    });
    await ingestController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const args = mockEnqueueIngestMessage.mock.calls[0] as unknown[];
    const message = args[0] as { body: { spans: Record<string, unknown>[] } };
    const span = message.body.spans[0];
    expect(span.output).toEqual({ level: 'info' });
    expect(span.metadata).toBeUndefined();
  });

  test('calls enqueueIngestMessage with parsed body and request context', async () => {
    const usagePeriod = {
      start: new Date(Date.now() - 24 * 60 * 60 * 1000),
      end: new Date(Date.now() + 29 * 24 * 60 * 60 * 1000)
    };
    const entitlements = {
      ...UNLIMITED_ENTITLEMENTS,
      maxRetentionDays: 90,
      usagePeriod
    };
    const { req, res, next } = makeReqRes({
      body: { name: 'My trace', spans: [minSpan] },
      recountSandbox: true,
      recountTeam: { id: 'team-1' } as Request['recountTeam'],
      recountEntitlements: entitlements
    });
    await ingestController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockEnqueueIngestMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'trace',
        traceId: expect.any(String),
        spanIds: [expect.any(String)],
        body: expect.objectContaining({ name: 'My trace' }),
        ctx: {
          projectId: 'project-1',
          sandbox: true,
          teamId: 'team-1',
          maxRetentionDays: 90,
          usagePeriod
        }
      })
    );
    expect(next).not.toHaveBeenCalled();
  });

  test('returns 201 with computed trace and spans', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My trace', spans: [minSpan] }
    });
    await ingestController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({
      data: {
        trace: expect.objectContaining({
          id: expect.any(String),
          project: 'project-1',
          name: 'My trace'
        }),
        spans: [expect.objectContaining({ id: expect.any(String) })]
      }
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('enqueues the same dateCreated shown in the response', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My trace', spans: [minSpan] }
    });
    await ingestController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const enqueuedArgs = mockEnqueueIngestMessage.mock.calls[0] as unknown[];
    const enqueued = enqueuedArgs[0] as { dateCreated: Date };
    const jsonArgs = (res.json as ReturnType<typeof vi.fn>).mock
      .calls[0] as unknown[];
    const responseBody = jsonArgs[0] as {
      data: { trace: { dateCreated: Date } };
    };
    // Both must come from one dateCreated, not two `new Date()` calls that
    // could drift under queue delay.
    expect(responseBody.data.trace.dateCreated).toBe(enqueued.dateCreated);
  });

  test('calls next with validation error for invalid body', async () => {
    const { req, res, next } = makeReqRes({ body: {} });
    await ingestController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
    expect(mockEnqueueIngestMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'trace' })
    );
  });

  test('calls next on enqueue error', async () => {
    mockEnqueueIngestMessage.mockRejectedValue(new Error('queue error'));
    const { req, res, next } = makeReqRes({
      body: { name: 'My trace', spans: [minSpan] }
    });
    await ingestController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(res.status).not.toHaveBeenCalled();
  });

  describe('failure capture', () => {
    test('records failure with errors on validation error', async () => {
      const body = { name: 'My trace', spans: [{ type: 'json', order: 0 }] };
      const { req, res, next } = makeReqRes({ body });
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      expect(next).toHaveBeenCalled();
      await vi.waitFor(() =>
        expect(mockEnqueueIngestMessage).toHaveBeenCalledTimes(1)
      );
      const call = (
        mockEnqueueIngestMessage.mock.calls[0] as unknown[]
      )[0] as Record<string, unknown>;
      expect(call.projectId).toBe('project-1');
      expect(call.errors).toBeInstanceOf(Array);
      expect((call.errors as unknown[]).length).toBeGreaterThan(0);
      expect(call.dateExpires).toBeInstanceOf(Date);
    });

    test('records sandbox flag correctly', async () => {
      const { req, res, next } = makeReqRes({ body: {}, recountSandbox: true });
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      await vi.waitFor(() =>
        expect(mockEnqueueIngestMessage).toHaveBeenCalledTimes(1)
      );
      const call = (
        mockEnqueueIngestMessage.mock.calls[0] as unknown[]
      )[0] as Record<string, unknown>;
      expect(call.sandbox).toBe(true);
    });

    test('records sandbox: false when not a sandbox request', async () => {
      const { req, res, next } = makeReqRes({
        body: {},
        recountSandbox: false
      });
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      await vi.waitFor(() =>
        expect(mockEnqueueIngestMessage).toHaveBeenCalledTimes(1)
      );
      const call = (
        mockEnqueueIngestMessage.mock.calls[0] as unknown[]
      )[0] as Record<string, unknown>;
      expect(call.sandbox).toBe(false);
    });

    test('errors include field path and message', async () => {
      const { req, res, next } = makeReqRes({
        body: {
          name: 'My trace',
          spans: [
            {
              type: 'table',
              order: 0,
              output: { rows: [['x', 'y', 'z']], columns: ['A', 'B'] }
            }
          ]
        }
      });
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      await vi.waitFor(() =>
        expect(mockEnqueueIngestMessage).toHaveBeenCalledTimes(1)
      );
      const call = (
        mockEnqueueIngestMessage.mock.calls[0] as unknown[]
      )[0] as Record<string, unknown>;
      const errors = call.errors as Array<{ path: string; message: string }>;
      expect(
        errors.every(
          (e) => typeof e.path === 'string' && typeof e.message === 'string'
        )
      ).toBe(true);
    });

    test('does not record failure when no project on request', async () => {
      const { req, res, next } = makeReqRes({
        body: {},
        recountProject: undefined
      });
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      expect(next).toHaveBeenCalled();
      expect(mockEnqueueIngestMessage).not.toHaveBeenCalled();
    });

    test('does not enqueue a failure record on non-validation error', async () => {
      mockEnqueueIngestMessage.mockRejectedValue(new Error('queue error'));
      const { req, res, next } = makeReqRes({
        body: { name: 'My trace', spans: [minSpan] }
      });
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      expect(next).toHaveBeenCalled();
      // No failure enqueue: that's only for ZodError.
      expect(mockEnqueueIngestMessage).toHaveBeenCalledTimes(1);
      expect(mockEnqueueIngestMessage).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'trace' })
      );
    });

    test('keeps a failure for a week', async () => {
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date('2026-06-15T10:00:00Z')
      });
      onTestFinished(() => void vi.useRealTimers());
      const { req, res, next } = makeReqRes({ body: {} });
      await ingestController(
        req as Request,
        res as Response,
        next as NextFunction
      );
      await vi.waitFor(() =>
        expect(mockEnqueueIngestMessage).toHaveBeenCalledTimes(1)
      );
      const call = (
        mockEnqueueIngestMessage.mock.calls[0] as unknown[]
      )[0] as Record<string, unknown>;
      expect(call.dateExpires).toEqual(new Date('2026-06-22T10:00:00Z'));
    });
  });
});

describe('ingestSchema - calculations and formats', () => {
  const supply = {
    key: 'estimate',
    currency: 'AUD',
    inputs: [{ key: 'days', value: 365.25, unit: 'days' }],
    lines: [
      {
        key: 'supply',
        label: 'Supply',
        quantity: 'days',
        rate: 0.670883,
        value: 245.04
      },
      {
        key: 'total',
        kind: 'total',
        formula: "round(sum_kind('charge'), 2)",
        value: 245.04
      }
    ]
  };
  const tableWith = (output: unknown) =>
    ingestSchema.safeParse({
      name: 'trace',
      spans: [{ name: 'Plan breakdown', order: 0, type: 'table', output }]
    });
  const issues = (output: unknown) => {
    const result = tableWith(output);
    return result.success ? [] : result.error.issues.map((i) => i.message);
  };

  test('accepts a table side made of calculations, with no columns or rows', () => {
    expect(tableWith({ calculations: [supply] }).success).toBe(true);
  });

  test('accepts a quantity, rate or times that wasn’t calculated', () => {
    expect(
      tableWith({
        calculations: [
          {
            key: 'estimate',
            lines: [{ key: 'cl', quantity: 10, rate: null, value: null }]
          }
        ]
      }).success
    ).toBe(true);
  });

  test("drops results and alert origins a client sends, so checks and Recount's alerts can't be faked", () => {
    const parsed = parseIngestBody({
      name: 'trace',
      spans: [
        {
          name: 'Plan breakdown',
          order: 0,
          type: 'table',
          output: {
            calculations: [{ ...supply, results: 'x' }],
            results: [
              { key: 'estimate', lines: [{ key: 'supply', status: 'pass' }] }
            ]
          },
          alerts: [
            { label: 'Looks official', level: 'warn', origin: 'recount' }
          ]
        }
      ]
    });
    const span = parsed.spans[0] as {
      output?: Record<string, unknown>;
      alerts?: Record<string, unknown>[];
    };
    expect(span.output).toEqual({ calculations: [supply] });
    expect(span.alerts).toEqual([{ label: 'Looks official', level: 'warn' }]);
  });

  test.each([
    ['x'.repeat(128), true],
    ['', false],
    ['x'.repeat(129), false]
  ])('takes an alertKey of 1 to 128 characters', (alertKey, ok) => {
    expect(tableWith({ calculations: [{ ...supply, alertKey }] }).success).toBe(
      ok
    );
  });

  test('keeps the calculations as sent, not turned into sections', () => {
    const parsed = parseIngestBody({
      name: 'trace',
      spans: [
        {
          name: 'Plan breakdown',
          order: 0,
          type: 'table',
          output: { calculations: [supply] }
        }
      ]
    });
    expect((parsed.spans[0] as { output?: unknown }).output).toEqual({
      calculations: [supply]
    });
  });

  test('accepts a formula that won’t parse: the worker records it on its line', () => {
    expect(
      tableWith({
        calculations: [
          { ...supply, lines: [{ key: 'a', formula: 'days *', value: 1 }] }
        ]
      }).success
    ).toBe(true);
  });

  test('refuses calculations alongside rows, sections or columns', () => {
    expect(
      issues({ calculations: [supply], columns: ['A'], rows: [['x']] })
    ).toContainEqual(
      expect.stringMatching(/draws its own rows.*columns, rows/)
    );
  });

  test('refuses a key that is reserved, badly formed or used twice', () => {
    const withLines = (lines: unknown[]) => ({
      calculations: [{ ...supply, lines }]
    });
    expect(issues(withLines([{ key: 'min', value: 1 }]))).toContainEqual(
      expect.stringMatching(/can’t be a function name/)
    );
    expect(
      issues(withLines([{ key: 'Usage', value: 1 }])).length
    ).toBeGreaterThan(0);
    expect(issues(withLines([{ key: 'days', value: 1 }]))).toContainEqual(
      expect.stringMatching(/"days" is used more than once/)
    );
  });

  test('refuses an unknown version, a bad currency and more rows than a table holds', () => {
    expect(
      issues({ calculations: [{ ...supply, version: 2 }] }).length
    ).toBeGreaterThan(0);
    expect(
      issues({ calculations: [{ ...supply, currency: 'aud' }] })
    ).toContainEqual(expect.stringMatching(/ISO 4217/));
    const big = Array.from({ length: 3 }, (_, i) => ({
      ...supply,
      key: `c${i}`,
      lines: Array.from({ length: 200 }, (_, n) => ({ key: `l${n}`, value: n }))
    }));
    expect(issues({ calculations: big })).toContainEqual(
      expect.stringMatching(/draw 600 rows; a table side holds at most 500/)
    );
  });

  test('still requires columns on a plain table', () => {
    expect(issues({ rows: [['x']] })).toContainEqual(
      'tableData requires columns'
    );
  });

  test('accepts column formats and typed cells, counting a typed cell’s span', () => {
    expect(
      tableWith({
        columns: [
          'Field',
          {
            label: 'Saving',
            format: 'money',
            currency: 'AUD',
            signHighlight: { negative: 'danger' }
          }
        ],
        rows: [
          [
            'Usage',
            { __cell: true, value: 18481.65, format: 'number', unit: 'MJ' }
          ],
          [{ __cell: true, value: 'Spans both', span: 2 }]
        ]
      }).success
    ).toBe(true);
  });

  test('refuses a typed cell with a bad format', () => {
    expect(
      issues({
        columns: ['A'],
        rows: [[{ __cell: true, value: 1, format: 'dollars' }]]
      })
    ).toContainEqual(expect.stringMatching(/^Invalid typed cell/));
  });
});
