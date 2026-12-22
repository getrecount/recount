import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';

import EmptyState from './EmptyState';

describe('EmptyState', () => {
  it('heads the page with its title, and says what will go there', () => {
    const { getByRole, getByText } = render(
      <EmptyState
        title="No projects yet"
        description="Create your first project to start tracking traces."
      />
    );

    expect(
      getByRole('heading', { name: 'No projects yet' })
    ).toBeInTheDocument();
    expect(
      getByText('Create your first project to start tracking traces.')
    ).toBeInTheDocument();
  });

  it('says how things stand over the title', () => {
    const { getByText } = render(
      <EmptyState status="0 failed" title="t" description="d" />
    );
    expect(getByText('0 failed')).toBeInTheDocument();
  });

  it('shows its actions', () => {
    const { getByRole } = render(
      <EmptyState
        title="t"
        description="d"
        action={<button>New project</button>}
      />
    );
    expect(getByRole('button', { name: 'New project' })).toBeInTheDocument();
  });
});
