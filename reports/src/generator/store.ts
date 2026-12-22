import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  UploadPartCommand,
  type S3Client
} from '@aws-sdk/client-s3';

// Written a chunk at a time, so large files are never held in memory.
export type FileUpload = {
  write(chunk: Buffer): Promise<void>;
  finish(): Promise<void>;
  abort(): Promise<void>;
};

export type Store = {
  put(key: string, body: string | Buffer, contentType: string): Promise<void>;
  upload(key: string, contentType: string): FileUpload;
  get(key: string): Promise<string>;
  delete(keys: string[]): Promise<void>;
};

// S3's minimum part is 5 MiB (bar the last). Smaller files are a single PUT.
export const PART_BYTES = 8 * 1024 * 1024;

// S3 deletes at most 1,000 keys a request.
const DELETE_BATCH = 1000;

export function s3Store(s3: Pick<S3Client, 'send'>, bucket: string): Store {
  return {
    async put(key, body, contentType) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType
        })
      );
    },
    upload(key, contentType) {
      return multipartUpload(s3, bucket, key, contentType);
    },
    async get(key) {
      const object = await s3.send(
        new GetObjectCommand({ Bucket: bucket, Key: key })
      );
      return object.Body!.transformToString();
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += DELETE_BATCH) {
        const result = await s3.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: keys.slice(i, i + DELETE_BATCH).map((Key) => ({ Key })),
              Quiet: true
            }
          })
        );
        // Quiet mode reports a key it couldn't delete rather than throwing.
        const failed = result.Errors ?? [];
        if (failed.length > 0) {
          throw new Error(
            `Couldn't delete ${failed.length} file(s), e.g. ${failed[0].Key}`
          );
        }
      }
    }
  };
}

// The multipart upload only starts once a whole part is ready; smaller files
// are put in one request.
function multipartUpload(
  s3: Pick<S3Client, 'send'>,
  bucket: string,
  key: string,
  contentType: string
): FileUpload {
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let uploadId: string | null = null;
  const parts: { ETag: string; PartNumber: number }[] = [];

  async function sendPart(body: Buffer) {
    if (uploadId === null) {
      const created = await s3.send(
        new CreateMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          ContentType: contentType
        })
      );
      uploadId = created.UploadId!;
    }
    const partNumber = parts.length + 1;
    const sent = await s3.send(
      new UploadPartCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        Body: body
      })
    );
    parts.push({ ETag: sent.ETag!, PartNumber: partNumber });
  }

  function takePending(): Buffer {
    const body = Buffer.concat(pending, pendingBytes);
    pending = [];
    pendingBytes = 0;
    return body;
  }

  return {
    async write(chunk) {
      pending.push(chunk);
      pendingBytes += chunk.length;
      if (pendingBytes >= PART_BYTES) {
        await sendPart(takePending());
      }
    },
    async finish() {
      if (uploadId === null) {
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: takePending(),
            ContentType: contentType
          })
        );
        return;
      }
      if (pendingBytes > 0) {
        await sendPart(takePending());
      }
      await s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: { Parts: parts }
        })
      );
    },
    async abort() {
      pending = [];
      pendingBytes = 0;
      if (uploadId !== null) {
        await s3.send(
          new AbortMultipartUploadCommand({
            Bucket: bucket,
            Key: key,
            UploadId: uploadId
          })
        );
      }
    }
  };
}
