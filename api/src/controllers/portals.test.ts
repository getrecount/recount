import { describe, test, expect, vi, beforeEach, onTestFinished } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { setPlugins } from '@/plugins';

const mockCreatePortal = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'portal-1', name: 'Acme' }) as unknown)
);
const mockGetPortals = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const mockUpdatePortal = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'portal-1', name: 'Acme' }) as unknown)
);
const mockDeletePortal = vi.hoisted(() => vi.fn(async () => undefined));
const mockAddPortalProject = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'link-1' }) as unknown)
);
const mockUpdatePortalProject = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'link-1' }) as unknown)
);
const mockRemovePortalProject = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('@/services/portals', () => ({
  createPortal: mockCreatePortal,
  getPortals: mockGetPortals,
  updatePortal: mockUpdatePortal,
  deletePortal: mockDeletePortal,
  addPortalProject: mockAddPortalProject,
  updatePortalProject: mockUpdatePortalProject,
  removePortalProject: mockRemovePortalProject
}));

const mockIsUniqueViolation = vi.hoisted(() => vi.fn(() => false));
vi.mock('@/services/database', () => ({
  isUniqueViolation: mockIsUniqueViolation
}));

const mockUploadBrandingAsset = vi.hoisted(() =>
  vi.fn(async () => ({
    hash: 'a'.repeat(64),
    url: 'https://cdn.recount.example.org/team-1/proj-1/hash.png'
  }))
);
vi.mock('@/services/s3', () => ({
  uploadBrandingAsset: mockUploadBrandingAsset
}));

const mockMetadata = vi.hoisted(() => vi.fn());
const mockToBuffer = vi.hoisted(() =>
  vi.fn(async () => Buffer.from('re-encoded'))
);
const mockSharpInstance = vi.hoisted(() => ({
  metadata: mockMetadata,
  resize: vi.fn(function (this: unknown) {
    return this;
  }),
  png: vi.fn(function (this: unknown) {
    return this;
  }),
  timeout: vi.fn(function (this: unknown) {
    return this;
  }),
  toBuffer: mockToBuffer
}));
const mockSharp = vi.hoisted(() => vi.fn(() => mockSharpInstance));
vi.mock('sharp', () => ({ default: mockSharp }));

const {
  addPortalProjectController,
  createPortalController,
  listPortalsController,
  removePortalProjectController,
  updatePortalController,
  updatePortalProjectController,
  deletePortalController,
  requireManager
} = await import('./portals');

const project = { id: 'proj-1', slug: 'my-proj' };
const team = { id: 'team-1', slug: 'my-team' };

function makeFile(overrides: Partial<Express.Multer.File> = {}) {
  return {
    buffer: Buffer.from('img'),
    mimetype: 'image/png',
    ...overrides
  } as Express.Multer.File;
}

function makeReqRes(
  overrides: Partial<Request> & {
    data?: unknown;
    file?: Express.Multer.File;
  } = {}
) {
  const { data, file, ...rest } = overrides;
  const res = {
    json: vi.fn(),
    status: vi.fn(function (this: unknown) {
      return this;
    })
  } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  const req: Partial<Request> = {
    recountProject: project as Request['recountProject'],
    recountTeam: team as Request['recountTeam'],
    params: {},
    body: { data: JSON.stringify(data ?? {}) },
    file,
    ...rest
  };
  return { req: req as Request, res, next };
}

