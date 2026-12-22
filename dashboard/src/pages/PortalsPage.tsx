import { useEffect, useRef, useState } from 'react';
import { useForm, useFieldArray } from 'react-hook-form';
import { useAuth } from '@/auth';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';

import Badge from '@/components/Badge';
import PortalBrandMark from '@/components/PortalBrandMark';
import { buildPortalBrandingStyle } from '@/contexts/PortalBrandingContext';
import Button, { buttonClassName } from '@/components/Button';
import PortalDetailSection, {
  SectionEmpty
} from '@/components/portals/PortalDetailSection';
import PortalSummary from '@/components/portals/PortalSummary';
import PortalsTable from '@/components/portals/PortalsTable';
import SettingsSection from '@/components/SettingsSection';
import PageHeader, {
  PageBody,
  PageHeaderButton
} from '@/components/PageHeader';
import EmptyState from '@/components/EmptyState';
import DeleteModal from '@/components/DeleteModal';
import SharedViewsSection from '@/components/records/SharedViewsSection';
import PortalApiKeysSection from '@/components/portal/PortalApiKeysSection';
import { useRecordsFeature } from '@/hooks/useRecordsFeature';
import RetainedReportsNotice from '@/components/reports/RetainedReportsNotice';
import FormField from '@/components/FormField';
import Modal from '@/components/Modal';
import Table, { type Column } from '@/components/Table';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import { INVALID_EMAIL, isEmail } from '@/utils/email';
import { formatRelativeTime } from '@/utils/format';
import {
  getPortalMembers,
  removePortalMember,
  getPortalInvitations,
  invitePortalMember,
  revokePortalInvitation
} from '@/api/projectMembers';
import {
  addPortalProject,
  createPortal,
  deletePortal,
  getPortals,
  removePortalProject,
  updatePortal,
  updatePortalProject
} from '@/api/portals';
import { getProjects } from '@/api/projects';
import { getTraceFilterKeys } from '@/api/traces';
import { useEntitlements } from '@/hooks/useTeamQueries';
import UnavailableLink from '@/components/UnavailableLink';
import { queryKeys } from '@/api/queryKeys';
import { ApiError } from '@/api/client';
import { portalLogoUrl } from '@/config';
import { useTeam } from '@/contexts/TeamContext';
import type {
  Portal,
  PortalBrandingFields,
  PortalProject,
  ProjectMember,
  ProjectInvitation
} from '@/types/projectMember';
import Select from '@/components/Select';
import { fieldClassName, fieldShellClassName } from '@/components/fieldStyles';

type MetaFilterPair = { key: string; value: string };
type PortalFields = {
  name: string;
  description: string;
  logo: string | null;
  background: string;
  card: string;
  accent: string;
};
type LinkFields = {
  projectId: string;
  label: string;
  description: string;
  metaFilters: MetaFilterPair[];
  // Comma-separated workflow names, shared regardless of the filter.
  sharedWorkflows: string;
};
type InviteFields = { email: string };

const emptyPortalFields: PortalFields = {
  name: '',
  description: '',
  logo: null,
  background: '',
  card: '',
  accent: ''
};

const emptyLinkFields: LinkFields = {
  projectId: '',
  label: '',
  description: '',
  metaFilters: [],
  sharedWorkflows: ''
};

const BRANDING_COLOR_FIELDS = [
  ['Background', 'background', 'The page behind everything'],
  ['Card', 'card', 'Tables and panels'],
  ['Accent', 'accent', 'Current tab, links, highlights']
] as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// A half-typed hex color counts as none.
function colorOrNull(value: string): string | null {
  const trimmed = value.trim();
  return HEX_COLOR.test(trimmed) ? trimmed : null;
}

function fieldsToBranding(
  fields: Pick<PortalFields, 'logo' | 'background' | 'card' | 'accent'>
): PortalBrandingFields | null {
  const branding: PortalBrandingFields = {
    logo: fields.logo,
    background: colorOrNull(fields.background),
    card: colorOrNull(fields.card),
    accent: colorOrNull(fields.accent)
  };
  const isEmpty = Object.values(branding).every((value) => value === null);
  return isEmpty ? null : branding;
}

function portalToFields(portal: Portal): PortalFields {
  const branding = portal.branding;
  return {
    name: portal.name,
    description: portal.description ?? '',
    logo: branding?.logo ?? null,
    background: branding?.background ?? '',
    card: branding?.card ?? '',
    accent: branding?.accent ?? ''
  };
}

function linkToFields(link: PortalProject): LinkFields {
  return {
    projectId: link.project,
    label: link.label,
    description: link.description ?? '',
    metaFilters: link.metadataFilter
      ? Object.entries(link.metadataFilter).map(([key, value]) => ({
          key,
          value: String(value)
        }))
      : [],
    sharedWorkflows: (link.sharedWorkflows ?? []).join(', ')
  };
}

function filterSummary(link: PortalProject): string {
  const filters = Object.entries(link.metadataFilter ?? {});
  return filters.length === 0
    ? 'All traces'
    : filters.map(([k, v]) => `${k}: ${String(v)}`).join(', ');
}

