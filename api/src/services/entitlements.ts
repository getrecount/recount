import { getTeamEntitlements, type Entitlements, type Feature } from 'db';

import db from './database';
import ApiError from '@/ApiError';
import { featureUnavailableMessage } from '@/plugins';

export type DbInstance = typeof db;

export function createEntitlementsService(dbInstance: DbInstance) {
  function getEntitlements(teamId: string): Promise<Entitlements> {
    return getTeamEntitlements(dbInstance, teamId);
  }

  async function requireFeature(
    teamId: string,
    feature: Feature
  ): Promise<void> {
    const e = await getEntitlements(teamId);
    if (!e.features[feature]) {
      throw new ApiError('Forbidden', featureUnavailableMessage(feature));
    }
  }

  return { getEntitlements, requireFeature };
}

export const { getEntitlements, requireFeature } =
  createEntitlementsService(db);
