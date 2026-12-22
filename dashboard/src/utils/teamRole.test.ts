import { describe, it, expect } from 'vitest';

import { roleForEmails } from './teamRole';

const members = [
  { email: 'owner@acme.com', role: 'owner' as const },
  { email: 'Dev@Acme.com', role: 'developer' as const }
];

describe('roleForEmails', () => {
  it("finds the member at any of the account's addresses, not just the first", () => {
    expect(
      roleForEmails(members, ['personal@gmail.com', 'owner@acme.com'])
    ).toBe('owner');
  });

  it('ignores case, as email providers do', () => {
    expect(roleForEmails(members, ['dev@acme.com'])).toBe('developer');
  });

  it("is null for an account that isn't a member", () => {
    expect(roleForEmails(members, ['someone@else.com'])).toBeNull();
    expect(roleForEmails(members, [])).toBeNull();
  });
});
