import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { DEFAULT_TEMPLATES } from 'reports';

const mockListTemplates = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const mockGetTemplate = vi.hoisted(() => vi.fn(async () => ({})));
const mockCreateTemplateFromDefault = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'tpl-1' }))
);
const mockCreateTemplateFromView = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'tpl-2' }))
);
const mockUpdateTemplate = vi.hoisted(() => vi.fn(async () => ({})));
const mockDeleteTemplate = vi.hoisted(() => vi.fn(async () => undefined));
const mockDuplicateTemplate = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'tpl-2' }))
);
const mockListPortalReports = vi.hoisted(() =>
  vi.fn(async () => ({ reports: [], scopedTemplates: 0 }))
);
const mockViewPortalReport = vi.hoisted(() => vi.fn(async () => ({})));
const mockGetPortalReportDownloadUrl = vi.hoisted(() =>
  vi.fn(async () => 'https://s3.example.com/portal-signed')
);
const mockRequestReport = vi.hoisted(() =>
  vi.fn(async () => ({ report: { id: 'rep-1', status: 'pending' } }))
);
const mockRegenerateReport = vi.hoisted(() =>
  vi.fn(async () => ({ report: { id: 'rep-2', status: 'pending' } }))
);
const mockDeleteReport = vi.hoisted(() => vi.fn(async () => undefined));
const mockListReports = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const mockViewReport = vi.hoisted(() => vi.fn(async () => ({})));
const mockGetReportDownloadUrl = vi.hoisted(() =>
  vi.fn(async () => 'https://s3.example.com/signed')
);

const mockSetLabel = vi.hoisted(() => vi.fn(async () => undefined));
const mockListLabels = vi.hoisted(() =>
  vi.fn(async () => ({ workflows: [], reasons: [] }))
);
const mockVerifyIssuedFile = vi.hoisted(() =>
  vi.fn(async () => ({ match: false }))
);

vi.mock('@/services/reports', () => ({
  DEFAULT_TEMPLATE_KEYS: [
    'monthly_health',
    'exceptions_log',
    'activity_record',
    'team_digest'
  ],
  listDefaultTemplates: vi.fn(),
  listTemplates: mockListTemplates,
  getTemplate: mockGetTemplate,
  createTemplateFromDefault: mockCreateTemplateFromDefault,
  createTemplateFromView: mockCreateTemplateFromView,
  updateTemplate: mockUpdateTemplate,
  deleteTemplate: mockDeleteTemplate,
  duplicateTemplate: mockDuplicateTemplate,
  listPortalReports: mockListPortalReports,
  viewPortalReport: mockViewPortalReport,
  getPortalReportDownloadUrl: mockGetPortalReportDownloadUrl,
  requestReport: mockRequestReport,
  regenerateReport: mockRegenerateReport,
  deleteReport: mockDeleteReport,
  listReports: mockListReports,
  viewReport: mockViewReport,
  getReportDownloadUrl: mockGetReportDownloadUrl,
  getRetainedReports: vi.fn(),
  listReportPortals: vi.fn(),
  listLabels: mockListLabels,
  setLabel: mockSetLabel,
  verifyIssuedFile: mockVerifyIssuedFile
}));

const {
  createTemplateController,
  duplicateTemplateController,
  updateTemplateController,
  generateReportController,
  regenerateReportController,
  deleteReportController,
  deleteTemplateController,
  listReportsController,
  downloadReportController,
  getReportController,
  setLabelController,
  listLabelsController,
  verifyReportController,
  listPortalReportsController,
  getPortalReportController,
  downloadPortalReportController
} = await import('./reports');

const TEMPLATE_ID = '5b0c3a0e-7f7a-4a8e-9a55-0d6f3b1c2d4e';
const REPORT_ID = '9d2e6f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a';
const PORTAL_ID = '3f1c2b4a-5d6e-4f7a-8b9c-0d1e2f3a4b5c';
const user = { id: 'user-1' };
const project = { id: 'proj-1' };

function makeReqRes(overrides: Partial<Request> = {}) {
  const res = {
    json: vi.fn(),
    end: vi.fn(),
    status: vi.fn(function (this: unknown) {
      return this;
    })
  } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  const req: Partial<Request> = {
    recountUser: user as Request['recountUser'],
    recountProject: project as Request['recountProject'],
    params: {},
    query: {},
    body: {},
    ...overrides
  };
  return { req: req as Request, res, next };
}

