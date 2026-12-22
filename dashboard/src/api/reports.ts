import { API_BASE, apiFetch, portalApiPath, projectApiPath } from './client';
import type {
  DefaultTemplate,
  DefaultTemplateKey,
  LabelKind,
  PortalReportDetail,
  PortalReportList,
  Report,
  ReportPortal,
  ReportRecipients,
  ReportDetail,
  ReportLabelList,
  ReportTemplate,
  ReportTemplateSummary,
  ReportTemplateVersion,
  ReportTemplateVersionPage,
  RetainedReports,
  Retention,
  TemplateDefinition,
  VerifyResult
} from '@/types/report';
import type { View } from '@/types/record';

function base(teamSlug: string, projectSlug: string) {
  return `${projectApiPath(teamSlug, projectSlug)}/reports`;
}

export async function getDefaultReportTemplates(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal
): Promise<DefaultTemplate[]> {
  const { data } = await apiFetch<{ data: DefaultTemplate[] }>(
    `${base(teamSlug, projectSlug)}/templates/defaults`,
    token,
    { signal }
  );
  return data;
}

export async function getReportTemplates(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal
): Promise<ReportTemplateSummary[]> {
  const { data } = await apiFetch<{ data: ReportTemplateSummary[] }>(
    `${base(teamSlug, projectSlug)}/templates`,
    token,
    { signal }
  );
  return data;
}

export async function getReportTemplate(
  token: string,
  teamSlug: string,
  projectSlug: string,
  templateId: string,
  signal?: AbortSignal
): Promise<ReportTemplate> {
  const { data } = await apiFetch<{ data: ReportTemplate }>(
    `${base(teamSlug, projectSlug)}/templates/${templateId}`,
    token,
    { signal }
  );
  return data;
}

// Newest first, optionally before a version.
export async function getReportTemplateVersions(
  token: string,
  teamSlug: string,
  projectSlug: string,
  templateId: string,
  opts: { before?: number; signal?: AbortSignal } = {}
): Promise<ReportTemplateVersionPage> {
  const query = opts.before ? `?before=${opts.before}` : '';
  const { data } = await apiFetch<{ data: ReportTemplateVersionPage }>(
    `${base(teamSlug, projectSlug)}/templates/${templateId}/versions${query}`,
    token,
    { signal: opts.signal }
  );
  return data;
}

export async function getReportTemplateVersion(
  token: string,
  teamSlug: string,
  projectSlug: string,
  templateId: string,
  version: number,
  signal?: AbortSignal
): Promise<ReportTemplateVersion> {
  const { data } = await apiFetch<{ data: ReportTemplateVersion }>(
    `${base(teamSlug, projectSlug)}/templates/${templateId}/versions/${version}`,
    token,
    { signal }
  );
  return data;
}

// From a built-in template or a records view.
export async function createReportTemplate(
  token: string,
  teamSlug: string,
  projectSlug: string,
  from: DefaultTemplateKey | { name: string; view: View }
): Promise<ReportTemplate> {
  const { data } = await apiFetch<{ data: ReportTemplate }>(
    `${base(teamSlug, projectSlug)}/templates`,
    token,
    {
      method: 'POST',
      body: JSON.stringify(
        typeof from === 'string' ? { from } : { fromView: from }
      )
    }
  );
  return data;
}

export type ReportTemplateUpdate = {
  name?: string;
  description?: string | null;
  retention?: Retention;
  // Empty means team-only.
  portals?: string[];
  allPortals?: boolean;
  scheduled?: boolean;
  recipients?: ReportRecipients;
  definition?: TemplateDefinition;
};

export async function updateReportTemplate(
  token: string,
  teamSlug: string,
  projectSlug: string,
  templateId: string,
  update: ReportTemplateUpdate
): Promise<ReportTemplate> {
  const { data } = await apiFetch<{ data: ReportTemplate }>(
    `${base(teamSlug, projectSlug)}/templates/${templateId}`,
    token,
    { method: 'PATCH', body: JSON.stringify(update) }
  );
  return data;
}

// The copy is team-only.
export async function duplicateReportTemplate(
  token: string,
  teamSlug: string,
  projectSlug: string,
  templateId: string
): Promise<ReportTemplate> {
  const { data } = await apiFetch<{ data: ReportTemplate }>(
    `${base(teamSlug, projectSlug)}/templates/${templateId}/duplicate`,
    token,
    { method: 'POST' }
  );
  return data;
}

// Its reports stay unless `deleteReports` (team admins only).
export async function deleteReportTemplate(
  token: string,
  teamSlug: string,
  projectSlug: string,
  templateId: string,
  options: { deleteReports?: boolean } = {}
): Promise<void> {
  const params = options.deleteReports ? '?reports=delete' : '';
  await apiFetch(
    `${base(teamSlug, projectSlug)}/templates/${templateId}${params}`,
    token,
    { method: 'DELETE' }
  );
}

export async function generateReport(
  token: string,
  teamSlug: string,
  projectSlug: string,
  templateId: string
): Promise<Report> {
  const { data } = await apiFetch<{ data: Report }>(
    `${base(teamSlug, projectSlug)}/templates/${templateId}/generate`,
    token,
    { method: 'POST' }
  );
  return data;
}

export async function regenerateReport(
  token: string,
  teamSlug: string,
  projectSlug: string,
  reportId: string
): Promise<Report> {
  const { data } = await apiFetch<{ data: Report }>(
    `${base(teamSlug, projectSlug)}/${reportId}/regenerate`,
    token,
    { method: 'POST' }
  );
  return data;
}

// Team admins only. The report stays listed, marked deleted.
export async function deleteReport(
  token: string,
  teamSlug: string,
  projectSlug: string,
  reportId: string
): Promise<void> {
  await apiFetch(`${base(teamSlug, projectSlug)}/${reportId}`, token, {
    method: 'DELETE'
  });
}

