import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import SettingsSection from './SettingsSection';

describe('SettingsSection', () => {
  // Must not render a page header (a <header> with an h1) of its own.
  it('titles itself as a section, not as the page', () => {
    render(
      <SettingsSection title="Members" subtitle="Manage who can sign in.">
        <p>People</p>
      </SettingsSection>
    );

    expect(
      screen.getByRole('heading', { level: 2, name: 'Members' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull();
  });
});
