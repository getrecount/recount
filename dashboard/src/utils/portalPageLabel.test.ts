import { describe, expect, it } from 'vitest';

import { portalPageLabel } from './portalPageLabel';

describe('portalPageLabel', () => {
  it.each([
    ['/acme/api/traces', 'Traces'],
    ['/acme/api/traces/abc123', 'Trace'],
    ['/acme/api/traces/group', 'Trace group'],
    ['/acme/api/traces/compare', 'Compare runs'],
    ['/acme/api/summaries', 'Summaries'],
    ['/acme/api/records', 'Records'],
    ['/acme/api/records/set1/trace1', 'Record'],
    ['/acme/api/reports', 'Reports'],
    ['/acme/api/reports/r1', 'Report']
  ])('%s -> %s', (path, label) => {
    expect(portalPageLabel(path)).toBe(label);
  });

  it("ignores the portal's and project's slugs, whatever they are", () => {
    expect(portalPageLabel('/reports/traces')).toBeNull();
    expect(portalPageLabel('/reports/traces/summaries')).toBe('Summaries');
    expect(portalPageLabel('/acme/traces/traces/abc123')).toBe('Trace');
  });

  it('is null for a path with no section', () => {
    expect(portalPageLabel('/acme')).toBeNull();
    expect(portalPageLabel('/acme/api')).toBeNull();
    expect(portalPageLabel('/')).toBeNull();
  });
});