describe('createPortalController', () => {
  beforeEach(() => {
    mockCreatePortal.mockClear();
    mockIsUniqueViolation.mockClear();
    mockIsUniqueViolation.mockReturnValue(false);
    mockUploadBrandingAsset.mockClear();
    mockMetadata.mockReset();
    mockMetadata.mockResolvedValue({ width: 512, height: 512 });
    mockToBuffer.mockClear();
  });

  test('returns 409 Conflict when the portal name/slug already exists in the team', async () => {
    mockCreatePortal.mockRejectedValueOnce(
      new Error('duplicate key value violates unique constraint')
    );
    mockIsUniqueViolation.mockReturnValue(true);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: { name: 'Acme' }
    });
    await createPortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Conflict');
  });

  test('returns 403 for developer role', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'developer',
      data: { name: 'Acme' }
    });
    await createPortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('creates portal for owner role', async () => {
    const portal = { id: 'portal-1', name: 'Acme', slug: 'acme' };
    mockCreatePortal.mockResolvedValueOnce(portal);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: { name: 'Acme' }
    });
    await createPortalController(req, res, next);
    expect(mockCreatePortal).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: team.id, name: 'Acme' })
    );
    expect(res.status as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({
      data: {
        ...portal,
        url: 'http://my-team.localhost:5173/acme'
      }
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with validation error when name is missing', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: {}
    });
    await createPortalController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockCreatePortal).not.toHaveBeenCalled();
  });

  test('calls next with validation error when data is malformed JSON', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'owner' });
    req.body = { data: 'not json' };
    await createPortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(mockCreatePortal).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockCreatePortal.mockRejectedValueOnce(new Error('db error'));
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: { name: 'Acme' }
    });
    await createPortalController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });

  test('uploads an attached logo and passes its hash to createPortal', async () => {
    const portal = { id: 'portal-1', name: 'Acme' };
    mockCreatePortal.mockResolvedValueOnce(portal);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: { name: 'Acme', branding: { background: '#ffffff' } },
      file: makeFile({ mimetype: 'image/jpeg' })
    });
    await createPortalController(req, res, next);
    expect(mockUploadBrandingAsset).toHaveBeenCalledWith(
      expect.objectContaining({ teamSlug: team.slug, contentType: 'image/png' })
    );
    expect(mockCreatePortal).toHaveBeenCalledWith(
      expect.objectContaining({
        branding: {
          logo: 'a'.repeat(64),
          background: '#ffffff'
        }
      })
    );
    expect(next).not.toHaveBeenCalled();
  });

  test('rejects a disallowed logo mimetype without creating the portal', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: { name: 'Acme' },
      file: makeFile({ mimetype: 'image/gif' })
    });
    await createPortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(mockUploadBrandingAsset).not.toHaveBeenCalled();
    expect(mockCreatePortal).not.toHaveBeenCalled();
  });

  // SVGs render with the longest side at 1024px, whatever their declared size.
  test.each([
    { width: 100, height: 30, density: 737.28 },
    { width: 4000, height: 1000, density: 18.432 }
  ])(
    'draws a $width x $height SVG logo to a PNG',
    async ({ width, height, density }) => {
      mockCreatePortal.mockResolvedValueOnce({ id: 'portal-1', name: 'Acme' });
      mockMetadata.mockResolvedValueOnce({ format: 'svg', width, height });
      const file = makeFile({ mimetype: 'image/svg+xml' });
      const { req, res, next } = makeReqRes({
        recountTeamRole: 'owner',
        data: { name: 'Acme' },
        file
      });
      await createPortalController(req, res, next);
      expect(mockSharp).toHaveBeenCalledWith(file.buffer, { density });
      expect(mockUploadBrandingAsset).toHaveBeenCalledWith(
        expect.objectContaining({ contentType: 'image/png' })
      );
      expect(next).not.toHaveBeenCalled();
    }
  );

  test('rejects an undecodable logo image', async () => {
    mockMetadata.mockRejectedValueOnce(new Error('unsupported image format'));
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: { name: 'Acme' },
      file: makeFile()
    });
    await createPortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(mockUploadBrandingAsset).not.toHaveBeenCalled();
  });

  test('rejects a logo exceeding max dimensions', async () => {
    mockMetadata.mockResolvedValueOnce({ width: 2000, height: 512 });
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: { name: 'Acme' },
      file: makeFile()
    });
    await createPortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(mockUploadBrandingAsset).not.toHaveBeenCalled();
  });

  test('leaves branding untouched when no logo file is attached', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      data: {
        name: 'Acme',
        branding: { logo: 'b'.repeat(64) }
      }
    });
    await createPortalController(req, res, next);
    expect(mockUploadBrandingAsset).not.toHaveBeenCalled();
    expect(mockCreatePortal).toHaveBeenCalledWith(
      expect.objectContaining({
        branding: { logo: 'b'.repeat(64) }
      })
    );
    expect(next).not.toHaveBeenCalled();
  });
});