// `portal`: null for team-only reports, omitted for all.
export async function getReports(
  token: string,
  teamSlug: string,
  projectSlug: string,
  options: {
    templateId?: string;
    portal?: string | null;
    signal?: AbortSignal;
  } = {}
): Promise<Report[]> {
  const search = new URLSearchParams();
  if (options.templateId) {
    search.set('template', options.templateId);
  }
  if (options.portal !== undefined) {
    search.set('portal', options.portal ?? 'none');
  }
  const query = search.toString();
  const params = query ? `?${query}` : '';
  const { data } = await apiFetch<{ data: Report[] }>(
    `${base(teamSlug, projectSlug)}${params}`,
    token,
    { signal: options.signal }
  );
  return data;
}

export async function getReport(
  token: string,
  teamSlug: string,
  projectSlug: string,
  reportId: string,
  signal?: AbortSignal
): Promise<ReportDetail> {
  const { data } = await apiFetch<{ data: ReportDetail }>(
    `${base(teamSlug, projectSlug)}/${reportId}`,
    token,
    { signal }
  );
  return data;
}

export async function getReportDownloadUrl(
  token: string,
  teamSlug: string,
  projectSlug: string,
  reportId: string
): Promise<string> {
  const { data } = await apiFetch<{ data: { url: string } }>(
    `${base(teamSlug, projectSlug)}/${reportId}/download`,
    token
  );
  return data.url;
}

export async function getReportPortals(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal
): Promise<ReportPortal[]> {
  const { data } = await apiFetch<{ data: ReportPortal[] }>(
    `${base(teamSlug, projectSlug)}/portals`,
    token,
    { signal }
  );
  return data;
}

export async function getReportLabels(
  token: string,
  teamSlug: string,
  projectSlug: string,
  options: { portal?: string; signal?: AbortSignal } = {}
): Promise<ReportLabelList> {
  const params = options.portal
    ? `?${new URLSearchParams({ portal: options.portal })}`
    : '';
  const { data } = await apiFetch<{ data: ReportLabelList }>(
    `${base(teamSlug, projectSlug)}/labels${params}`,
    token,
    { signal: options.signal }
  );
  return data;
}

// A null or blank label clears it.
export async function setReportLabel(
  token: string,
  teamSlug: string,
  projectSlug: string,
  input: {
    portal?: string;
    kind: LabelKind;
    raw: string;
    label: string | null;
  }
): Promise<void> {
  await apiFetch(`${base(teamSlug, projectSlug)}/labels`, token, {
    method: 'PUT',
    body: JSON.stringify(input)
  });
}

export async function getRetainedReports(
  token: string,
  teamSlug: string,
  projectSlug: string,
  options: { portalId?: string; templateId?: string; signal?: AbortSignal } = {}
): Promise<RetainedReports> {
  const search = new URLSearchParams();
  if (options.portalId) {
    search.set('portal', options.portalId);
  }
  if (options.templateId) {
    search.set('template', options.templateId);
  }
  const query = search.toString();
  const params = query ? `?${query}` : '';
  const { data } = await apiFetch<{ data: RetainedReports }>(
    `${base(teamSlug, projectSlug)}/retained${params}`,
    token,
    { signal: options.signal }
  );
  return data;
}

// Public: anyone holding a PDF can check it.
export async function verifyReportPdf(hash: string): Promise<VerifyResult> {
  const res = await fetch(`${API_BASE}/reports/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hash })
  });
  if (res.status === 429) {
    throw new Error('Too many checks. Try again in a minute.');
  }
  if (!res.ok) {
    throw new Error("Couldn't check the file. Please try again.");
  }
  const { data } = (await res.json()) as { data: VerifyResult };
  return data;
}

export async function getReportFileDownloadUrl(
  token: string,
  teamSlug: string,
  projectSlug: string,
  reportId: string,
  fileId: string
): Promise<string> {
  const { data } = await apiFetch<{ data: { url: string } }>(
    `${base(teamSlug, projectSlug)}/${reportId}/files/${fileId}/download`,
    token
  );
  return data.url;
}

// --- A portal's Reports tab, through the portal-scoped routes ---

function portalBase(teamSlug: string, portalSlug: string) {
  return `${portalApiPath(teamSlug, portalSlug)}/reports`;
}

export async function getPortalReports(
  token: string,
  teamSlug: string,
  portalSlug: string,
  signal?: AbortSignal
): Promise<PortalReportList> {
  const { data } = await apiFetch<{ data: PortalReportList }>(
    portalBase(teamSlug, portalSlug),
    token,
    { signal }
  );
  return data;
}

export async function getPortalReport(
  token: string,
  teamSlug: string,
  portalSlug: string,
  reportId: string,
  signal?: AbortSignal
): Promise<PortalReportDetail> {
  const { data } = await apiFetch<{ data: PortalReportDetail }>(
    `${portalBase(teamSlug, portalSlug)}/${reportId}`,
    token,
    { signal }
  );
  return data;
}

export async function getPortalReportDownloadUrl(
  token: string,
  teamSlug: string,
  portalSlug: string,
  reportId: string
): Promise<string> {
  const { data } = await apiFetch<{ data: { url: string } }>(
    `${portalBase(teamSlug, portalSlug)}/${reportId}/download`,
    token
  );
  return data.url;
}

export async function getPortalReportFileDownloadUrl(
  token: string,
  teamSlug: string,
  portalSlug: string,
  reportId: string,
  fileId: string
): Promise<string> {
  const { data } = await apiFetch<{ data: { url: string } }>(
    `${portalBase(teamSlug, portalSlug)}/${reportId}/files/${fileId}/download`,
    token
  );
  return data.url;
}
