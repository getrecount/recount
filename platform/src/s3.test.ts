import { describe, expect, test } from 'vitest';

import { s3ClientConfig } from './s3';

describe('s3ClientConfig', () => {
  test('leaves AWS S3 to the SDK, with the region when there is one', () => {
    expect(s3ClientConfig({}, {})).toEqual({});
    expect(s3ClientConfig({}, { AWS_REGION: 'eu-west-1' })).toEqual({
      region: 'eu-west-1'
    });
  });

  test('points at another store with its credentials', () => {
    expect(
      s3ClientConfig(
        {},
        {
          S3_ENDPOINT: 'http://seaweedfs:8333',
          S3_FORCE_PATH_STYLE: 'true',
          S3_ACCESS_KEY_ID: 'key',
          S3_SECRET_ACCESS_KEY: 'secret'
        }
      )
    ).toEqual({
      endpoint: 'http://seaweedfs:8333',
      region: 'us-east-1',
      forcePathStyle: true,
      credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED'
    });
  });

  test("leaves credentials to the SDK when the store's aren't both set", () => {
    const config = s3ClientConfig(
      {},
      { S3_ENDPOINT: 'http://seaweedfs:8333', S3_ACCESS_KEY_ID: 'key' }
    );
    expect(config.credentials).toBeUndefined();
    expect(config.forcePathStyle).toBe(false);
  });

  test('treats an empty setting as unset', () => {
    expect(s3ClientConfig({}, { S3_ENDPOINT: '', AWS_REGION: ' ' })).toEqual(
      {}
    );
  });

  test('signs links for the public endpoint, when there is one', () => {
    const env = {
      S3_ENDPOINT: 'http://seaweedfs:8333',
      S3_PUBLIC_ENDPOINT: 'https://files.example.com'
    };
    expect(s3ClientConfig({ forPresigning: true }, env).endpoint).toBe(
      'https://files.example.com'
    );
    expect(s3ClientConfig({}, env).endpoint).toBe('http://seaweedfs:8333');
    expect(
      s3ClientConfig(
        { forPresigning: true },
        { S3_ENDPOINT: 'http://localhost:9002' }
      ).endpoint
    ).toBe('http://localhost:9002');
  });
});