describe('listPortalsController', () => {
  beforeEach(() => {
    mockGetPortals.mockClear();
    mockGetPortals.mockResolvedValue([]);
  });

  test('returns 403 for member role', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'member' });
    await listPortalsController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('returns portals for admin role, each with its address', async () => {
    const acme = { id: 'portal-1', name: 'Acme', slug: 'acme' };
    const globex = { id: 'portal-2', name: 'Globex', slug: 'globex' };
    mockGetPortals.mockResolvedValueOnce([acme, globex]);
    const { req, res, next } = makeReqRes({ recountTeamRole: 'admin' });
    await listPortalsController(req, res, next);
    expect(mockGetPortals).toHaveBeenCalledWith(team.id);
    expect(res.json).toHaveBeenCalledWith({
      data: [
        { ...acme, url: 'http://my-team.localhost:5173/acme' },
        { ...globex, url: 'http://my-team.localhost:5173/globex' }
      ]
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('puts them on another host when a plugin gives one', async () => {
    const acme = { id: 'portal-1', name: 'Acme', slug: 'acme' };
    mockGetPortals.mockResolvedValueOnce([acme]);
    setPlugins([
      {
        name: 'domains',
        portalHosts: {
          teamForHostname: async () => null,
          hostnameForTeam: async (slug) =>
            slug === team.slug ? 'portals.agency.com' : null
        }
      }
    ]);
    onTestFinished(() => setPlugins([]));
    const { req, res, next } = makeReqRes({ recountTeamRole: 'admin' });
    await listPortalsController(req, res, next);
    expect(res.json).toHaveBeenCalledWith({
      data: [{ ...acme, url: 'https://portals.agency.com/acme' }]
    });
  });
});

describe('updatePortalController', () => {
  const validPortalId = '00000000-0000-4000-8000-000000000003';

  beforeEach(() => {
    mockUpdatePortal.mockClear();
    mockUploadBrandingAsset.mockClear();
    mockMetadata.mockReset();
    mockMetadata.mockResolvedValue({ width: 512, height: 512 });
  });

  test('returns 403 for developer role', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'developer',
      params: { portalId: validPortalId },
      data: { name: 'New name' }
    });
    await updatePortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('returns 404 when portal not found', async () => {
    mockUpdatePortal.mockResolvedValueOnce(null);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: validPortalId },
      data: { name: 'New name' }
    });
    await updatePortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
  });

  test('updates portal for owner role', async () => {
    const portal = { id: 'portal-1', name: 'New name', slug: 'acme' };
    mockUpdatePortal.mockResolvedValueOnce(portal);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: validPortalId },
      data: { name: 'New name' }
    });
    await updatePortalController(req, res, next);
    expect(mockUpdatePortal).toHaveBeenCalledWith(
      validPortalId,
      team,
      expect.objectContaining({ name: 'New name' })
    );
    expect(res.json).toHaveBeenCalledWith({
      data: {
        ...portal,
        url: 'http://my-team.localhost:5173/acme'
      }
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with validation error for non-uuid portalId', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: 'not-a-uuid' },
      data: { name: 'New name' }
    });
    await updatePortalController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockUpdatePortal).not.toHaveBeenCalled();
  });

  test('replaces the logo when a new file is attached, keeping the colors', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: validPortalId },
      data: {
        name: 'Acme',
        branding: { logo: 'c'.repeat(64), accent: '#123456' }
      },
      file: makeFile()
    });
    await updatePortalController(req, res, next);
    expect(mockUploadBrandingAsset).toHaveBeenCalledTimes(1);
    expect(mockUpdatePortal).toHaveBeenCalledWith(
      validPortalId,
      team,
      expect.objectContaining({
        branding: { logo: 'a'.repeat(64), accent: '#123456' }
      })
    );
  });

  test('removes a logo when it is explicitly set to null with no file attached', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: validPortalId },
      data: { name: 'Acme', branding: { logo: null } }
    });
    await updatePortalController(req, res, next);
    expect(mockUploadBrandingAsset).not.toHaveBeenCalled();
    expect(mockUpdatePortal).toHaveBeenCalledWith(
      validPortalId,
      team,
      expect.objectContaining({ branding: { logo: null } })
    );
  });
});

