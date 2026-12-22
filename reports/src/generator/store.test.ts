import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { MemoryS3 } from 'db/testFixtures';
import { PART_BYTES, s3Store } from './store';

describe('s3Store uploads', () => {
  it('puts a file smaller than a part in one request', async () => {
    const s3 = new MemoryS3();
    const upload = s3Store(s3, 'assets').upload('a.csv', 'text/csv');
    await upload.write(Buffer.from('a,b\n'));
    await upload.write(Buffer.from('1,2\n'));
    await upload.finish();
    assert.equal(s3.objects.get('a.csv')?.toString(), 'a,b\n1,2\n');
    assert.deepEqual(s3.calls, ['PutObjectCommand']);
  });

  it('sends a large file a part at a time, whole at the end', async () => {
    const s3 = new MemoryS3();
    const upload = s3Store(s3, 'assets').upload('big.csv', 'text/csv');
    const chunk = Buffer.alloc(PART_BYTES / 2, 'x');
    for (let i = 0; i < 5; i++) {
      await upload.write(chunk);
    }
    // Two whole parts sent while writing; the rest only at the end.
    assert.equal(s3.calls.filter((c) => c === 'UploadPartCommand').length, 2);
    assert.equal(s3.objects.has('big.csv'), false);
    await upload.finish();
    assert.equal(s3.objects.get('big.csv')?.length, chunk.length * 5);
    assert.deepEqual(s3.calls, [
      'CreateMultipartUploadCommand',
      'UploadPartCommand',
      'UploadPartCommand',
      'UploadPartCommand',
      'CompleteMultipartUploadCommand'
    ]);
  });

  it('aborts an upload cut short, leaving nothing', async () => {
    const s3 = new MemoryS3();
    const upload = s3Store(s3, 'assets').upload('big.csv', 'text/csv');
    await upload.write(Buffer.alloc(PART_BYTES, 'x'));
    await upload.abort();
    assert.equal(s3.uploads.size, 0);
    assert.equal(s3.objects.has('big.csv'), false);
  });

  it('deletes keys in batches S3 accepts', async () => {
    const s3 = new MemoryS3();
    const store = s3Store(s3, 'assets');
    const keys = Array.from({ length: 1001 }, (_, i) => `k${i}`);
    for (const key of keys) {
      s3.objects.set(key, Buffer.from('x'));
    }
    s3.calls.length = 0;
    await store.delete(keys);
    assert.equal(s3.objects.size, 0);
    assert.deepEqual(s3.calls, [
      'DeleteObjectsCommand',
      'DeleteObjectsCommand'
    ]);
  });

  it('throws when S3 reports a key it could not delete', async () => {
    const s3 = new MemoryS3();
    const store = s3Store(s3, 'assets');
    s3.objects.set('k', Buffer.from('x'));
    s3.failDeletes = 'report';
    await assert.rejects(store.delete(['k']), /Couldn't delete 1 file/);
  });
});
