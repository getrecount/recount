import {
  apiFetch,
  API_BASE,
  ApiError,
  portalApiPath,
  projectApiPath,
  teamApiPath
} from './client';
import type { Project, ProjectActivity } from '@/types/project';
import type {
  PortalBranding,
  PortalProjectSummary
} from '@/types/projectMember';
import type { PortalOverview, PortalStatus } from '@/types/portalOverview';

export async function getPortalBranding(
  token: string,
  teamSlug: string,
  portalSlug: string,
  signal?: AbortSignal
): Promise<PortalBranding & { projects: PortalProjectSummary[] }> {
  const { data } = await apiFetch<{
    data: PortalBranding & { projects: PortalProjectSummary[] };
  }>(`${portalApiPath(teamSlug, portalSlug)}/portal-branding`, token, {
    signal
  });
  return data;
}

// The landing page for a multi-project portal.
export async function getPortalOverview(
  token: string,
  teamSlug: string,
  portalSlug: string,
  signal?: AbortSignal
): Promise<PortalOverview> {
  const { data } = await apiFetch<{ data: PortalOverview }>(
    `${portalApiPath(teamSlug, portalSlug)}/overview`,
    token,
    { signal }
  );
  return data;
}

// Unauthenticated, so the sign-in screen can show the portal's branding.
export async function getPublicPortalBranding(
  teamSlug: string,
  portalSlug: string,
  signal?: AbortSignal
): Promise<PortalBranding> {
  const res = await fetch(
    `${API_BASE}${portalApiPath(teamSlug, portalSlug)}/public-branding`,
    { signal }
  );
  if (!res.ok) {
    throw new ApiError(res.status);
  }
  const { data } = (await res.json()) as { data: PortalBranding };
  return data;
}

export async function getProjects(
  token: string,
  teamSlug: string,
  signal?: AbortSignal
): Promise<Project[]> {
  const { data } = await apiFetch<{ data: Project[] }>(
    `${teamApiPath(teamSlug)}/projects`,
    token,
    { signal }
  );
  return data;
}

export async function getProjectActivity(
  token: string,
  teamSlug: string,
  signal?: AbortSignal
): Promise<ProjectActivity[]> {
  const { data } = await apiFetch<{ data: ProjectActivity[] }>(
    `/teams/${teamSlug}/project-activity`,
    token,
    { signal }
  );
  return data;
}

// With `portalSlug`, fetches through the portal's routes, using its label.
export async function getProject(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal,
  portalSlug?: string
): Promise<Project> {
  const { data } = await apiFetch<{ data: Project }>(
    portalSlug
      ? portalApiPath(teamSlug, portalSlug)
      : projectApiPath(teamSlug, projectSlug),
    token,
    { signal }
  );
  return data;
}

export async function getPortalStatus(
  token: string,
  teamSlug: string,
  portalSlug: string,
  signal?: AbortSignal
): Promise<PortalStatus> {
  const { data } = await apiFetch<{ data: PortalStatus }>(
    `${portalApiPath(teamSlug, portalSlug)}/status`,
    token,
    { signal }
  );
  return data;
}

export async function updateProject(
  token: string,
  teamSlug: string,
  projectSlug: string,
  name: string,
  timezone: string
): Promise<Project> {
  const { data } = await apiFetch<{ data: Project }>(
    projectApiPath(teamSlug, projectSlug),
    token,
    { method: 'PATCH', body: JSON.stringify({ name, timezone }) }
  );
  return data;
}

export async function deleteProject(
  token: string,
  teamSlug: string,
  projectSlug: string
): Promise<void> {
  await apiFetch(projectApiPath(teamSlug, projectSlug), token, {
    method: 'DELETE'
  });
}

export async function createProject(
  token: string,
  teamSlug: string,
  name: string,
  timezone: string
): Promise<Project> {
  const { data } = await apiFetch<{ data: Project }>(
    `${teamApiPath(teamSlug)}/projects`,
    token,
    { method: 'POST', body: JSON.stringify({ name, timezone }) }
  );
  return data;
}