describe('deletePortalController', () => {
  const validPortalId = '00000000-0000-4000-8000-000000000004';

  beforeEach(() => {
    mockDeletePortal.mockClear();
  });

  test('returns 403 for developer role', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'developer',
      params: { portalId: validPortalId }
    });
    await deletePortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('deletes portal for owner role and returns null', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: validPortalId }
    });
    await deletePortalController(req, res, next);
    expect(mockDeletePortal).toHaveBeenCalledWith(validPortalId, team);
    expect(res.json).toHaveBeenCalledWith({ data: null });
    expect(next).not.toHaveBeenCalled();
  });

  test('propagates Conflict error from service when portal still referenced', async () => {
    mockDeletePortal.mockRejectedValueOnce(
      new ApiError(
        'Conflict',
        'Reassign or remove portal users before deleting this portal'
      )
    );
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: validPortalId }
    });
    await deletePortalController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Conflict');
  });
});

describe('requireManager', () => {
  test('calls next with a Forbidden error for non-manager roles', () => {
    const { req, next } = makeReqRes({ recountTeamRole: 'developer' });
    requireManager(req, {} as Response, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('calls next with no error for owner/admin roles', () => {
    const { req, next } = makeReqRes({ recountTeamRole: 'owner' });
    requireManager(req, {} as Response, next);
    expect(next).toHaveBeenCalledWith();
  });
});

describe("a portal's projects", () => {
  const portalId = '00000000-0000-4000-8000-000000000001';
  const portalProjectId = '00000000-0000-4000-8000-000000000002';
  const projectId = '00000000-0000-4000-8000-000000000003';

  beforeEach(() => {
    mockAddPortalProject.mockClear();
    mockUpdatePortalProject.mockClear();
    mockRemovePortalProject.mockClear();
  });

  test("adds one of the team's projects, with what the portal calls it", async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'admin',
      params: { portalId },
      body: {
        projectId,
        label: ' Your booking app ',
        description: '',
        metadataFilter: { customer: 'acme' },
        sharedWorkflows: ['refresh', 'refresh']
      }
    });
    await addPortalProjectController(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(mockAddPortalProject).toHaveBeenCalledWith(portalId, team.id, {
      projectId,
      label: 'Your booking app',
      description: null,
      metadataFilter: { customer: 'acme' },
      sharedWorkflows: ['refresh']
    });
    expect(res.status as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(201);
  });

  test('is for owners and admins', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'developer',
      params: { portalId },
      body: { projectId }
    });
    await addPortalProjectController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockAddPortalProject).not.toHaveBeenCalled();
  });

  test('renames one, and 404s one the portal does not show', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId, portalProjectId },
      body: { label: 'Payments' }
    });
    await updatePortalProjectController(req, res, next);
    expect(mockUpdatePortalProject).toHaveBeenCalledWith(
      portalProjectId,
      portalId,
      team.id,
      { label: 'Payments' }
    );

    mockUpdatePortalProject.mockResolvedValueOnce(null);
    const missing = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId, portalProjectId },
      body: { label: 'Payments' }
    });
    await updatePortalProjectController(missing.req, missing.res, missing.next);
    const err = (missing.next as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
  });

  test('removes one', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId, portalProjectId }
    });
    await removePortalProjectController(req, res, next);
    expect(mockRemovePortalProject).toHaveBeenCalledWith(
      portalProjectId,
      portalId,
      team.id
    );
    expect(res.json).toHaveBeenCalledWith({ data: null });
  });
});
