// The dashboard's API for plugins ('dashboard/plugin'), so its internals can
// change without breaking them.
export type * from './types';

// Signing in and calling the API.
export { useAuth, useUser } from '@/auth';
export { ApiError, apiFetch, teamApiPath } from '@/api/client';
export { queryKeys } from '@/api/queryKeys';
export type { Entitlements, TeamFeatures } from '@/api/entitlements';
export type { Team } from '@/types/team';
export type { Retention } from '@/types/report';

// <team>.<portal root domain>, or <team>.localhost locally.
export { portalUrl as teamPortalUrl } from '@/config';

// Every plugin built in, this one included.
export { getPlugins } from '@/plugins';

// Building blocks.
export { default as Badge, type BadgeVariant } from '@/components/Badge';
export { default as Button } from '@/components/Button';
export { default as CopyButton } from '@/components/CopyButton';
export { default as DeleteModal } from '@/components/DeleteModal';
export { default as ErrorMessage } from '@/components/ErrorMessage';
export { default as FormField } from '@/components/FormField';
export { default as Modal } from '@/components/Modal';
export { default as PageHeader, PageBody } from '@/components/PageHeader';
export { default as Panel } from '@/components/Panel';
export { default as SegmentedControl } from '@/components/SegmentedControl';
export {
  default as SettingsSection,
  SettingsSectionSkeleton
} from '@/components/SettingsSection';
export { default as Skeleton, TableSkeleton } from '@/components/Skeleton';
export { default as Table, type Column } from '@/components/Table';
export { fieldClassName } from '@/components/fieldStyles';

// Formatting.
export { formatRelativeTime, joinList } from '@/utils/format';
export { RETENTION_LABELS } from '@/utils/reportFormat';
