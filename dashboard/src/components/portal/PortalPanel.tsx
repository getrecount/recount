import { useId } from 'react';

import { portalPanelClass } from './panel';

export default function PortalPanel({
  title,
  aside,
  children
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={`${portalPanelClass} min-w-0 px-4 py-3.5 sm:px-5`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2
          id={titleId}
          className="text-[15px] font-semibold tracking-[-0.01em] text-text-primary"
        >
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
