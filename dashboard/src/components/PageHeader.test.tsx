import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PageHeader, { PageChromeProvider, SectionHeader } from './PageHeader';
import {
  PageTitleSlotProvider,
  usePageTitleSlot
} from '@/contexts/PageTitleSlotContext';

function TopBarSlot() {
  return <div data-testid="top-bar" ref={usePageTitleSlot()?.setSlot} />;
}

function inShell(header: React.ReactElement) {
  return render(
    <PageTitleSlotProvider>
      <TopBarSlot />
      <main data-testid="page">{header}</main>
    </PageTitleSlotProvider>
  );
}

describe('PageHeader', () => {
  it('renders the title and subtitle when provided', () => {
    const { getByRole, getByText } = render(
      <PageHeader title="Traces" subtitle="All traces for this project" />
    );

    expect(getByRole('heading', { name: 'Traces' })).toBeInTheDocument();
    expect(getByText('All traces for this project')).toBeInTheDocument();
  });

  it("is the page's top-level heading", () => {
    render(<PageHeader title="Traces" />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Traces' })
    ).toBeInTheDocument();
  });

  it('omits the heading when no title is given', () => {
    const { queryByRole } = render(
      <PageHeader actions={<button>Refresh</button>} />
    );

    expect(queryByRole('heading')).toBeNull();
  });

  it('still renders actions when no title is given', () => {
    const { getByText } = render(
      <PageHeader actions={<button>Refresh</button>} />
    );

    expect(getByText('Refresh')).toBeInTheDocument();
  });

  it('links every breadcrumb but the current page', async () => {
    const toTraces = vi.fn();
    render(
      <PageHeader
        breadcrumbs={[
          { label: 'Traces', onClick: toTraces },
          { label: 'Fraud screening' }
        ]}
        title="Fraud screening"
      />
    );

    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    await userEvent.click(screen.getByRole('button', { name: 'Traces' }));
    expect(toTraces).toHaveBeenCalled();
    // The current page is marked as such and isn't a button.
    const current = nav.querySelector('[aria-current="page"]');
    expect(current?.textContent).toBe('Fraud screening');
    expect(
      screen.queryByRole('button', { name: 'Fraud screening' })
    ).toBeNull();
  });

  it('has no breadcrumb row on a top-level page', () => {
    render(<PageHeader title="Traces" />);

    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('renders a toolbar row for page-wide controls', () => {
    render(
      <PageHeader title="Traces" toolbar={<input aria-label="Search" />} />
    );

    expect(screen.getByRole('textbox', { name: 'Search' })).toBeInTheDocument();
  });
});

describe('SectionHeader', () => {
  it('is a heading below the page title', () => {
    render(<SectionHeader title="Pending invitations" />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Pending invitations' })
    ).toBeInTheDocument();
  });
});

describe('PageHeader in the dashboard shell', () => {
  it("puts the page's title, and the trail above it, in the top bar", async () => {
    const toTraces = vi.fn();
    inShell(
      <PageHeader
        breadcrumbs={[
          { label: 'Traces', onClick: toTraces },
          { label: 'Fraud screening' }
        ]}
        title="Fraud screening"
        badges={<span>Sandbox</span>}
      />
    );
    const bar = within(screen.getByTestId('top-bar'));

    expect(
      bar.getByRole('heading', { level: 1, name: 'Fraud screening' })
    ).toBeInTheDocument();
    expect(bar.getByText('Sandbox')).toBeInTheDocument();
    // The page itself is named once, by its title.
    expect(bar.getAllByText('Fraud screening')).toHaveLength(1);
    await userEvent.click(bar.getByRole('button', { name: 'Traces' }));
    expect(toTraces).toHaveBeenCalled();
    // Also on the page for narrow windows; CSS shows only one.
    expect(
      within(screen.getByTestId('page')).getByText('Sandbox')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('page')).queryByRole('heading')
    ).toBeNull();
  });

  it('keeps its subtitle, actions and toolbar on the page', () => {
    inShell(
      <PageHeader
        title="Traces"
        subtitle="Kept apart from live data"
        actions={<button>Export</button>}
        toolbar={<input aria-label="Filter" />}
      />
    );
    const page = within(screen.getByTestId('page'));

    expect(page.getByText('Kept apart from live data')).toBeInTheDocument();
    expect(page.getByRole('button', { name: 'Export' })).toBeInTheDocument();
    expect(page.getByRole('textbox', { name: 'Filter' })).toBeInTheDocument();
    expect(page.queryByRole('heading')).toBeNull();
  });

  it('keeps everything on the page in a portal', () => {
    render(
      <PageTitleSlotProvider>
        <TopBarSlot />
        <PageChromeProvider value="portal">
          <PageHeader title="Reports" />
        </PageChromeProvider>
      </PageTitleSlotProvider>
    );

    expect(screen.getByTestId('top-bar')).toBeEmptyDOMElement();
    expect(
      screen.getByRole('heading', { name: 'Reports' })
    ).toBeInTheDocument();
  });

  it('ends the trail at the last crumb, the page itself', () => {
    inShell(
      <PageHeader
        breadcrumbs={[
          { label: 'Traces', onClick: vi.fn() },
          { label: 'Fraud screening', onClick: vi.fn() },
          { label: 'Run 3f2a' }
        ]}
        title="Fraud screening"
      />
    );
    const bar = within(screen.getByTestId('top-bar'));

    expect(bar.getByRole('heading', { name: 'Run 3f2a' })).toBeInTheDocument();
    expect(bar.getAllByText('Fraud screening')).toHaveLength(1);
  });
});
