import {
  and,
  asc,
  count,
  eq,
  getTableColumns,
  inArray,
  sql
} from 'drizzle-orm';
import { alertRuleRecipients, alertRules } from 'db';

import ApiError from '@/ApiError';
import db from './database';
import { onTheTeam } from './teamRecipients';

export const MAX_RULES = 20;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Row = typeof alertRules.$inferSelect;
export type AlertRuleInput = Pick<
  Row,
  'level' | 'environments' | 'workflows' | 'frequency'
> & { recipients: string[] };
type Team = { id: string; owner: string };

const { project: _project, ...fields } = getTableColumns(alertRules);

// User ids, by rule id.
export async function recipientsByRule(
  tx: Pick<typeof db, 'select'>,
  ruleIds: string[]
): Promise<Map<string, string[]>> {
  const byRule = new Map<string, string[]>();
  if (ruleIds.length === 0) {
    return byRule;
  }
  const rows = await tx
    .select()
    .from(alertRuleRecipients)
    .where(inArray(alertRuleRecipients.rule, ruleIds));
  for (const { rule, user } of rows) {
    byRule.set(rule, [...(byRule.get(rule) ?? []), user]);
  }
  return byRule;
}

// Replaces the rule's recipients with those on the team, and returns them.
async function setRecipients(
  tx: Tx,
  team: Team,
  rule: string,
  userIds: string[]
): Promise<string[]> {
  const recipients = await onTheTeam(tx, team.id, team.owner, userIds);
  if (recipients.length === 0) {
    throw new ApiError('BadRequest', 'Choose someone on the team to email');
  }
  await tx
    .delete(alertRuleRecipients)
    .where(eq(alertRuleRecipients.rule, rule));
  await tx
    .insert(alertRuleRecipients)
    .values(recipients.map((user) => ({ rule, user })));
  return recipients;
}

export async function listAlertRules(projectId: string) {
  const rules = await db
    .select(fields)
    .from(alertRules)
    .where(eq(alertRules.project, projectId))
    .orderBy(asc(alertRules.dateCreated), asc(alertRules.id));
  const recipients = await recipientsByRule(
    db,
    rules.map((rule) => rule.id)
  );
  return rules.map((rule) => ({
    ...rule,
    recipients: recipients.get(rule.id) ?? []
  }));
}

export async function createAlertRule(
  projectId: string,
  team: Team,
  { recipients, ...input }: AlertRuleInput
) {
  return db.transaction(async (tx) => {
    // So two at once can't both take the last place.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`alert-rules:${projectId}`}))`
    );
    const [{ n }] = await tx
      .select({ n: count() })
      .from(alertRules)
      .where(eq(alertRules.project, projectId));
    if (n >= MAX_RULES) {
      throw new ApiError(
        'Conflict',
        `A project can have at most ${MAX_RULES} alert rules`
      );
    }
    const [rule] = await tx
      .insert(alertRules)
      .values({ project: projectId, ...input })
      .returning(fields);
    return {
      ...rule,
      recipients: await setRecipients(tx, team, rule.id, recipients)
    };
  });
}

export async function updateAlertRule(
  projectId: string,
  team: Team,
  ruleId: string,
  { recipients, ...input }: AlertRuleInput
) {
  return db.transaction(async (tx) => {
    const [rule] = await tx
      .update(alertRules)
      .set({ ...input, dateUpdated: new Date() })
      .where(and(eq(alertRules.project, projectId), eq(alertRules.id, ruleId)))
      .returning(fields);
    if (!rule) {
      return null;
    }
    return {
      ...rule,
      recipients: await setRecipients(tx, team, rule.id, recipients)
    };
  });
}

export async function deleteAlertRule(
  projectId: string,
  ruleId: string
): Promise<boolean> {
  const deleted = await db
    .delete(alertRules)
    .where(and(eq(alertRules.project, projectId), eq(alertRules.id, ruleId)))
    .returning({ id: alertRules.id });
  return deleted.length > 0;
}