function BrandingColorField({
  label,
  hint,
  id,
  value,
  onChange
}: {
  label: string;
  hint: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const isSet = HEX_COLOR.test(value.trim());
  return (
    <div className="min-w-0">
      <label
        htmlFor={id}
        className="block text-xs font-medium text-text-secondary"
      >
        {label}
      </label>
      <p className="mb-1.5 truncate text-[11px] text-text-muted">{hint}</p>
      <div
        className={fieldShellClassName(
          'flex items-center gap-1.5 rounded-control py-1 pl-1 pr-2'
        )}
      >
        <input
          type="color"
          value={isSet ? value.trim() : '#ffffff'}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label} color`}
          className="size-6 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded [&::-webkit-color-swatch]:border-0"
        />
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Default"
          spellCheck={false}
          className="w-full min-w-0 bg-transparent font-mono text-xs text-text-primary placeholder:font-sans placeholder:text-text-muted focus:outline-none"
        />
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label={`Reset ${label.toLowerCase()} to default`}
            className="shrink-0 text-text-muted hover:text-text-primary"
          >
            <X size={12} />
          </button>
        )}
      </div>
    </div>
  );
}

// Uses the real portal's buildPortalBrandingStyle, so it matches what visitors get.
function PortalBrandingPreview({
  branding,
  logoUrl,
  title
}: {
  branding: PortalBrandingFields | null;
  logoUrl: string | null;
  title: string;
}) {
  const { brandMode, style } = buildPortalBrandingStyle(branding);
  return (
    <div
      aria-hidden
      className={`${brandMode} flex overflow-hidden rounded-surface border border-border bg-bg-base`}
      style={style}
    >
      <div className="flex w-32 shrink-0 flex-col gap-2.5 border-r border-border bg-bg-surface p-2.5">
        <div className="pointer-events-none h-6 origin-left scale-[0.7]">
          <PortalBrandMark
            logo={logoUrl}
            title={title || 'Your portal'}
            accent={branding?.accent}
          />
        </div>
        <div className="flex flex-col gap-0.5 text-[10px]">
          <span className="rounded bg-text-primary/[0.06] px-1.5 py-1 font-semibold text-text-primary">
            Traces
          </span>
          <span className="px-1.5 py-1 text-text-secondary">Summaries</span>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-2.5">
        <div className="rounded-control border border-border bg-bg-surface px-2.5 py-2">
          <p className="text-[11px] font-semibold text-text-primary">
            Everything is running normally.
          </p>
          <p className="text-[9px] text-text-secondary">
            Nothing failed or warned today.
          </p>
        </div>
        <div className="grid grid-cols-2 rounded-control border border-border bg-bg-surface">
          {[
            ['Runs', '1,284'],
            ['Went through', '99.8%']
          ].map(([label, value], i) => (
            <div
              key={label}
              className={`px-2.5 py-1.5 ${i ? 'border-l border-border' : ''}`}
            >
              <p className="text-[9px] text-text-secondary">{label}</p>
              <p className="text-sm font-semibold text-text-primary">{value}</p>
            </div>
          ))}
        </div>
        <div className="flex h-8 items-end gap-[3px]">
          {[60, 72, 55, 80, 66, 40, 90].map((h, i) => (
            <span
              key={i}
              className="flex-1 rounded-[2px] bg-accent"
              style={{ height: `${h}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function PortalProjectRow({
  link,
  onEdit,
  onRemove,
  children
}: {
  link: PortalProject;
  onEdit: () => void;
  onRemove: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-surface border border-border bg-bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-text-primary">{link.label}</p>
          <p className="mt-0.5 text-sm text-text-muted">
            {link.description ? `${link.description} · ` : ''}
            Project {link.projectName}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={onEdit}
            aria-label={`Edit ${link.label}`}
            className="rounded-control p-1.5 text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
          >
            <Pencil size={14} />
          </button>
          <button
            onClick={onRemove}
            aria-label={`Remove ${link.label}`}
            className="rounded-control p-1.5 text-text-muted transition-colors hover:bg-bg-elevated hover:text-danger"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1">
        <Badge label={filterSummary(link)} variant="neutral" />
        {(link.sharedWorkflows ?? []).map((w) => (
          <Badge key={`wf-${w}`} label={`Shared: ${w}`} variant="neutral" />
        ))}
      </div>
      {children}
    </div>
  );
}

export default function PortalsPage() {
  const { teamId } = useParams({ strict: false }) as { teamId?: string };
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const { myRole, myRoleLoading, activeTeam } = useTeam();
  const queryClient = useQueryClient();
  const records = useRecordsFeature();

  const [selectedPortalId, setSelectedPortalId] = useState<string | null>(null);
  const [portalModal, setPortalModal] = useState<
    { mode: 'create' } | { mode: 'edit'; portal: Portal } | null
  >(null);
  const [savingPortal, setSavingPortal] = useState(false);
  const [savePortalError, setSavePortalError] = useState<string | null>(null);
  const [deletePortalTarget, setDeletePortalTarget] = useState<Portal | null>(
    null
  );
  const [linkModal, setLinkModal] = useState<
    { mode: 'create' } | { mode: 'edit'; link: PortalProject } | null
  >(null);
  const [savingLink, setSavingLink] = useState(false);
  const [saveLinkError, setSaveLinkError] = useState<string | null>(null);
  const [removeLinkTarget, setRemoveLinkTarget] =
    useState<PortalProject | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [removeMemberTarget, setRemoveMemberTarget] =
    useState<ProjectMember | null>(null);
  const [revokeInviteTarget, setRevokeInviteTarget] =
    useState<ProjectInvitation | null>(null);

  const portalForm = useForm<PortalFields>({
    defaultValues: emptyPortalFields
  });
  const linkForm = useForm<LinkFields>({ defaultValues: emptyLinkFields });
  const {
    fields: metaFields,
    append: appendMeta,
    remove: removeMeta,
    replace: replaceMeta
  } = useFieldArray({ control: linkForm.control, name: 'metaFilters' });

  // Uploaded only with the save request, so an abandoned form orphans nothing.
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null);

  // The form holds the hash; this is the <img src>: a blob: URL for a new
  // file, or the saved logo's URL.
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);

  function clearPendingLogoFile() {
    if (pendingLogoFile && logoPreviewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(logoPreviewUrl);
    }
    setPendingLogoFile(null);
  }

  // For the unmount cleanup: navigating away skips the modal's close handlers,
  // which would leak the blob: URL.
  const logoPreviewUrlRef = useRef(logoPreviewUrl);
  logoPreviewUrlRef.current = logoPreviewUrl;

  useEffect(() => {
    return () => {
      const url = logoPreviewUrlRef.current;
      if (url?.startsWith('blob:')) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  function handleLogoChange(file: File | undefined) {
    if (!file) {
      return;
    }
    if (logoPreviewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(logoPreviewUrl);
    }
    setPendingLogoFile(file);
    setLogoPreviewUrl(URL.createObjectURL(file));
  }

  function handleLogoRemove() {
    if (logoPreviewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(logoPreviewUrl);
    }
    setPendingLogoFile(null);
    setLogoPreviewUrl(null);
    portalForm.setValue('logo', null, { shouldDirty: true });
  }

  const inviteForm = useForm<InviteFields>({ defaultValues: { email: '' } });

  async function token(): Promise<string> {
    const t = await getToken();
    if (!t) {
      throw new Error('Not authenticated');
    }
    return t;
  }

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects(teamId!),
    queryFn: async ({ signal }) => getProjects(await token(), teamId!, signal),
    enabled: !!teamId
  });
  const projects = projectsQuery.data ?? [];

  const linkProjectId = linkForm.watch('projectId');
  const linkProject = projects.find((p) => p.id === linkProjectId);
  const filterKeysQuery = useQuery({
    queryKey: queryKeys.traceFilterKeys(
      teamId!,
      linkProject?.slug ?? '',
      undefined,
      false
    ),
    queryFn: async ({ signal }) =>
      getTraceFilterKeys(
        await token(),
        teamId!,
        linkProject!.slug,
        false,
        undefined,
        signal
      ),
    enabled: !!teamId && !!linkProject && !!linkModal
  });
  const filterKeys = filterKeysQuery.data ?? [];

  const entitlements = useEntitlements().data;
  // The API enforces the limit too.
  const atPortalLimit =
    !!entitlements &&
    entitlements.maxPortals !== null &&
    entitlements.usage.portals >= entitlements.maxPortals;
  const [portalLimitOpen, setPortalLimitOpen] = useState(false);

  const portalsQuery = useQuery({
    queryKey: queryKeys.portals(teamId!),
    queryFn: async ({ signal }) => getPortals(await token(), teamId!, signal),
    enabled: !!teamId
  });

  const membersQuery = useQuery({
    queryKey: queryKeys.portalMembers(teamId!, selectedPortalId!),
    queryFn: async ({ signal }) =>
      getPortalMembers(await token(), teamId!, selectedPortalId!, signal),
    enabled: !!teamId && !!selectedPortalId
  });

  const invitationsQuery = useQuery({
    queryKey: queryKeys.portalInvitations(teamId!, selectedPortalId!),
    queryFn: async ({ signal }) =>
      getPortalInvitations(await token(), teamId!, selectedPortalId!, signal),
    enabled: !!teamId && !!selectedPortalId
  });

  useEffect(() => {
    if (
      activeTeam &&
      !myRoleLoading &&
      myRole !== 'owner' &&
      myRole !== 'admin'
    ) {
      navigate({ to: '/$teamId', params: { teamId: teamId! }, replace: true });
    }
  }, [activeTeam, myRole, myRoleLoading, navigate, teamId]);

  const showSkeleton = useMinLoadingTime(
    portalsQuery.isPending || myRoleLoading || !activeTeam
  );

  const portals = portalsQuery.data ?? [];
  const members = membersQuery.data ?? [];
  const invitations = invitationsQuery.data ?? [];
  const selectedPortal = portals.find((p) => p.id === selectedPortalId) ?? null;

  function setPortal(portal: Portal) {
    queryClient.setQueryData(
      queryKeys.portals(teamId!),
      (prev: Portal[] | undefined) =>
        (prev ?? []).some((p) => p.id === portal.id)
          ? (prev ?? []).map((p) =>
              p.id === portal.id ? { ...p, ...portal } : p
            )
          : [...(prev ?? []), portal]
    );
  }

  function refreshPortals() {
    queryClient.invalidateQueries({ queryKey: queryKeys.portals(teamId!) });
  }

  function logoUrlOf(portal: Portal): string | null {
    return portal.branding?.logo
      ? portalLogoUrl(activeTeam!.slug, portal.branding.logo)
      : null;
  }

  function openCreatePortal() {
    if (atPortalLimit) {
      setPortalLimitOpen(true);
      return;
    }
    clearPendingLogoFile();
    portalForm.reset(emptyPortalFields);
    setLogoPreviewUrl(null);
    setSavePortalError(null);
    setPortalModal({ mode: 'create' });
  }

  function openEditPortal(portal: Portal) {
    clearPendingLogoFile();
    portalForm.reset(portalToFields(portal));
    setLogoPreviewUrl(logoUrlOf(portal));
    setSavePortalError(null);
    setPortalModal({ mode: 'edit', portal });
  }

  const onSubmitPortal = portalForm.handleSubmit(async (data) => {
    const badColor = BRANDING_COLOR_FIELDS.find(
      ([, field]) => data[field].trim() && !colorOrNull(data[field])
    );
    if (badColor) {
      setSavePortalError(
        `${badColor[0]} must be a hex color like #1a2b3c, or left empty.`
      );
      return;
    }
    if (!portalModal) {
      return;
    }
    setSavingPortal(true);
    setSavePortalError(null);
    try {
      const params = {
        name: data.name.trim(),
        description: data.description.trim() || null,
        branding: fieldsToBranding(data)
      };

      if (portalModal.mode === 'create') {
        const portal = await createPortal(
          await token(),
          teamId!,
          params,
          pendingLogoFile
        );
        setPortal(portal);
        queryClient.invalidateQueries({
          queryKey: queryKeys.entitlements(teamId!)
        });
        clearPendingLogoFile();
        setPortalModal(null);
        setSelectedPortalId(portal.id);
        return;
      }

      const portal = await updatePortal(
        await token(),
        teamId!,
        portalModal.portal.id,
        params,
        pendingLogoFile
      );
      setPortal(portal);
      clearPendingLogoFile();
      setPortalModal(null);
    } catch (err) {
      setSavePortalError(
        err instanceof ApiError
          ? err.message
          : 'Failed to save. Please try again.'
      );
    } finally {
      setSavingPortal(false);
    }
  });

  function closePortalModal() {
    clearPendingLogoFile();
    setPortalModal(null);
  }

  const handleDeletePortal = async (portal: Portal) => {
    await deletePortal(await token(), teamId!, portal.id);
    queryClient.setQueryData(
      queryKeys.portals(teamId!),
      (prev: Portal[] | undefined) =>
        (prev ?? []).filter((p) => p.id !== portal.id)
    );
    queryClient.invalidateQueries({
      queryKey: queryKeys.entitlements(teamId!)
    });
    setDeletePortalTarget(null);
    if (selectedPortalId === portal.id) {
      setSelectedPortalId(null);
    }
  };

  function openAddLink() {
    linkForm.reset(emptyLinkFields);
    replaceMeta([]);
    setSaveLinkError(null);
    setLinkModal({ mode: 'create' });
  }

  function openEditLink(link: PortalProject) {
    const fields = linkToFields(link);
    linkForm.reset(fields);
    replaceMeta(fields.metaFilters);
    setSaveLinkError(null);
    setLinkModal({ mode: 'edit', link });
  }

  const onSubmitLink = linkForm.handleSubmit(async (data) => {
    if (!linkModal || !selectedPortal) {
      return;
    }
    if (linkModal.mode === 'create' && !data.projectId) {
      setSaveLinkError('Choose a project to show.');
      return;
    }
    setSavingLink(true);
    setSaveLinkError(null);
    const filters = data.metaFilters
      .filter((f) => f.key)
      .map((f) => [f.key, f.value] as const);
    try {
      const params = {
        label: data.label.trim() || null,
        description: data.description.trim() || null,
        metadataFilter: filters.length > 0 ? Object.fromEntries(filters) : null,
        sharedWorkflows: [
          ...new Set(
            data.sharedWorkflows
              .split(',')
              .map((w) => w.trim())
              .filter(Boolean)
          )
        ]
      };
      if (linkModal.mode === 'create') {
        await addPortalProject(await token(), teamId!, selectedPortal.id, {
          ...params,
          projectId: data.projectId
        });
      } else {
        await updatePortalProject(
          await token(),
          teamId!,
          selectedPortal.id,
          linkModal.link.id,
          { ...params, label: params.label ?? linkModal.link.label }
        );
      }
      refreshPortals();
      setLinkModal(null);
    } catch (err) {
      setSaveLinkError(
        err instanceof ApiError
          ? err.message
          : 'Failed to save. Please try again.'
      );
    } finally {
      setSavingLink(false);
    }
  });

  const handleRemoveLink = async (link: PortalProject) => {
    await removePortalProject(await token(), teamId!, link.portal, link.id);
    refreshPortals();
    setRemoveLinkTarget(null);
  };

  const onSubmitInvite = inviteForm.handleSubmit(async (data) => {
    if (!selectedPortal) {
      return;
    }
    setInviting(true);
    setInviteError(null);
    try {
      const invitation = await invitePortalMember(
        await token(),
        teamId!,
        selectedPortal.id,
        { email: data.email.trim() }
      );
      // Re-inviting renews the pending invitation (same id).
      queryClient.setQueryData(
        queryKeys.portalInvitations(teamId!, selectedPortal.id),
        (prev: ProjectInvitation[] | undefined) => [
          ...(prev ?? []).filter((i) => i.id !== invitation.id),
          invitation
        ]
      );
      refreshPortals();
      setInviteModalOpen(false);
      inviteForm.reset();
    } catch (err) {
      setInviteError(
        err instanceof ApiError
          ? err.message
          : "The invitation couldn't be sent. Please try again."
      );
    } finally {
      setInviting(false);
    }
  });

  const handleRemoveMember = async (member: ProjectMember) => {
    await removePortalMember(await token(), teamId!, member.portal, member.id);
    queryClient.setQueryData(
      queryKeys.portalMembers(teamId!, member.portal),
      (prev: ProjectMember[] | undefined) =>
        (prev ?? []).filter((m) => m.id !== member.id)
    );
    refreshPortals();
    setRemoveMemberTarget(null);
  };

  const handleRevokeInvite = async (invitation: ProjectInvitation) => {
    await revokePortalInvitation(
      await token(),
      teamId!,
      invitation.portal,
      invitation.id
    );
    queryClient.setQueryData(
      queryKeys.portalInvitations(teamId!, invitation.portal),
      (prev: ProjectInvitation[] | undefined) =>
        (prev ?? []).filter((i) => i.id !== invitation.id)
    );
    refreshPortals();
    setRevokeInviteTarget(null);
  };

  const maxPortals = entitlements?.maxPortals ?? 0;
  const portalLimitEl = (
    <Modal
      open={portalLimitOpen}
      onClose={() => setPortalLimitOpen(false)}
      title={
        maxPortals === 0
          ? "Your team can't have client portals"
          : `Your team can have up to ${maxPortals} client portal${maxPortals === 1 ? '' : 's'}`
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => setPortalLimitOpen(false)}>
            Close
          </Button>
          {activeTeam && (
            <UnavailableLink
              teamSlug={activeTeam.slug}
              onClick={() => setPortalLimitOpen(false)}
            />
          )}
        </>
      }
    />
  );

  const portalModalEl = (
    <Modal
      open={!!portalModal}
      size="lg"
      onClose={closePortalModal}
      title={portalModal?.mode === 'edit' ? 'Edit portal' : 'New portal'}
      description="One branded place for a client: you choose which of your projects it shows."
      footer={
        <>
          <Button variant="secondary" onClick={closePortalModal}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={savingPortal}
            onClick={onSubmitPortal}
          >
            {portalModal?.mode === 'edit' ? 'Save changes' : 'Create portal'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {savePortalError && (
          <p className="text-sm text-danger">{savePortalError}</p>
        )}
        <FormField
          id="portal-name"
          label="Title"
          placeholder="Acme Auditors"
          error={portalForm.formState.errors.name?.message}
          {...portalForm.register('name', { required: 'Title is required' })}
        />
        <FormField
          id="portal-description"
          label="Description"
          placeholder="Read-only access for the Acme audit team"
          {...portalForm.register('description')}
        />

        <div className="border-t border-border pt-4">
          <p className="text-sm font-medium text-text-secondary">Branding</p>
          <p className="mt-0.5 text-xs text-text-muted">
            One look for everyone who opens the portal. Leave a color empty for
            the default.
          </p>

          <div className="mt-4 flex items-center gap-3">
            <div className="flex h-12 w-28 shrink-0 items-center justify-center overflow-hidden rounded-control border border-dashed border-border-strong bg-bg-elevated">
              {logoPreviewUrl ? (
                <img
                  src={logoPreviewUrl}
                  alt="Logo"
                  className="max-h-9 max-w-24 object-contain"
                />
              ) : (
                <span className="text-[11px] text-text-muted">No logo</span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-3">
                <label className="flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-bg-elevated px-2.5 py-1.5 text-xs font-medium text-text-primary transition-colors hover:bg-bg-overlay">
                  <Upload size={12} />
                  {logoPreviewUrl ? 'Replace logo' : 'Upload logo'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={(e) => {
                      handleLogoChange(e.target.files?.[0]);
                      // So re-selecting the same file still fires onChange.
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
                {logoPreviewUrl && (
                  <button
                    type="button"
                    onClick={handleLogoRemove}
                    className="text-xs text-text-muted hover:text-danger"
                  >
                    Remove
                  </button>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-text-muted">
                PNG, JPEG or WEBP up to 1024px, or SVG. A wide logo with a
                transparent background works best. Without one, the title is
                shown.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {BRANDING_COLOR_FIELDS.map(([label, field, hint]) => (
              <BrandingColorField
                key={field}
                id={`portal-${field}`}
                label={label}
                hint={hint}
                value={portalForm.watch(field)}
                onChange={(value) =>
                  portalForm.setValue(field, value, { shouldDirty: true })
                }
              />
            ))}
          </div>

          <p className="mb-1.5 mt-4 text-xs font-medium text-text-secondary">
            Preview
          </p>
          <PortalBrandingPreview
            branding={fieldsToBranding({
              logo: null,
              background: portalForm.watch('background'),
              card: portalForm.watch('card'),
              accent: portalForm.watch('accent')
            })}
            logoUrl={logoPreviewUrl}
            title={portalForm.watch('name')}
          />
        </div>
      </div>
    </Modal>
  );

  const available = projects.filter(
    (p) => !selectedPortal?.projects.some((link) => link.project === p.id)
  );
  const linkModalEl = (
    <Modal
      open={!!linkModal}
      onClose={() => setLinkModal(null)}
      title={
        linkModal?.mode === 'edit'
          ? `Edit ${linkModal.link.label}`
          : 'Add a project'
      }
      description="Its users see it under the name you give it here, never the project's own."
      footer={
        <>
          <Button variant="secondary" onClick={() => setLinkModal(null)}>
            Cancel
          </Button>
          <Button variant="primary" loading={savingLink} onClick={onSubmitLink}>
            {linkModal?.mode === 'edit' ? 'Save changes' : 'Add project'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {saveLinkError && (
          <p className="text-sm text-danger">{saveLinkError}</p>
        )}
        {linkModal?.mode === 'create' ? (
          <div>
            <label
              htmlFor="link-project"
              className="mb-1.5 block text-sm font-medium text-text-secondary"
            >
              Project
            </label>
            <Select
              id="link-project"
              size="md"
              className="w-full"
              {...linkForm.register('projectId', {
                onChange: () => replaceMeta([])
              })}
            >
              <option value="">Choose a project…</option>
              {available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            {available.length === 0 && !projectsQuery.isPending && (
              <p className="mt-1.5 text-xs text-text-muted">
                Every project is in this portal already.
              </p>
            )}
          </div>
        ) : (
          linkModal && (
            <p className="text-sm text-text-muted">
              Project{' '}
              <span className="text-text-primary">
                {linkModal.link.projectName}
              </span>
            </p>
          )
        )}
        <FormField
          id="link-label"
          label="Shown as"
          placeholder={linkProject?.name ?? 'Your booking app'}
          {...linkForm.register('label')}
        />
        <FormField
          id="link-description"
          label="Description"
          placeholder="Online bookings, reminders and patient forms"
          {...linkForm.register('description')}
        />

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-sm font-medium text-text-secondary">
              Filter
            </label>
            <button
              type="button"
              onClick={() => appendMeta({ key: '', value: '' })}
              disabled={filterKeys.length === 0}
              className="flex items-center gap-1 text-xs text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus size={11} /> Add filter
            </button>
          </div>
          {linkProject &&
            filterKeys.length === 0 &&
            !filterKeysQuery.isPending && (
              <p className="mb-2 rounded-control bg-warning-muted px-3 py-2 text-xs text-warning">
                No filter keys available yet. Tag your traces to enable
                filtering.
              </p>
            )}
          {metaFields.length === 0 ? (
            <p className="text-xs text-text-muted">
              No filter - the portal's users see all of this project's traces.
            </p>
          ) : (
            <div className="space-y-2">
              {metaFields.map((field, i) => (
                <div key={field.id} className="flex items-center gap-2">
                  <Select
                    {...linkForm.register(`metaFilters.${i}.key`)}
                    size="md"
                    className="w-1/3"
                  >
                    <option value="">Select key…</option>
                    {filterKeys.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </Select>
                  <input
                    placeholder="Value"
                    {...linkForm.register(`metaFilters.${i}.value`)}
                    className={fieldClassName('md', 'flex-1')}
                  />
                  <button
                    type="button"
                    onClick={() => removeMeta(i)}
                    aria-label="Remove filter"
                    className="shrink-0 text-text-muted hover:text-danger"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <FormField
            id="link-shared-workflows"
            label="Shared workflows"
            placeholder="nightly-sync, cache-refresh"
            {...linkForm.register('sharedWorkflows')}
          />
          <p className="mt-1 text-xs text-text-muted">
            Comma-separated. Traces of these workflows are shown to everyone in
            this portal, whatever the filter.
          </p>
        </div>
      </div>
    </Modal>
  );

  const inviteModalEl = (
    <Modal
      open={inviteModalOpen}
      onClose={() => {
        setInviteModalOpen(false);
        inviteForm.reset();
      }}
      title="Invite portal user"
      description={
        selectedPortal
          ? `They'll get read-only access to the "${selectedPortal.name}" portal.`
          : undefined
      }
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setInviteModalOpen(false);
              inviteForm.reset();
            }}
          >
            Cancel
          </Button>
          <Button variant="primary" loading={inviting} onClick={onSubmitInvite}>
            Send invite
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {inviteError && <p className="text-sm text-danger">{inviteError}</p>}
        <FormField
          id="invite-email"
          label="Email"
          type="email"
          placeholder="user@example.com"
          error={inviteForm.formState.errors.email?.message}
          {...inviteForm.register('email', {
            required: 'Email is required',
            validate: (value) => isEmail(value.trim()) || INVALID_EMAIL
          })}
        />
      </div>
    </Modal>
  );

  if (showSkeleton) {
    return (
      <>
        <PageHeader title="Portals" />
        <PageBody>
          <TableSkeleton columns={3} />
        </PageBody>
      </>
    );
  }

  if (selectedPortal) {
    const memberColumns: Column<ProjectMember>[] = [
      {
        key: 'name',
        header: 'Member',
        render: (m) => (
          <div>
            <p className="font-medium text-text-primary">{m.userName}</p>
            <p className="text-xs text-text-muted">{m.userEmail}</p>
          </div>
        )
      },
      {
        key: 'dateCreated',
        header: 'Added',
        render: (m) => formatRelativeTime(m.dateCreated)
      },
      {
        key: 'remove',
        header: '',
        render: (m) => (
          <button
            onClick={() => setRemoveMemberTarget(m)}
            className="text-sm text-danger hover:underline"
          >
            Remove
          </button>
        )
      }
    ];

    const invitationColumns: Column<ProjectInvitation>[] = [
      {
        key: 'email',
        header: 'Email',
        render: (i) => (
          <div>
            <p className="font-medium text-text-primary">{i.email}</p>
            <p className="text-xs text-text-muted">
              Invited by {i.inviterName}
            </p>
          </div>
        )
      },
      {
        key: 'dateExpires',
        header: 'Expires',
        render: (i) => formatRelativeTime(i.dateExpires)
      },
      {
        key: 'revoke',
        header: '',
        render: (i) => (
          <button
            onClick={() => setRevokeInviteTarget(i)}
            className="text-sm text-danger hover:underline"
          >
            Revoke
          </button>
        )
      }
    ];

    return (
      <>
        <PageHeader
          breadcrumbs={[
            { label: 'Portals', onClick: () => setSelectedPortalId(null) },
            { label: selectedPortal.name }
          ]}
          title={selectedPortal.name}
          subtitle={selectedPortal.description ?? undefined}
          actions={
            <>
              <a
                href={selectedPortal.url}
                target="_blank"
                rel="noreferrer"
                className={buttonClassName('secondary')}
              >
                <ExternalLink size={13} /> Open portal
              </a>
              <PageHeaderButton onClick={() => openEditPortal(selectedPortal)}>
                <Pencil size={13} /> Edit
              </PageHeaderButton>
            </>
          }
        />
        <PageBody>
          <PortalSummary
            portal={selectedPortal}
            logoUrl={logoUrlOf(selectedPortal)}
            userCount={
              membersQuery.data?.length ?? selectedPortal.memberCount ?? 0
            }
            pendingCount={
              invitationsQuery.data?.length ??
              selectedPortal.invitationCount ??
              0
            }
          />
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <PortalDetailSection
              title="Projects"
              subtitle="What the portal shows. With more than one, its users land on an overview of them all."
              action={
                <Button variant="secondary" size="sm" onClick={openAddLink}>
                  <Plus size={13} /> Add project
                </Button>
              }
            >
              {selectedPortal.projects.length === 0 ? (
                <SectionEmpty>
                  Nothing yet. Add one of your projects to share it with the
                  portal&apos;s users.
                </SectionEmpty>
              ) : (
                selectedPortal.projects.map((link) => (
                  <PortalProjectRow
                    key={link.id}
                    link={link}
                    onEdit={() => openEditLink(link)}
                    onRemove={() => setRemoveLinkTarget(link)}
                  >
                    {records.enabled && (
                      <SharedViewsSection
                        teamSlug={teamId!}
                        projectSlug={link.projectSlug}
                        portalId={link.id}
                      />
                    )}
                  </PortalProjectRow>
                ))
              )}
            </PortalDetailSection>

            <PortalDetailSection
              title="Users"
              subtitle="Who can sign in to the portal. They can look, never change anything."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setInviteModalOpen(true)}
                >
                  <Plus size={13} /> Invite portal user
                </Button>
              }
            >
              {membersQuery.isPending || invitationsQuery.isPending ? (
                <TableSkeleton columns={3} />
              ) : members.length === 0 && invitations.length === 0 ? (
                <SectionEmpty>
                  Nobody yet. Invite someone to give them read-only access.
                </SectionEmpty>
              ) : (
                <>
                  {members.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <p className="text-xs font-medium text-text-muted">
                        Active
                      </p>
                      <Table
                        columns={memberColumns}
                        rows={members}
                        rowKey={(m) => m.id}
                      />
                    </div>
                  )}
                  {invitations.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <p className="text-xs font-medium text-text-muted">
                        Pending invitations
                      </p>
                      <Table
                        columns={invitationColumns}
                        rows={invitations}
                        rowKey={(i) => i.id}
                      />
                    </div>
                  )}
                </>
              )}
            </PortalDetailSection>
          </div>
          <PortalApiKeysSection
            teamSlug={teamId!}
            portalId={selectedPortal.id}
          />
          <SettingsSection
            variant="danger"
            title="Delete portal"
            subtitle="Once it has no users, pending invitations or API keys left. Your projects are untouched."
          >
            <Button
              variant="secondary-danger"
              size="sm"
              onClick={() => setDeletePortalTarget(selectedPortal)}
            >
              <Trash2 size={13} /> Delete portal
            </Button>
          </SettingsSection>
          {portalModalEl}
          {portalLimitEl}
          {linkModalEl}
          {inviteModalEl}
          {removeLinkTarget && (
            <DeleteModal
              title="Remove from portal"
              description={
                <>
                  The portal will stop showing{' '}
                  <span className="font-medium text-text-primary">
                    {removeLinkTarget.label}
                  </span>
                  , and its reports, labels and saved views for this portal go
                  with it. The project itself is untouched.
                  <RetainedReportsNotice
                    teamSlug={teamId!}
                    projectSlug={removeLinkTarget.projectSlug}
                    portalId={removeLinkTarget.id}
                  />
                </>
              }
              confirmText={removeLinkTarget.label}
              actionLabel="Remove"
              onConfirm={() => handleRemoveLink(removeLinkTarget)}
              onClose={() => setRemoveLinkTarget(null)}
            />
          )}
          {removeMemberTarget && (
            <DeleteModal
              title="Remove portal user"
              description={
                <>
                  This will remove{' '}
                  <span className="font-medium text-text-primary">
                    {removeMemberTarget.userName}
                  </span>{' '}
                  from this portal. They will lose access immediately.
                </>
              }
              confirmText={removeMemberTarget.userName}
              actionLabel="Remove"
              onConfirm={() => handleRemoveMember(removeMemberTarget)}
              onClose={() => setRemoveMemberTarget(null)}
            />
          )}
          {revokeInviteTarget && (
            <DeleteModal
              title="Revoke invitation"
              description={
                <>
                  This will revoke the invitation for{' '}
                  <span className="font-medium text-text-primary">
                    {revokeInviteTarget.email}
                  </span>
                  . The invite link will stop working.
                </>
              }
              confirmText={revokeInviteTarget.email}
              actionLabel="Revoke"
              onConfirm={() => handleRevokeInvite(revokeInviteTarget)}
              onClose={() => setRevokeInviteTarget(null)}
            />
          )}
          {deletePortalTarget && (
            <DeleteModal
              title="Delete portal"
              description={
                <>
                  This will permanently delete{' '}
                  <span className="font-medium text-text-primary">
                    {deletePortalTarget.name}
                  </span>
                  . A portal with users, invitations still pending or API keys
                  can't be deleted - remove or revoke them first. Your projects
                  are untouched.
                  {deletePortalTarget.projects.map((link) => (
                    <RetainedReportsNotice
                      key={link.id}
                      teamSlug={teamId!}
                      projectSlug={link.projectSlug}
                      portalId={link.id}
                    />
                  ))}
                </>
              }
              confirmText={deletePortalTarget.name}
              actionLabel="Delete"
              onConfirm={() => handleDeletePortal(deletePortalTarget)}
              onClose={() => setDeletePortalTarget(null)}
            />
          )}
        </PageBody>
      </>
    );
  }

  if (portals.length === 0) {
    return (
      <>
        <PageHeader title="Portals" />
        <PageBody>
          <EmptyState
            ghost="cards"
            title="No portals yet"
            description="Create a portal to give a client branded, read-only access to any of your projects."
            action={
              <Button onClick={openCreatePortal}>
                <Plus size={14} /> New portal
              </Button>
            }
          />
          {portalModalEl}
          {portalLimitEl}
        </PageBody>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Portals"
        toolbar={
          <div className="flex justify-end">
            <Button onClick={openCreatePortal}>
              <Plus size={14} /> New portal
            </Button>
          </div>
        }
      />
      <PageBody>
        <PortalsTable
          portals={portals}
          logoUrlOf={logoUrlOf}
          onOpen={(portal) => setSelectedPortalId(portal.id)}
        />

        {portalModalEl}
        {portalLimitEl}
      </PageBody>
    </>
  );
}