function nextError(next: NextFunction) {
  return (next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as
    Error | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createTemplateController', () => {
  test('creates a template from a default', async () => {
    const { req, res, next } = makeReqRes({
      body: { from: 'monthly_health' }
    });
    await createTemplateController(req, res, next);
    expect(mockCreateTemplateFromDefault).toHaveBeenCalledWith({
      projectId: 'proj-1',
      userId: 'user-1',
      key: 'monthly_health'
    });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(next).not.toHaveBeenCalled();
  });

  test('creates a template from a records view', async () => {
    const view = {
      recordSet: '5b0c3a0e-7f7a-4a8e-9a55-0d6f3b1c2d4e',
      columns: [{ field: 'order_id' }],
      filters: [],
      sort: []
    };
    const { req, res, next } = makeReqRes({
      body: { fromView: { name: ' Orders ', view } }
    });
    await createTemplateController(req, res, next);
    expect(mockCreateTemplateFromView).toHaveBeenCalledWith({
      projectId: 'proj-1',
      userId: 'user-1',
      view: { name: 'Orders', view }
    });
    expect(mockCreateTemplateFromDefault).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
  });

  test('rejects an unknown default', async () => {
    const { req, res, next } = makeReqRes({ body: { from: 'blank' } });
    await createTemplateController(req, res, next);
    expect(nextError(next)?.name).toBe('ZodError');
    expect(mockCreateTemplateFromDefault).not.toHaveBeenCalled();
  });
});

describe('updateTemplateController', () => {
  test('accepts every built-in definition', async () => {
    for (const { definition } of DEFAULT_TEMPLATES) {
      const { req, res, next } = makeReqRes({
        params: { templateId: TEMPLATE_ID },
        body: { definition }
      });
      await updateTemplateController(req, res, next);
      expect(next).not.toHaveBeenCalled();
    }
    expect(mockUpdateTemplate).toHaveBeenCalledTimes(DEFAULT_TEMPLATES.length);
  });

  test('passes settings through', async () => {
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID },
      body: { name: ' Client health ', retention: '3y' }
    });
    await updateTemplateController(req, res, next);
    expect(mockUpdateTemplate).toHaveBeenCalledWith({
      projectId: 'proj-1',
      templateId: TEMPLATE_ID,
      userId: 'user-1',
      name: 'Client health',
      retention: '3y'
    });
  });

  test('rejects a malformed definition before it is stored', async () => {
    const definition = structuredClone(DEFAULT_TEMPLATES[0].definition);
    (definition.blocks[0] as { type: string }).type = 'iframe';
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID },
      body: { definition }
    });
    await updateTemplateController(req, res, next);
    expect(nextError(next)?.name).toBe('ZodError');
    expect(mockUpdateTemplate).not.toHaveBeenCalled();
  });

  test('rejects fields that settings cannot change', async () => {
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID },
      body: { dateScheduled: '2026-10-01T00:00:00Z' }
    });
    await updateTemplateController(req, res, next);
    expect(nextError(next)?.name).toBe('ZodError');
  });

  test('passes the schedule and its recipients through', async () => {
    const recipients = { portalMembers: true, teamMembers: [PORTAL_ID] };
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID },
      body: { scheduled: true, recipients }
    });
    await updateTemplateController(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(mockUpdateTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ scheduled: true, recipients })
    );
  });

  test('rejects recipients that are not user IDs', async () => {
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID },
      body: {
        recipients: { portalMembers: false, teamMembers: ['ada@example.com'] }
      }
    });
    await updateTemplateController(req, res, next);
    expect(nextError(next)?.name).toBe('ZodError');
    expect(mockUpdateTemplate).not.toHaveBeenCalled();
  });

  test('sets who it is for: portals, every portal, or the team', async () => {
    for (const body of [
      { portals: [PORTAL_ID] },
      { allPortals: true },
      { portals: [], allPortals: false }
    ]) {
      const { req, res, next } = makeReqRes({
        params: { templateId: TEMPLATE_ID },
        body
      });
      await updateTemplateController(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(mockUpdateTemplate).toHaveBeenLastCalledWith(
        expect.objectContaining(body)
      );
    }
  });

  test('rejects a portal that is not an ID, and the old single portal', async () => {
    for (const body of [{ portals: ['acme'] }, { portal: PORTAL_ID }]) {
      const { req, res, next } = makeReqRes({
        params: { templateId: TEMPLATE_ID },
        body
      });
      await updateTemplateController(req, res, next);
      expect(nextError(next)?.name).toBe('ZodError');
    }
    expect(mockUpdateTemplate).not.toHaveBeenCalled();
  });
});

