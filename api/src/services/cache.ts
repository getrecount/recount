import { createClient } from 'redis';

import logger from './logger';

const REDIS_URL = process.env.REDIS_URL;

let _client = REDIS_URL
  ? createClient({
      url: REDIS_URL,
      socket: { connectTimeout: 2000, reconnectStrategy: false }
    })
  : null;

if (_client) {
  let connected = false;
  _client.on('error', (err: unknown) => {
    if (connected) {
      logger.error('Redis client error', { err });
    }
  });
  try {
    await _client.connect();
    connected = true;
  } catch {
    logger.warn('Redis unavailable, cache disabled');
    _client = null;
  }
}

const client = _client;

export async function disconnect() {
  if (client?.isOpen) {
    await client.quit();
  }
}

type RedisClient = NonNullable<typeof client>;

export function createCache<T>(
  namespace: string,
  ttlSeconds: number,
  clientOverride?: RedisClient
) {
  const c = clientOverride ?? client;

  function cacheKey(id: string): string {
    return `${namespace}:${id}`;
  }

  return {
    async get(id: string): Promise<T | null> {
      if (!c) {
        return null;
      }
      try {
        const raw = await c.get(cacheKey(id));
        if (raw === null) {
          logger.debug(`Cache miss [${cacheKey(id)}]`);
          return null;
        }
        logger.debug(`Cache hit [${cacheKey(id)}]`);
        return JSON.parse(raw) as T;
      } catch (err) {
        logger.error('Cache get error', { key: cacheKey(id), err });
        return null;
      }
    },

    async set(id: string, value: T): Promise<void> {
      if (!c) {
        return;
      }
      try {
        await c.set(cacheKey(id), JSON.stringify(value), { EX: ttlSeconds });
        logger.debug(`Cache set [${cacheKey(id)}] ttl=${ttlSeconds}s`);
      } catch (err) {
        logger.error('Cache set error', { key: cacheKey(id), err });
      }
    },

    async del(id: string): Promise<void> {
      if (!c) {
        return;
      }
      try {
        await c.del(cacheKey(id));
        logger.debug(`Cache del [${cacheKey(id)}]`);
      } catch (err) {
        logger.error('Cache del error', { key: cacheKey(id), err });
      }
    }
  };
}
