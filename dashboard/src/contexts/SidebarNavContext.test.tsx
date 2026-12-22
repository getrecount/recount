import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';

import {
  SidebarNavProvider,
  useCurrentPageName,
  usePageName
} from './SidebarNavContext';

function Page({ name }: { name: string | null }) {
  usePageName(name);
  return null;
}

function ShowName() {
  return <span data-testid="name">{useCurrentPageName() ?? '(none)'}</span>;
}

function renderWith(page: React.ReactNode) {
  return render(
    <SidebarNavProvider>
      {page}
      <ShowName />
    </SidebarNavProvider>
  );
}

describe('usePageName', () => {
  it('names the page while it is mounted, and only then', () => {
    const { getByTestId, rerender } = renderWith(<Page name="Run 42" />);
    expect(getByTestId('name')).toHaveTextContent('Run 42');
    rerender(
      <SidebarNavProvider>
        <ShowName />
      </SidebarNavProvider>
    );
    expect(getByTestId('name')).toHaveTextContent('(none)');
  });

  it('follows the name as it changes, and null until there is one', () => {
    const { getByTestId, rerender } = renderWith(<Page name={null} />);
    expect(getByTestId('name')).toHaveTextContent('(none)');
    rerender(
      <SidebarNavProvider>
        <Page name="Monthly health" />
        <ShowName />
      </SidebarNavProvider>
    );
    expect(getByTestId('name')).toHaveTextContent('Monthly health');
  });
});
