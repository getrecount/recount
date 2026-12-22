// A template is team-only, for some portals, or for every portal now and
// later (allPortals). Each portal gets its own report: its data, branding,
// labels and recipients.

import { asc, eq, inArray } from 'drizzle-orm';

import {
  portalProjects,
  portals,
  reportTemplatePortals,
  reportTemplates,
  type Db
} from 'db';

export type TemplatePortal = {
  id: string;
  name: string;
  metadataFilter: unknown;
  sharedWorkflows: string[];
};

// Team-only templates have none. In name order, so reports and lists agree.
// Each id is a portal_projects id.
export async function templatePortals(
  db: Db,
  templates: { id: string; project: string; allPortals: boolean }[]
): Promise<Map<string, TemplatePortal[]>> {
  const result = new Map<string, TemplatePortal[]>(
    templates.map((t) => [t.id, []])
  );
  if (templates.length === 0) {
    return result;
  }
  const columns = {
    id: portalProjects.id,
    name: portals.name,
    metadataFilter: portalProjects.metadataFilter,
    sharedWorkflows: portalProjects.sharedWorkflows
  };
  const everyPortal = templates.filter((t) => t.allPortals);
  const chosen = templates.filter((t) => !t.allPortals);
  const [byProject, byTemplate] = await Promise.all([
    everyPortal.length > 0
      ? db
          .select({ ...columns, project: portalProjects.project })
          .from(portalProjects)
          .innerJoin(portals, eq(portals.id, portalProjects.portal))
          .where(
            inArray(portalProjects.project, [
              ...new Set(everyPortal.map((t) => t.project))
            ])
          )
          .orderBy(asc(portals.name))
      : [],
    chosen.length > 0
      ? db
          .select({ ...columns, template: reportTemplatePortals.template })
          .from(reportTemplatePortals)
          .innerJoin(
            portalProjects,
            eq(portalProjects.id, reportTemplatePortals.portal)
          )
          .innerJoin(portals, eq(portals.id, portalProjects.portal))
          .where(
            inArray(
              reportTemplatePortals.template,
              chosen.map((t) => t.id)
            )
          )
          .orderBy(asc(portals.name))
      : []
  ]);
  for (const t of everyPortal) {
    result.set(
      t.id,
      byProject
        .filter((p) => p.project === t.project)
        .map(({ project: _, ...p }) => p)
    );
  }
  for (const row of byTemplate) {
    const { template, ...p } = row;
    result.get(template)!.push(p);
  }
  return result;
}

export async function portalsOfTemplate(
  db: Db,
  template: { id: string; project: string; allPortals: boolean }
): Promise<TemplatePortal[]> {
  return (await templatePortals(db, [template])).get(template.id)!;
}

// Caller checks the portals belong to the project. `portal` is kept in step:
// the one portal when there's exactly one.
export async function setTemplatePortals(
  db: Db,
  templateId: string,
  target: { allPortals: boolean; portals: string[] }
): Promise<void> {
  const ids = target.allPortals ? [] : [...new Set(target.portals)];
  await db
    .delete(reportTemplatePortals)
    .where(eq(reportTemplatePortals.template, templateId));
  if (ids.length > 0) {
    await db
      .insert(reportTemplatePortals)
      .values(ids.map((portal) => ({ template: templateId, portal })));
  }
  await db
    .update(reportTemplates)
    .set({
      allPortals: target.allPortals,
      portal: ids.length === 1 ? ids[0] : null
    })
    .where(eq(reportTemplates.id, templateId));
}
