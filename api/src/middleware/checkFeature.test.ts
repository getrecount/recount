import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

// Stubbed so importing the module doesn't need a DATABASE_URL; tests inject
// their own mock.
vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: vi.fn(() => false)
}));

const { createCheckFeatureMiddleware } = await import('./checkFeature');

const mockRequireFeature = vi.fn(async (): Promise<void> => {});

const checkFeature = createCheckFeatureMiddleware({
  requireFeature: mockRequireFeature
});

const team = { id: 'team-1' };
const res: Partial<Response> = {};

describe('checkFeature("portals")', () => {
  const middleware = checkFeature('portals');

  beforeEach(() => {
    mockRequireFeature.mockClear();
    mockRequireFeature.mockResolvedValue(undefined);
  });

  test('refuses a team without the feature', async () => {
    mockRequireFeature.mockRejectedValue(
      new ApiError('Forbidden', 'Not available to this team')
    );
    const next = vi.fn();
    await middleware(
      { recountTeam: team } as unknown as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(mockRequireFeature).toHaveBeenCalledWith('team-1', 'portals');
    const err = next.mock.calls[0][0] as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('Forbidden');
  });

  test('lets a team with the feature through', async () => {
    mockRequireFeature.mockResolvedValue(undefined);
    const next = vi.fn();
    await middleware(
      { recountTeam: team } as unknown as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });

  test('passes on any other failure', async () => {
    mockRequireFeature.mockRejectedValue(new Error('db error'));
    const next = vi.fn();
    await middleware(
      { recountTeam: team } as unknown as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'db error' })
    );
  });
});
