import {
  createPublicKey,
  generateKeyPairSync,
  privateEncrypt,
  constants,
  verify,
  type KeyObject
} from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// A stand-in KMS that signs a SHA-256 digest as RSASSA-PKCS1-v1_5, so its
// signatures verify like the real thing's.
const kms = vi.hoisted(() => ({
  keys: new Map<string, import('node:crypto').KeyObject>(),
  send: vi.fn()
}));
vi.mock('@aws-sdk/client-kms', () => ({
  KMSClient: class {
    send = kms.send;
  },
  GetPublicKeyCommand: class {
    kind = 'GetPublicKey';
    constructor(public input: { KeyId: string }) {}
  },
  SignCommand: class {
    kind = 'Sign';
    constructor(
      public input: { KeyId: string; Message: Buffer; MessageType: string }
    ) {}
  }
}));

const {
  LOOKUP_TOKEN_TTL_SECONDS,
  LookupSigningUnavailable,
  lookupAudience,
  lookupJwks,
  lookupToken,
  resetLookupSigners
} = await import('./lookupTokens');

const SHA256_DIGEST_INFO = Buffer.from(
  '3031300d060960864801650304020105000420',
  'hex'
);
const LOOKUP_ID = 'a1b2c3d4-e5f6-4890-abcd-ef1234567890';
const AUDIENCE = `rlk_${LOOKUP_ID}`;
const NOW = Date.UTC(2026, 11, 17, 9, 0, 0);
const claims = {
  key: 'Customer ID',
  value: 'cus_42',
  values: { 'Customer ID': 'cus_42' },
  trace: {
    id: 'b1b2c3d4-e5f6-4890-abcd-ef1234567890',
    name: 'Order review',
    environment: 'production',
    dateCreated: '2026-12-03T14:32:08.000Z'
  },
  viewer: { email: 'avery@example.com', portal: false }
};

function decode(token: string) {
  const [header, payload, signature] = token.split('.');
  return {
    header: JSON.parse(Buffer.from(header, 'base64url').toString()),
    payload: JSON.parse(Buffer.from(payload, 'base64url').toString()),
    signed: Buffer.from(`${header}.${payload}`),
    signature: Buffer.from(signature, 'base64url')
  };
}

// Verifies with the published key its header names, as an endpoint would.
async function checks(token: string): Promise<boolean> {
  const { header, signed, signature } = decode(token);
  const { keys } = await lookupJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') {
    return false;
  }
  const key = createPublicKey({ key: jwk, format: 'jwk' });
  return verify('sha256', signed, key, signature);
}

const rsa = () => generateKeyPairSync('rsa', { modulusLength: 3072 });

beforeEach(() => {
  resetLookupSigners();
  vi.stubEnv('API_URL', 'https://api.recount.example');
  vi.stubEnv('LOOKUP_SIGNING_KMS_KEY_IDS', '');
  vi.stubEnv('LOOKUP_SIGNING_PRIVATE_KEY', '');
  kms.keys.clear();
  kms.send.mockReset();
  kms.send.mockImplementation(
    async (command: {
      kind: string;
      input: { KeyId: string; Message: Buffer };
    }) => {
      const key = kms.keys.get(command.input.KeyId)!;
      if (command.kind === 'GetPublicKey') {
        return {
          PublicKey: createPublicKey(key).export({
            format: 'der',
            type: 'spki'
          })
        };
      }
      return {
        Signature: privateEncrypt(
          { key, padding: constants.RSA_PKCS1_PADDING },
          Buffer.concat([SHA256_DIGEST_INFO, command.input.Message])
        )
      };
    }
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetLookupSigners();
});

describe('lookupToken', () => {
  test('says what is looked up, for whom, briefly, for one audience', async () => {
    const token = await lookupToken(AUDIENCE, claims, NOW);
    const { header, payload } = decode(token);
    const iat = NOW / 1000;

    expect(header).toMatchObject({ alg: 'RS256', typ: 'JWT' });
    expect(payload).toEqual({
      iss: 'https://api.recount.example',
      aud: `rlk_${LOOKUP_ID}`,
      iat,
      exp: iat + LOOKUP_TOKEN_TTL_SECONDS,
      jti: expect.stringMatching(/^[0-9a-f-]{36}$/),
      ...claims
    });
    expect(lookupAudience(LOOKUP_ID)).toBe(AUDIENCE);
  });

  test('checks out with the published key', async () => {
    const token = await lookupToken(AUDIENCE, claims, NOW);
    expect(await checks(token)).toBe(true);
    // Changed after signing, it doesn't.
    const [h, , s] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...decode(token).payload, value: 'cus_43' })
    ).toString('base64url');
    expect(await checks(`${h}.${forged}.${s}`)).toBe(false);
  });

  test('is never the same twice', async () => {
    const one = decode(await lookupToken(AUDIENCE, claims, NOW));
    const two = decode(await lookupToken(AUDIENCE, claims, NOW));
    expect(one.payload.jti).not.toBe(two.payload.jti);
  });
});

describe('signing keys', () => {
  test('signs with the configured key, published under its thumbprint', async () => {
    const { privateKey } = rsa();
    vi.stubEnv(
      'LOOKUP_SIGNING_PRIVATE_KEY',
      privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
    );
    const { keys } = await lookupJwks();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: 'RSA', alg: 'RS256', use: 'sig' });
    // No private part.
    expect(keys[0]).not.toHaveProperty('d');

    resetLookupSigners();
    const again = await lookupJwks();
    expect(again.keys[0].kid).toBe(keys[0].kid);
    expect(await checks(await lookupToken(AUDIENCE, claims))).toBe(true);
  });

  test('signs in KMS with the first key, and publishes them all', async () => {
    const current: KeyObject = rsa().privateKey;
    const previous: KeyObject = rsa().privateKey;
    kms.keys.set('key-current', current);
    kms.keys.set('key-previous', previous);
    vi.stubEnv('LOOKUP_SIGNING_KMS_KEY_IDS', 'key-current, key-previous');

    const token = await lookupToken(AUDIENCE, claims, NOW);

    const { keys } = await lookupJwks();
    expect(keys).toHaveLength(2);
    expect(decode(token).header.kid).toBe(keys[0].kid);
    expect(await checks(token)).toBe(true);
    const signs = kms.send.mock.calls
      .map(([c]) => c)
      .filter((c) => c.kind === 'Sign');
    expect(signs).toHaveLength(1);
    expect(signs[0].input).toMatchObject({
      KeyId: 'key-current',
      MessageType: 'DIGEST',
      SigningAlgorithm: 'RSASSA_PKCS1_V1_5_SHA_256'
    });
  });

  test('needs a KMS key in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(lookupJwks()).rejects.toBeInstanceOf(LookupSigningUnavailable);
    // And tries again once there is one.
    kms.keys.set('key-current', rsa().privateKey);
    vi.stubEnv('LOOKUP_SIGNING_KMS_KEY_IDS', 'key-current');
    expect((await lookupJwks()).keys).toHaveLength(1);
  });
});
