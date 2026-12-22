import { and, asc, count, eq, isNull, or } from 'drizzle-orm';
import {
  loadRecordSets,
  portalViews,
  viewProblems,
  type View,
  type ViewScope
} from 'db';

import ApiError from '@/ApiError';
import db from './database';

// Saved explorer views: a member's own (owner set), or shared with the portal by
// the team (owner null). Shared views can be scheduled (scheduleSharedView).

export const VIEWS_PER_MEMBER = 50;
export const SHARED_VIEWS_PER_PORTAL = 100;

const columns = {
  id: portalViews.id,
  owner: portalViews.owner,
  recordSet: portalViews.recordSet,
  name: portalViews.name,
  view: portalViews.view,
  dateCreated: portalViews.dateCreated,
  dateUpdated: portalViews.dateUpdated
};

// What a member sees: the portal's shared views and their own.
export async function listPortalViews(portalId: string, userId: string | null) {
  const rows = await db
    .select(columns)
    .from(portalViews)
    .where(
      and(
        eq(portalViews.portal, portalId),
        userId === null
          ? isNull(portalViews.owner)
          : or(isNull(portalViews.owner), eq(portalViews.owner, userId))
      )
    )
    .orderBy(asc(portalViews.name));
  return rows.map((r) => ({
    ...r,
    shared: r.owner === null,
    view: r.view as View
  }));
}

async function refuseInvalid(scope: ViewScope, view: View) {
  const set = (await loadRecordSets(db, scope.project)).find(
    (s) => s.id === view.recordSet
  );
  if (!set) {
    throw new ApiError('BadRequest', 'Record set not found');
  }
  const problems = viewProblems(view, set, scope);
  if (problems.length > 0) {
    throw new ApiError('BadRequest', problems.join(' '));
  }
}

// Owner null means shared with the portal.
export async function createPortalView(input: {
  scope: ViewScope & { portal: NonNullable<ViewScope['portal']> };
  owner: string | null;
  name: string;
  view: View;
}) {
  await refuseInvalid(input.scope, input.view);
  const [{ n }] = await db
    .select({ n: count() })
    .from(portalViews)
    .where(
      and(
        eq(portalViews.portal, input.scope.portal.id),
        input.owner === null
          ? isNull(portalViews.owner)
          : eq(portalViews.owner, input.owner)
      )
    );
  const limit =
    input.owner === null ? SHARED_VIEWS_PER_PORTAL : VIEWS_PER_MEMBER;
  if (n >= limit) {
    throw new ApiError(
      'BadRequest',
      input.owner === null
        ? `A portal can have at most ${limit} shared views`
        : `You can save at most ${limit} views`
    );
  }
  const [created] = await db
    .insert(portalViews)
    .values({
      project: input.scope.project,
      portal: input.scope.portal.id,
      owner: input.owner,
      recordSet: input.view.recordSet,
      name: input.name,
      view: input.view
    })
    .returning(columns);
  return {
    ...created,
    shared: created.owner === null,
    view: created.view as View
  };
}

// Members may change their own; the team, the shared ones.
async function ownView(portalId: string, viewId: string, owner: string | null) {
  const [row] = await db
    .select(columns)
    .from(portalViews)
    .where(
      and(
        eq(portalViews.id, viewId),
        eq(portalViews.portal, portalId),
        owner === null
          ? isNull(portalViews.owner)
          : eq(portalViews.owner, owner)
      )
    );
  if (!row) {
    throw new ApiError('NotFound', 'View not found');
  }
  return row;
}

export async function updatePortalView(input: {
  scope: ViewScope & { portal: NonNullable<ViewScope['portal']> };
  owner: string | null;
  viewId: string;
  name?: string;
  view?: View;
}) {
  await ownView(input.scope.portal.id, input.viewId, input.owner);
  if (input.view) {
    await refuseInvalid(input.scope, input.view);
  }
  const [updated] = await db
    .update(portalViews)
    .set({
      ...(input.name !== undefined && { name: input.name }),
      ...(input.view && { view: input.view, recordSet: input.view.recordSet }),
      dateUpdated: new Date()
    })
    .where(eq(portalViews.id, input.viewId))
    .returning(columns);
  return {
    ...updated,
    shared: updated.owner === null,
    view: updated.view as View
  };
}

export async function deletePortalView(input: {
  portalId: string;
  owner: string | null;
  viewId: string;
}) {
  await ownView(input.portalId, input.viewId, input.owner);
  await db.delete(portalViews).where(eq(portalViews.id, input.viewId));
}

export async function getSharedPortalView(portalId: string, viewId: string) {
  const row = await ownView(portalId, viewId, null);
  return { ...row, view: row.view as View };
}
