import { expect, test, vi } from 'vitest';
import * as schema from 'db';

const send = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
vi.mock('platform/s3', () => ({ createS3Client: () => ({ send }) }));

process.env.ASSETS_BUCKET = 'assets';
process.env.CDN_BASE_URL = 'https://cdn.example.com';
const { default: db } = await import('./database');
const { uploadBrandingAsset } = await import('./s3');

const upload = () =>
  uploadBrandingAsset({
    teamSlug: 'acme',
    buffer: Buffer.from('logo'),
    contentType: 'image/png'
  });
const queued = async () =>
  (await db.select().from(schema.pendingDeletions)).map((d) => d.path);

test('uploading a logo that was deleted stops the purge job deleting it, unless the upload fails', async () => {
  const { hash } = await upload();
  const key = schema.brandingKey('acme', hash);
  await schema.queueFileDeletions(db, [key, 'reports/p/']);

  send.mockRejectedValueOnce(new Error('s3 down'));
  await expect(upload()).rejects.toThrow('s3 down');
  expect((await queued()).sort()).toEqual([key, 'reports/p/'].sort());

  await upload();
  expect(await queued()).toEqual(['reports/p/']);
});