describe('deleteTemplateController', () => {
  test('deletes just the template for any team member', async () => {
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID },
      recountTeamRole: 'member'
    } as Partial<Request>);
    await deleteTemplateController(req, res, next);
    expect(mockDeleteTemplate).toHaveBeenCalledWith('proj-1', TEMPLATE_ID, {
      reportsDeletedBy: undefined
    });
    expect(res.status).toHaveBeenCalledWith(204);
  });

  test('deletes its reports too for an admin who asks', async () => {
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID },
      query: { reports: 'delete' },
      recountTeamRole: 'admin'
    } as Partial<Request>);
    await deleteTemplateController(req, res, next);
    expect(mockDeleteTemplate).toHaveBeenCalledWith('proj-1', TEMPLATE_ID, {
      reportsDeletedBy: 'user-1'
    });
  });

  test("won't delete its reports for a member who isn't an admin", async () => {
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID },
      query: { reports: 'delete' },
      recountTeamRole: 'member'
    } as Partial<Request>);
    await deleteTemplateController(req, res, next);
    expect(nextError(next)?.name).toBe('Forbidden');
    expect(mockDeleteTemplate).not.toHaveBeenCalled();
  });
});

describe('duplicateTemplateController', () => {
  test('copies the template and returns it as created', async () => {
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID }
    });
    await duplicateTemplateController(req, res, next);
    expect(mockDuplicateTemplate).toHaveBeenCalledWith({
      projectId: 'proj-1',
      templateId: TEMPLATE_ID,
      userId: 'user-1'
    });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ data: { id: 'tpl-2' } });
  });
});

describe('generateReportController', () => {
  test('queues a report and returns it as accepted', async () => {
    const { req, res, next } = makeReqRes({
      params: { templateId: TEMPLATE_ID }
    });
    await generateReportController(req, res, next);
    expect(mockRequestReport).toHaveBeenCalledWith({
      projectId: 'proj-1',
      templateId: TEMPLATE_ID,
      userId: 'user-1'
    });
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({
      data: { id: 'rep-1', status: 'pending' }
    });
  });

  test('rejects a template ID that is not a UUID', async () => {
    const { req, res, next } = makeReqRes({ params: { templateId: 'x' } });
    await generateReportController(req, res, next);
    expect(nextError(next)?.name).toBe('ZodError');
    expect(mockRequestReport).not.toHaveBeenCalled();
  });
});

describe('regenerateReportController', () => {
  test('queues a new report for the old one', async () => {
    const { req, res, next } = makeReqRes({ params: { reportId: REPORT_ID } });
    await regenerateReportController(req, res, next);
    expect(mockRegenerateReport).toHaveBeenCalledWith({
      projectId: 'proj-1',
      reportId: REPORT_ID,
      userId: 'user-1'
    });
    expect(res.status).toHaveBeenCalledWith(202);
  });
});

describe('deleteReportController', () => {
  test.each(['owner', 'admin'] as const)('lets an %s delete', async (role) => {
    const { req, res, next } = makeReqRes({
      params: { reportId: REPORT_ID },
      recountTeamRole: role
    });
    await deleteReportController(req, res, next);
    expect(mockDeleteReport).toHaveBeenCalledWith({
      projectId: 'proj-1',
      reportId: REPORT_ID,
      userId: 'user-1'
    });
    expect(res.status).toHaveBeenCalledWith(204);
  });

  test.each(['developer', 'member'] as const)(
    "doesn't let a %s delete",
    async (role) => {
      const { req, res, next } = makeReqRes({
        params: { reportId: REPORT_ID },
        recountTeamRole: role
      });
      await deleteReportController(req, res, next);
      expect(nextError(next)?.name).toBe('Forbidden');
      expect(mockDeleteReport).not.toHaveBeenCalled();
    }
  );
});

