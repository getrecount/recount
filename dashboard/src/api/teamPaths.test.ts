// Team requests go under /teams/<team>, so a team named "auth" or "mcp"
// can't collide with top-level routes.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { API_BASE } from './client';
import { getEntitlements } from './entitlements';
import { getIngestFailures } from './ingestFailures';
import { createApiKey, getApiKeys, revokeApiKey } from './keys';
import {
  deleteProject,
  getProject,
  getProjects,
  updateProject
} from './projects';
import { getRecordSets, teamRecordsApi } from './records';
import { getReportTemplates } from './reports';
import { getTraces } from './traces';

const fetchMock = vi.fn(
  async () => new Response(JSON.stringify({ data: [], meta: {} }))
);

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const requested = () =>
  (fetchMock.mock.calls as unknown as [string][]).map(
    ([url]) => url.replace(API_BASE, '').split('?')[0]
  );

describe('team API paths', () => {
  it("put the team's own requests under /teams/<team>", async () => {
    await getProjects('token', 'auth');
    await getEntitlements('token', 'auth');
    expect(requested()).toEqual([
      '/teams/auth/projects',
      '/teams/auth/entitlements'
    ]);
  });

  it("put a project's requests under /teams/<team>/projects/<project>", async () => {
    await getProject('token', 'auth', 'mcp');
    await updateProject('token', 'auth', 'mcp', 'MCP', 'UTC');
    await deleteProject('token', 'auth', 'mcp');
    await getApiKeys('token', 'auth', 'mcp');
    await createApiKey('token', 'auth', 'mcp', 'Key', false);
    await revokeApiKey('token', 'auth', 'mcp', 'k1');
    await getTraces('token', 'auth', 'mcp', { sandbox: false });
    await getIngestFailures('token', 'auth', 'mcp');
    await getReportTemplates('token', 'auth', 'mcp');
    await getRecordSets('token', 'auth', 'mcp');
    await teamRecordsApi(async () => 'token', 'auth', 'mcp').recordSets();
    expect(requested()).toEqual([
      '/teams/auth/projects/mcp',
      '/teams/auth/projects/mcp',
      '/teams/auth/projects/mcp',
      '/teams/auth/projects/mcp/keys',
      '/teams/auth/projects/mcp/keys',
      '/teams/auth/projects/mcp/keys/k1',
      '/teams/auth/projects/mcp/traces',
      '/teams/auth/projects/mcp/ingest-failures',
      '/teams/auth/projects/mcp/reports/templates',
      '/teams/auth/projects/mcp/record-sets',
      '/teams/auth/projects/mcp/records'
    ]);
  });
});
