import { apiFetch, projectApiPath } from './client';

export type AlertRuleInput = {
  // 'warn' includes errors.
  level: 'warn' | 'error';
  // Null for all.
  environments: string[] | null;
  workflows: string[] | null;
  // 'new': when an issue starts or comes back. 'every': every affected run.
  frequency: 'new' | 'every';
  // User ids, which can include people who have since left the team.
  recipients: string[];
};

export type AlertRule = AlertRuleInput & { id: string };

const rulesPath = (teamSlug: string, projectSlug: string) =>
  `${projectApiPath(teamSlug, projectSlug)}/alert-rules`;

export async function getAlertRules(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal
): Promise<AlertRule[]> {
  const { data } = await apiFetch<{ data: AlertRule[] }>(
    rulesPath(teamSlug, projectSlug),
    token,
    { signal }
  );
  return data;
}

// Creates one without a `ruleId`, otherwise replaces it.
export async function saveAlertRule(
  token: string,
  teamSlug: string,
  projectSlug: string,
  input: AlertRuleInput,
  ruleId?: string
): Promise<AlertRule> {
  const base = rulesPath(teamSlug, projectSlug);
  const { data } = await apiFetch<{ data: AlertRule }>(
    ruleId ? `${base}/${ruleId}` : base,
    token,
    { method: ruleId ? 'PUT' : 'POST', body: JSON.stringify(input) }
  );
  return data;
}

export async function deleteAlertRule(
  token: string,
  teamSlug: string,
  projectSlug: string,
  ruleId: string
): Promise<void> {
  await apiFetch<void>(`${rulesPath(teamSlug, projectSlug)}/${ruleId}`, token, {
    method: 'DELETE'
  });
}
