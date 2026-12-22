import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('./logger', () => ({
  default: { error: vi.fn(), info: vi.fn(), debug: vi.fn() }
}));

vi.mock('redis', () => ({
  createClient: vi.fn(() => null)
}));

const { createCache } = await import('./cache');

const mockGet = vi.fn(async (_key: string) => null as string | null);
const mockSet = vi.fn(async () => 'OK');
const mockDel = vi.fn(async () => 1);

const mockClient = { get: mockGet, set: mockSet, del: mockDel } as never;

describe('createCache', () => {
  beforeEach(() => {
    mockGet.mockClear();
    mockSet.mockClear();
    mockDel.mockClear();
  });

  describe('with no client (REDIS_URL unset)', () => {
    test('get returns null', async () => {
      const cache = createCache<{ id: string }>('ns', 60);
      expect(await cache.get('k')).toBeNull();
    });

    test('set is a no-op', async () => {
      const cache = createCache<unknown>('ns', 60);
      await expect(cache.set('k', { x: 1 })).resolves.toBeUndefined();
    });

    test('del is a no-op', async () => {
      const cache = createCache<unknown>('ns', 60);
      await expect(cache.del('k')).resolves.toBeUndefined();
    });
  });

  describe('get', () => {
    test('returns null on cache miss', async () => {
      mockGet.mockResolvedValue(null);
      const cache = createCache<{ id: string }>('ns', 60, mockClient);
      expect(await cache.get('k')).toBeNull();
    });

    test('returns parsed value on cache hit', async () => {
      mockGet.mockResolvedValue(JSON.stringify({ id: 'abc' }));
      const cache = createCache<{ id: string }>('ns', 60, mockClient);
      expect(await cache.get('k')).toEqual({ id: 'abc' });
    });

    test('uses namespaced key', async () => {
      mockGet.mockResolvedValue(null);
      const cache = createCache<unknown>('myns', 60, mockClient);
      await cache.get('abc');
      expect(mockGet).toHaveBeenCalledWith('myns:abc');
    });

    test('returns null and swallows error on redis failure', async () => {
      mockGet.mockRejectedValue(new Error('connection lost'));
      const cache = createCache<unknown>('ns', 60, mockClient);
      expect(await cache.get('k')).toBeNull();
    });
  });

  describe('set', () => {
    test('serializes value as JSON with TTL', async () => {
      const cache = createCache<{ x: number }>('ns', 300, mockClient);
      await cache.set('k', { x: 42 });
      expect(mockSet).toHaveBeenCalledWith('ns:k', JSON.stringify({ x: 42 }), {
        EX: 300
      });
    });

    test('swallows error on redis failure', async () => {
      mockSet.mockRejectedValue(new Error('connection lost'));
      const cache = createCache<unknown>('ns', 60, mockClient);
      await expect(cache.set('k', {})).resolves.toBeUndefined();
    });
  });

  describe('del', () => {
    test('deletes by namespaced key', async () => {
      const cache = createCache<unknown>('ns', 60, mockClient);
      await cache.del('k');
      expect(mockDel).toHaveBeenCalledWith('ns:k');
    });

    test('swallows error on redis failure', async () => {
      mockDel.mockRejectedValue(new Error('connection lost'));
      const cache = createCache<unknown>('ns', 60, mockClient);
      await expect(cache.del('k')).resolves.toBeUndefined();
    });
  });
});
