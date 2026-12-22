import { S3Client, type S3ClientConfig } from '@aws-sdk/client-s3';

import { setting, type Env } from './env';

// Object storage: AWS S3, or any S3-compatible store at S3_ENDPOINT.
//
//   S3_ENDPOINT            Unset: AWS S3, with the SDK's own region and credentials.
//   S3_PUBLIC_ENDPOINT     The host in presigned links, if browsers can't reach S3_ENDPOINT.
//   S3_FORCE_PATH_STYLE    true for stores that want the bucket in the path.
//   S3_ACCESS_KEY_ID,
//   S3_SECRET_ACCESS_KEY   Unset: the SDK's usual AWS_* credentials.
//   AWS_REGION             us-east-1 for most non-AWS stores.

export type S3ClientOptions = {
  // Sign links for S3_PUBLIC_ENDPOINT, for when the API reaches the store at an
  // address browsers can't (a container name). Signing makes no request.
  forPresigning?: boolean;
};

export function s3ClientConfig(
  options: S3ClientOptions = {},
  env: Env = process.env
): S3ClientConfig {
  const region = setting(env, 'AWS_REGION');
  const endpoint =
    (options.forPresigning && setting(env, 'S3_PUBLIC_ENDPOINT')) ||
    setting(env, 'S3_ENDPOINT');
  if (!endpoint) {
    return region ? { region } : {};
  }

  const accessKeyId = setting(env, 'S3_ACCESS_KEY_ID');
  const secretAccessKey = setting(env, 'S3_SECRET_ACCESS_KEY');
  return {
    endpoint,
    // Required by the SDK, though most other stores ignore it.
    region: region ?? 'us-east-1',
    forcePathStyle: setting(env, 'S3_FORCE_PATH_STYLE') === 'true',
    ...(accessKeyId && secretAccessKey
      ? { credentials: { accessKeyId, secretAccessKey } }
      : {}),
    // The SDK checksums every upload by default, which not every store accepts.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED'
  };
}

export function createS3Client(
  options: S3ClientOptions = {},
  env: Env = process.env
): S3Client {
  return new S3Client(s3ClientConfig(options, env));
}
