// Light or dark is derived from `background` (buildPortalBrandingStyle).
export type PortalBrandingFields = {
  logo?: string | null;
  background?: string | null;
  card?: string | null;
  accent?: string | null;
};

export type PortalProject = {
  id: string;
  portal: string;
  project: string;
  projectName: string;
  projectSlug: string;
  // Shown instead of the project's own name.
  label: string;
  // <portal>/<slug>/...
  slug: string;
  description: string | null;
  metadataFilter: Record<string, unknown> | null;
  // Visible regardless of the filter.
  sharedWorkflows: string[];
  dateCreated: string;
  dateUpdated: string;
};

export type Portal = {
  id: string;
  team: string;
  name: string;
  slug: string;
  description: string | null;
  branding: PortalBrandingFields | null;
  projects: PortalProject[];
  memberCount?: number;
  invitationCount?: number;
  dateCreated: string;
  dateUpdated: string;
  // On the host the portal is served from.
  url: string;
};

export type ProjectMember = {
  id: string;
  user: string;
  userName: string;
  userEmail: string;
  portal: string;
  dateCreated: string;
};

export type ProjectInvitation = {
  id: string;
  email: string;
  token: string;
  portal: string;
  inviterName: string;
  dateCreated: string;
  dateExpires: string;
};

export type PortalBranding = PortalBrandingFields & {
  title: string | null;
  description: string | null;
};

// Never exposes the project's own name or slug.
export type PortalProjectSummary = {
  slug: string;
  label: string;
  description: string | null;
};

export type ProjectMembership = {
  id: string;
  portalId: string;
  portalName: string;
  teamName: string;
  teamSlug: string;
  portalSlug: string;
  // On the host the portal is served from.
  portalUrl: string;
  branding: PortalBranding;
};
