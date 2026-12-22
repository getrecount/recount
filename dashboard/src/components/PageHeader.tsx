import { createContext, Fragment, useContext } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';

import { buttonClassName, iconButtonClassName } from './Button';
import { TrailSlash, trailCrumb } from './TrailStep';
import { usePageTitleSlot } from '@/contexts/PageTitleSlotContext';

export type Crumb = {
  label: React.ReactNode;
  // Omitted on the last crumb, which is the current page.
  onClick?: () => void;
};

type PageHeaderProps = {
  breadcrumbs?: Crumb[];
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  variant?: 'default' | 'danger';
  badges?: React.ReactNode;
  actions?: React.ReactNode;
  // Page-wide controls (tabs, filters) that stay in reach while scrolling.
  toolbar?: React.ReactNode;
  // Portal only, for full-window pages: one row instead of a heading. The last
  // crumb names the page, so the title isn't shown.
  compact?: boolean;
};

type PageChrome = 'app' | 'portal';

const PageChromeContext = createContext<PageChrome>('app');

export const PageChromeProvider = PageChromeContext.Provider;

export function usePageChrome(): PageChrome {
  return useContext(PageChromeContext);
}

// In the dashboard the title goes into the top bar's trail and the rest sticks
// to the top of the content area. One per page, followed by a PageBody.
export default function PageHeader({
  breadcrumbs,
  title,
  subtitle,
  variant = 'default',
  badges,
  actions,
  toolbar,
  compact = false
}: PageHeaderProps) {
  const portal = usePageChrome() === 'portal';
  const titleSlot = usePageTitleSlot();

  if (portal && compact) {
    return (
      <CompactPortalHeader
        breadcrumbs={breadcrumbs}
        title={title}
        badges={badges}
        subtitle={subtitle}
        actions={actions}
      />
    );
  }

  if (!portal && titleSlot) {
    const hasRow = !!(subtitle || actions || badges);
    // Only badges, which move into the top bar on wide windows.
    const rowOnlyNarrow = !subtitle && !actions;
    return (
      <>
        {titleSlot.slot &&
          createPortal(
            <TopBarTitle
              breadcrumbs={breadcrumbs}
              title={title}
              variant={variant}
              badges={badges}
            />,
            titleSlot.slot
          )}
        {(hasRow || toolbar) && (
          <header
            className={`surface-panel sticky top-0 z-20 border-b border-border ${rowOnlyNarrow && !toolbar ? 'xl:hidden' : ''}`}
          >
            {hasRow && (
              <div
                className={`flex flex-wrap items-center gap-x-6 gap-y-3 px-6 py-3 ${subtitle || badges ? 'justify-between' : 'justify-end'} ${rowOnlyNarrow ? 'xl:hidden' : ''}`}
              >
                {(subtitle || badges) && (
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-text-muted">
                    {/* In the top bar when there's room for them. */}
                    {badges && (
                      <div className="flex shrink-0 items-center gap-2 xl:hidden">
                        {badges}
                      </div>
                    )}
                    {subtitle && <div className="min-w-0">{subtitle}</div>}
                  </div>
                )}
                {actions && <Actions>{actions}</Actions>}
              </div>
            )}
            {toolbar && (
              <div
                className={`px-6 pb-3 ${!hasRow ? 'pt-3' : rowOnlyNarrow ? 'xl:pt-3' : ''}`}
              >
                {toolbar}
              </div>
            )}
          </header>
        )}
      </>
    );
  }

  const hasTitleRow = !!(title || subtitle || badges || actions);

  return (
    <header
      className={
        portal
          ? undefined
          : 'surface-panel sticky top-0 z-20 border-b border-border'
      }
    >
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav
          aria-label="Breadcrumb"
          className={
            portal
              ? 'mb-2 flex items-center'
              : 'flex h-11 items-center border-b border-border/60 px-6'
          }
        >
          <ol className="flex min-w-0 items-center gap-1.5 text-sm">
            {breadcrumbs.map((crumb, i) => {
              const last = i === breadcrumbs.length - 1;
              return (
                <Fragment key={i}>
                  {i > 0 && (
                    <ChevronRight
                      size={13}
                      aria-hidden
                      className="shrink-0 text-text-muted/60"
                    />
                  )}
                  <li className={`min-w-0 ${last ? '' : 'shrink-0'}`}>
                    {crumb.onClick && !last ? (
                      <button
                        onClick={crumb.onClick}
                        className="truncate text-text-muted transition-colors hover:text-text-primary"
                      >
                        {crumb.label}
                      </button>
                    ) : (
                      <span
                        aria-current={last ? 'page' : undefined}
                        className="block truncate text-text-secondary"
                      >
                        {crumb.label}
                      </span>
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </nav>
      )}

      {hasTitleRow && (
        <div
          className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${portal ? 'pb-6' : 'px-6 py-4'} ${title || subtitle ? 'justify-between' : 'justify-end'}`}
        >
          {(title || subtitle || badges) && (
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                {title && (
                  <h1
                    className={`truncate font-semibold ${portal ? 'text-[22px] leading-tight tracking-[-0.02em]' : 'text-xl tracking-[-0.03em]'} ${variant === 'danger' ? 'text-danger' : 'text-text-primary'}`}
                  >
                    {title}
                  </h1>
                )}
                {badges}
              </div>
              {subtitle && (
                <div
                  className={`${portal ? 'mt-1 text-sm text-text-secondary' : 'mt-1 text-sm text-text-muted'}`}
                >
                  {subtitle}
                </div>
              )}
            </div>
          )}
          {actions && <Actions>{actions}</Actions>}
        </div>
      )}

      {toolbar && (
        <div
          className={portal ? 'pb-6' : `px-6 pb-3 ${hasTitleRow ? '' : 'pt-3'}`}
        >
          {toolbar}
        </div>
      )}
    </header>
  );
}

function CompactPortalHeader({
  breadcrumbs = [],
  title,
  badges,
  subtitle,
  actions
}: Pick<
  PageHeaderProps,
  'breadcrumbs' | 'title' | 'badges' | 'subtitle' | 'actions'
>) {
  const above = breadcrumbs.slice(0, -1);
  const current = breadcrumbs.length > 0 ? breadcrumbs.at(-1)!.label : title;
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 sm:px-6">
      <nav aria-label="Breadcrumb" className="min-w-0">
        <ol className="flex min-w-0 items-center gap-1.5 text-sm">
          {above.map((crumb, i) => (
            <li key={i} className="flex min-w-0 shrink items-center gap-1.5">
              {crumb.onClick ? (
                <button
                  onClick={crumb.onClick}
                  className="min-w-0 truncate text-text-muted transition-colors hover:text-text-primary"
                >
                  {crumb.label}
                </button>
              ) : (
                <span className="min-w-0 truncate text-text-muted">
                  {crumb.label}
                </span>
              )}
              <ChevronRight
                size={13}
                aria-hidden
                className="shrink-0 text-text-muted/60"
              />
            </li>
          ))}
          {current && (
            <li className="shrink-0">
              <h1
                aria-current="page"
                className="text-[15px] font-semibold text-text-primary"
              >
                {current}
              </h1>
            </li>
          )}
        </ol>
      </nav>
      {badges && (
        <div className="flex shrink-0 items-center gap-2">{badges}</div>
      )}
      {subtitle && (
        <div className="min-w-0 text-sm text-text-muted">{subtitle}</div>
      )}
      {actions && (
        <div className="ml-auto">
          <Actions>{actions}</Actions>
        </div>
      )}
    </header>
  );
}

function Actions({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
  );
}

// Renders the page's h1 in the top bar. Narrow windows keep only the nearest
// crumb, and the badges move down onto the page.
function TopBarTitle({
  breadcrumbs = [],
  title,
  variant,
  badges
}: Pick<PageHeaderProps, 'breadcrumbs' | 'title' | 'variant' | 'badges'>) {
  const above = breadcrumbs.slice(0, -1);
  const current = breadcrumbs.length > 0 ? breadcrumbs.at(-1)!.label : title;
  return (
    <>
      {above.map((crumb, i) => (
        <span
          key={i}
          className={`min-w-0 items-center gap-1.5 ${i < above.length - 1 ? 'hidden xl:flex' : 'flex'}`}
        >
          <TrailSlash />
          {crumb.onClick ? (
            <button onClick={crumb.onClick} className={trailCrumb}>
              {crumb.label}
            </button>
          ) : (
            <span className="min-w-0 truncate px-2 py-1 text-sm text-text-secondary">
              {crumb.label}
            </span>
          )}
        </span>
      ))}
      {current && (
        <>
          <TrailSlash />
          <h1
            className={`min-w-0 truncate px-2 py-1 text-sm font-medium ${variant === 'danger' ? 'text-danger' : 'text-text-primary'}`}
          >
            {current}
          </h1>
        </>
      )}
      {badges && (
        <div className="hidden shrink-0 items-center gap-2 xl:flex">
          {badges}
        </div>
      )}
    </>
  );
}

// Full width; anything that reads better narrow caps its own width.
export function PageBody({
  children,
  className
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const portal = usePageChrome() === 'portal';
  return (
    <div
      className={`flex flex-col gap-6 ${portal ? 'pb-10' : 'px-6 py-6'} ${className ?? ''}`}
    >
      {children}
    </div>
  );
}

type SectionHeaderProps = {
  title?: string;
  subtitle?: string;
  variant?: 'default' | 'danger';
  actions?: React.ReactNode;
};

// A heading within a page body. Scrolls with the content, unlike PageHeader.
export function SectionHeader({
  title,
  subtitle,
  variant = 'default',
  actions
}: SectionHeaderProps) {
  return (
    <div
      className={`flex items-start gap-4 ${title ? 'justify-between' : 'justify-end'}`}
    >
      {title && (
        <div>
          <h2
            className={`text-base font-semibold ${variant === 'danger' ? 'text-danger' : 'text-text-primary'}`}
          >
            {title}
          </h2>
          {subtitle && (
            <p className="mt-1 text-sm text-text-muted">{subtitle}</p>
          )}
        </div>
      )}
      {actions && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

type PageHeaderButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'danger';
  // Give it an aria-label.
  iconOnly?: boolean;
};

export function PageHeaderButton({
  variant = 'default',
  iconOnly = false,
  className,
  children,
  ...props
}: PageHeaderButtonProps) {
  const portal = usePageChrome() === 'portal';
  const buttonVariant = variant === 'danger' ? 'secondary-danger' : 'secondary';
  const look = portal
    ? `flex items-center gap-1.5 rounded-control border border-border-strong py-2 text-sm text-text-secondary transition-colors disabled:opacity-50 ${iconOnly ? 'px-2' : 'px-3'} ${variant === 'danger' ? 'hover:bg-danger/10 hover:text-danger' : 'hover:bg-bg-surface hover:text-text-primary'}`
    : iconOnly
      ? iconButtonClassName(buttonVariant, '', 'md')
      : buttonClassName(buttonVariant);
  return (
    <button className={`${look} ${className ?? ''}`} {...props}>
      {children}
    </button>
  );
}
