import { describe, test, expect, vi, beforeEach } from 'vitest';
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';

const mockSend = vi.hoisted(() => vi.fn());

vi.mock('./s3', () => ({ s3: { send: mockSend } }));
vi.mock('./database', () => ({ default: {} }));

process.env.ASSETS_BUCKET = 'assets';
const { deleteReportFiles, reportPrefix } = await import('./reportFiles');

beforeEach(() => {
  mockSend.mockReset();
});

describe('deleteReportFiles', () => {
  test('deletes every page of files under each prefix', async () => {
    mockSend.mockImplementation(async (command: unknown) => {
      if (command instanceof ListObjectsV2Command) {
        return command.input.ContinuationToken
          ? { Contents: [{ Key: 'reports/p/r/b.pdf' }], IsTruncated: false }
          : {
              Contents: [{ Key: 'reports/p/r/a.json' }],
              IsTruncated: true,
              NextContinuationToken: 'next'
            };
      }
      return { Errors: [] };
    });

    expect(await deleteReportFiles([reportPrefix('p', 'r')])).toBe(true);

    const deleted = mockSend.mock.calls
      .map(([c]) => c)
      .filter((c) => c instanceof DeleteObjectsCommand)
      .flatMap((c) => c.input.Delete!.Objects!)
      .map((o) => o.Key);
    expect(deleted).toEqual(['reports/p/r/a.json', 'reports/p/r/b.pdf']);
  });

  test("doesn't throw when S3 fails", async () => {
    mockSend.mockRejectedValue(new Error('s3 down'));
    await expect(deleteReportFiles(['reports/p/'])).resolves.toBe(false);
  });
});