describe('report reads', () => {
  test('lists history, filtered by template', async () => {
    const { req, res, next } = makeReqRes({
      query: { template: TEMPLATE_ID }
    });
    await listReportsController(req, res, next);
    expect(mockListReports).toHaveBeenCalledWith('proj-1', {
      templateId: TEMPLATE_ID,
      portal: undefined
    });
  });

  test("lists a portal's reports, or the team-only ones for 'none'", async () => {
    for (const [query, portal] of [
      [PORTAL_ID, PORTAL_ID],
      ['none', null]
    ] as const) {
      const { req, res, next } = makeReqRes({ query: { portal: query } });
      await listReportsController(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(mockListReports).toHaveBeenLastCalledWith('proj-1', {
        templateId: undefined,
        portal
      });
    }
  });

  test('views a report', async () => {
    const { req, res, next } = makeReqRes({
      params: { reportId: REPORT_ID }
    });
    await getReportController(req, res, next);
    expect(mockViewReport).toHaveBeenCalledWith({
      projectId: 'proj-1',
      reportId: REPORT_ID
    });
  });

  test('returns a download link', async () => {
    const { req, res, next } = makeReqRes({
      params: { reportId: REPORT_ID }
    });
    await downloadReportController(req, res, next);
    expect(res.json).toHaveBeenCalledWith({
      data: { url: 'https://s3.example.com/signed' }
    });
  });
});

describe('portal labels', () => {
  test("list and set a portal's overrides", async () => {
    const list = makeReqRes({ query: { portal: PORTAL_ID } });
    await listLabelsController(list.req, list.res, list.next);
    expect(mockListLabels).toHaveBeenCalledWith('proj-1', {
      portalId: PORTAL_ID
    });

    const set = makeReqRes({
      body: { portal: PORTAL_ID, kind: 'reason', raw: 'Slow', label: 'Slow' }
    });
    await setLabelController(set.req, set.res, set.next);
    expect(mockSetLabel).toHaveBeenCalledWith(
      expect.objectContaining({ portal: PORTAL_ID, raw: 'Slow' })
    );
  });

  test('refuse a portal that is not an ID', async () => {
    const { req, res, next } = makeReqRes({ query: { portal: 'acme' } });
    await listLabelsController(req, res, next);
    expect(nextError(next)?.name).toBe('ZodError');
    expect(mockListLabels).not.toHaveBeenCalled();
  });
});

describe('setLabelController', () => {
  test('sets a trimmed label', async () => {
    const { req, res, next } = makeReqRes({
      body: { kind: 'workflow', raw: 'invoice-v2', label: '  Invoices ' }
    });
    await setLabelController(req, res, next);
    expect(mockSetLabel).toHaveBeenCalledWith({
      projectId: 'proj-1',
      kind: 'workflow',
      raw: 'invoice-v2',
      label: 'Invoices'
    });
    expect(res.status).toHaveBeenCalledWith(204);
  });

  test('clears a blank label', async () => {
    const { req, res, next } = makeReqRes({
      body: { kind: 'reason', raw: 'Timeout', label: '   ' }
    });
    await setLabelController(req, res, next);
    expect(mockSetLabel).toHaveBeenCalledWith(
      expect.objectContaining({ label: null })
    );
  });

  test('rejects an unknown kind', async () => {
    const { req, res, next } = makeReqRes({
      body: { kind: 'environment', raw: 'prod', label: 'Production' }
    });
    await setLabelController(req, res, next);
    expect(nextError(next)?.name).toBe('ZodError');
    expect(mockSetLabel).not.toHaveBeenCalled();
  });
});

describe('verifyReportController', () => {
  test('checks a SHA-256 hash, lower-cased', async () => {
    const { req, res, next } = makeReqRes({
      recountUser: undefined,
      recountProject: undefined,
      body: { hash: 'AB'.repeat(32) }
    });
    await verifyReportController(req, res, next);
    expect(mockVerifyIssuedFile).toHaveBeenCalledWith('ab'.repeat(32));
    expect(res.json).toHaveBeenCalledWith({ data: { match: false } });
  });

  test('rejects anything but a hash', async () => {
    const { req, res, next } = makeReqRes({ body: { hash: 'report.pdf' } });
    await verifyReportController(req, res, next);
    expect(nextError(next)?.name).toBe('ZodError');
    expect(mockVerifyIssuedFile).not.toHaveBeenCalled();
  });
});

describe('portal report reads', () => {
  const member = { portal: PORTAL_ID } as Request['recountProjectMember'];

  test("list the portal's reports", async () => {
    const { req, res, next } = makeReqRes({ recountProjectMember: member });
    await listPortalReportsController(req, res, next);
    expect(mockListPortalReports).toHaveBeenCalledWith('proj-1', PORTAL_ID);
    expect(res.json).toHaveBeenCalledWith({
      data: { reports: [], scopedTemplates: 0 }
    });
  });

  test('view and download within the portal', async () => {
    const { req, res, next } = makeReqRes({
      recountProjectMember: member,
      params: { reportId: REPORT_ID }
    });
    const expected = {
      projectId: 'proj-1',
      portalId: PORTAL_ID,
      reportId: REPORT_ID
    };
    await getPortalReportController(req, res, next);
    expect(mockViewPortalReport).toHaveBeenCalledWith(expected);
    await downloadPortalReportController(req, res, next);
    expect(mockGetPortalReportDownloadUrl).toHaveBeenCalledWith(expected);
    expect(res.json).toHaveBeenLastCalledWith({
      data: { url: 'https://s3.example.com/portal-signed' }
    });
  });

  test('are refused without a resolved portal', async () => {
    const { req, res, next } = makeReqRes();
    await listPortalReportsController(req, res, next);
    expect(nextError(next)?.name).toBe('NotFound');
    expect(mockListPortalReports).not.toHaveBeenCalled();
  });
});
