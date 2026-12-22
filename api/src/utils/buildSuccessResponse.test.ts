import { describe, expect, test } from 'vitest';

import buildSuccessResponse, {
  buildPaginationMeta
} from './buildSuccessResponse';

describe('buildSuccessResponse', () => {
  test('wraps data', () => {
    expect(buildSuccessResponse({ id: 1 })).toEqual({ data: { id: 1 } });
  });

  test('includes meta when provided', () => {
    const meta = { total: 10, page: 1, pageSize: 5, totalPages: 2 };
    expect(buildSuccessResponse([], meta)).toEqual({ data: [], meta });
  });

  test('omits meta when not provided', () => {
    const result = buildSuccessResponse('hello');
    expect(result.meta).toBeUndefined();
  });
});

describe('buildPaginationMeta', () => {
  test('calculates totalPages', () => {
    expect(buildPaginationMeta(10, 1, 5)).toEqual({
      total: 10,
      page: 1,
      pageSize: 5,
      totalPages: 2
    });
  });

  test('rounds up totalPages', () => {
    expect(buildPaginationMeta(11, 1, 5).totalPages).toBe(3);
  });

  test('handles zero total', () => {
    expect(buildPaginationMeta(0, 1, 10).totalPages).toBe(0);
  });
});
