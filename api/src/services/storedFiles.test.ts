import { beforeEach, describe, expect, test, vi } from 'vitest';
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';

const mockSend = vi.hoisted(() => vi.fn());

vi.mock('./s3', () => ({ s3: { send: mockSend } }));

process.env.ASSETS_BUCKET = 'assets';
const { deleteFiles } = await import('./storedFiles');

beforeEach(() => {
  mockSend.mockReset();
});

const deletedKeys = () =>
  mockSend.mock.calls
    .map(([c]) => c)
    .filter((c) => c instanceof DeleteObjectsCommand)
    .flatMap((c) => c.input.Delete!.Objects!)
    .map((o) => o.Key);

describe('deleteFiles', () => {
  test('deletes every page of files under each path', async () => {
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

    await deleteFiles(['reports/p/r/']);
    expect(deletedKeys()).toEqual(['reports/p/r/a.json', 'reports/p/r/b.pdf']);
  });

  test("carries on with the rest when one can't be deleted", async () => {
    mockSend.mockImplementation(async (command: unknown) => {
      if (command instanceof ListObjectsV2Command) {
        if (command.input.Prefix === 'reports/a/') {
          throw new Error('s3 down');
        }
        return { Contents: [{ Key: 'reports/b/x.pdf' }] };
      }
      return { Errors: [] };
    });

    await expect(
      deleteFiles(['reports/a/', 'reports/b/'])
    ).resolves.toBeUndefined();
    expect(deletedKeys()).toEqual(['reports/b/x.pdf']);
  });
});
