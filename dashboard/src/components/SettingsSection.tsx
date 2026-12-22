import { createContext, useContext } from 'react';

import { SectionHeader } from './PageHeader';
import Skeleton from './Skeleton';

const InSettingsList = createContext(false);

function sectionLayout(inList: boolean): string {
  return `grid gap-3 ${inList ? '@3xl:grid-cols-[16rem_minmax(0,1fr)] @3xl:gap-10' : ''}`;
}

// On wide pages each heading moves into a left column, keeping fields a readable width.
export function SettingsSections({ children }: { children: React.ReactNode }) {
  return (
    <InSettingsList.Provider value={true}>
      <div className="@container flex max-w-5xl flex-col gap-10">
        {children}
      </div>
    </InSettingsList.Provider>
  );
}

// `actions` (Save, Delete...) sit at the card's bottom left, so every settings
// card acts from the same place. `plain` omits the card for sections made of cards.
export default function SettingsSection({
  title,
  subtitle,
  variant = 'default',
  actions,
  plain = false,
  children
}: {
  title: string;
  subtitle?: string;
  variant?: 'default' | 'danger';
  actions?: React.ReactNode;
  plain?: boolean;
  children: React.ReactNode;
}) {
  const inList = useContext(InSettingsList);
  const danger = variant === 'danger';
  return (
    <section className={sectionLayout(inList)}>
      <SectionHeader title={title} subtitle={subtitle} variant={variant} />
      {plain ? (
        <div className="flex min-w-0 flex-col gap-3">{children}</div>
      ) : (
        <div
          className={`min-w-0 p-5 ${danger ? 'rounded-surface border border-danger/30 bg-bg-surface' : 'card'}`}
        >
          {children}
          {actions && (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              {actions}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function SettingsSectionSkeleton({ height }: { height: string }) {
  const inList = useContext(InSettingsList);
  return (
    <div className={sectionLayout(inList)}>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className={`${height} w-full rounded-surface`} />
    </div>
  );
}
