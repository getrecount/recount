import { apiFetch } from './client';
import type {
  Portal,
  PortalBrandingFields,
  PortalProject
} from '@/types/projectMember';

export type PortalParams = {
  name: string;
  description?: string | null;
  branding?: PortalBrandingFields | null;
};

export type PortalProjectParams = {
  label?: string | null;
  description?: string | null;
  metadataFilter?: Record<string, unknown> | null;
  // Visible regardless of the filter.
  sharedWorkflows?: string[];
};

// undefined/null leaves branding.logo as sent in params.
export type PortalLogoFile = File | null | undefined;

// Logos upload only on save, never on selection, so an abandoned form can't
// orphan an asset.
function buildPortalFormData(
  params: PortalParams | Partial<PortalParams>,
  logoFile?: PortalLogoFile
): FormData {
  const formData = new FormData();
  formData.append('data', JSON.stringify(params));
  if (logoFile) {
    formData.append('logo', logoFile);
  }
  return formData;
}

const teamPortals = (teamSlug: string) => `/teams/${teamSlug}/portals`;

export async function getPortals(
  token: string,
  teamSlug: string,
  signal?: AbortSignal
): Promise<Portal[]> {
  const { data } = await apiFetch<{ data: Portal[] }>(
    teamPortals(teamSlug),
    token,
    { signal }
  );
  return data;
}

export async function createPortal(
  token: string,
  teamSlug: string,
  params: PortalParams,
  logoFile?: PortalLogoFile
): Promise<Portal> {
  const { data } = await apiFetch<{ data: Portal }>(
    teamPortals(teamSlug),
    token,
    { method: 'POST', body: buildPortalFormData(params, logoFile) }
  );
  return data;
}

export async function updatePortal(
  token: string,
  teamSlug: string,
  portalId: string,
  params: Partial<PortalParams>,
  logoFile?: PortalLogoFile
): Promise<Portal> {
  const { data } = await apiFetch<{ data: Portal }>(
    `${teamPortals(teamSlug)}/${portalId}`,
    token,
    { method: 'PATCH', body: buildPortalFormData(params, logoFile) }
  );
  return data;
}

export async function deletePortal(
  token: string,
  teamSlug: string,
  portalId: string
): Promise<void> {
  await apiFetch(`${teamPortals(teamSlug)}/${portalId}`, token, {
    method: 'DELETE'
  });
}

export async function addPortalProject(
  token: string,
  teamSlug: string,
  portalId: string,
  params: PortalProjectParams & { projectId: string }
): Promise<PortalProject> {
  const { data } = await apiFetch<{ data: PortalProject }>(
    `${teamPortals(teamSlug)}/${portalId}/projects`,
    token,
    { method: 'POST', body: JSON.stringify(params) }
  );
  return data;
}

export async function updatePortalProject(
  token: string,
  teamSlug: string,
  portalId: string,
  portalProjectId: string,
  params: PortalProjectParams
): Promise<PortalProject> {
  const { data } = await apiFetch<{ data: PortalProject }>(
    `${teamPortals(teamSlug)}/${portalId}/projects/${portalProjectId}`,
    token,
    { method: 'PATCH', body: JSON.stringify(params) }
  );
  return data;
}

export async function removePortalProject(
  token: string,
  teamSlug: string,
  portalId: string,
  portalProjectId: string
): Promise<void> {
  await apiFetch(
    `${teamPortals(teamSlug)}/${portalId}/projects/${portalProjectId}`,
    token,
    { method: 'DELETE' }
  );
}
