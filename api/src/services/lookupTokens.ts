import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  sign as signData,
  type KeyObject,
  type webcrypto
} from 'node:crypto';
import {
  GetPublicKeyCommand,
  KMSClient,
  SignCommand
} from '@aws-sdk/client-kms';

// Short-lived JWTs the viewer's browser sends to a team's lookup endpoint,
// signed with a key only Recount holds. Endpoints verify them against
// /.well-known/jwks.json, so there's no per-lookup secret to manage.
//
// In production keys live in AWS KMS (LOOKUP_SIGNING_KMS_KEY_IDS: the signer
// first, then others to publish during rotation). In development,
// LOOKUP_SIGNING_PRIVATE_KEY (PEM), or one generated at startup.

export const LOOKUP_TOKEN_TTL_SECONDS = 60;
const ALG = 'RS256';

export type PublicJwk = webcrypto.JsonWebKey & {
  kid: string;
  alg: string;
  use: string;
};

type Signer = {
  publicJwk: PublicJwk;
  sign: (data: Buffer) => Promise<Buffer>;
};

export class LookupSigningUnavailable extends Error {
  constructor() {
    super('LOOKUP_SIGNING_KMS_KEY_IDS is not set');
  }
}

// RFC 7638: a key's id is the hash of its public part.
function thumbprint(jwk: webcrypto.JsonWebKey): string {
  const canonical = JSON.stringify({ e: jwk.e, kty: jwk.kty, n: jwk.n });
  return createHash('sha256').update(canonical).digest('base64url');
}

function publicJwk(key: KeyObject): PublicJwk {
  const jwk = key.export({ format: 'jwk' });
  return {
    kty: jwk.kty,
    n: jwk.n,
    e: jwk.e,
    kid: thumbprint(jwk),
    alg: ALG,
    use: 'sig'
  };
}

function localSigner(privateKey: KeyObject): Signer {
  return {
    publicJwk: publicJwk(createPublicKey(privateKey)),
    sign: async (data) => signData('sha256', data, privateKey)
  };
}

async function kmsSigner(client: KMSClient, keyId: string): Promise<Signer> {
  const { PublicKey } = await client.send(
    new GetPublicKeyCommand({ KeyId: keyId })
  );
  if (!PublicKey) {
    throw new Error(`KMS key ${keyId} has no public key`);
  }
  const key = createPublicKey({
    key: Buffer.from(PublicKey),
    format: 'der',
    type: 'spki'
  });
  return {
    publicJwk: publicJwk(key),
    sign: async (data) => {
      const { Signature } = await client.send(
        new SignCommand({
          KeyId: keyId,
          Message: createHash('sha256').update(data).digest(),
          MessageType: 'DIGEST',
          SigningAlgorithm: 'RSASSA_PKCS1_V1_5_SHA_256'
        })
      );
      if (!Signature) {
        throw new Error(`KMS key ${keyId} returned no signature`);
      }
      return Buffer.from(Signature);
    }
  };
}

// The first signs. Loaded once.
async function loadSigners(): Promise<Signer[]> {
  const kmsKeys = (process.env.LOOKUP_SIGNING_KMS_KEY_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (kmsKeys.length > 0) {
    const client = new KMSClient({});
    return Promise.all(kmsKeys.map((id) => kmsSigner(client, id)));
  }
  const pem = process.env.LOOKUP_SIGNING_PRIVATE_KEY;
  if (pem) {
    return [localSigner(createPrivateKey(pem.replace(/\\n/g, '\n')))];
  }
  if (process.env.NODE_ENV === 'production') {
    throw new LookupSigningUnavailable();
  }
  return [
    localSigner(generateKeyPairSync('rsa', { modulusLength: 3072 }).privateKey)
  ];
}

let signers: Promise<Signer[]> | null = null;

function getSigners(): Promise<Signer[]> {
  signers ??= loadSigners().catch((err) => {
    // Retry next time rather than failing for good.
    signers = null;
    throw err;
  });
  return signers;
}

export function resetLookupSigners() {
  signers = null;
}

// RFC 7517.
export async function lookupJwks(): Promise<{ keys: PublicJwk[] }> {
  return { keys: (await getSigners()).map((s) => s.publicJwk) };
}

export type LookupClaims = {
  // The key the button is on, and its value.
  key: string;
  value: string;
  // Every key the lookup sends, including that one.
  values: Record<string, string>;
  trace: {
    id: string;
    name: string;
    environment: string | null;
    dateCreated: string;
  };
  viewer: { email: string; portal: boolean };
};

// Each URL has its own audience, so a token for one URL is refused by every other.
export function lookupAudience(id: string): string {
  return `rlk_${id}`;
}

export function lookupIssuer(): string {
  return new URL(process.env.API_URL ?? 'http://localhost:8080').origin;
}

const segment = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

export async function lookupToken(
  audience: string,
  claims: LookupClaims,
  now: number = Date.now()
): Promise<string> {
  const [signer] = await getSigners();
  const iat = Math.floor(now / 1000);
  const header = segment({ alg: ALG, typ: 'JWT', kid: signer.publicJwk.kid });
  const payload = segment({
    iss: lookupIssuer(),
    aud: audience,
    iat,
    exp: iat + LOOKUP_TOKEN_TTL_SECONDS,
    jti: randomUUID(),
    ...claims
  });
  const signature = await signer.sign(Buffer.from(`${header}.${payload}`));
  return `${header}.${payload}.${signature.toString('base64url')}`;
}
