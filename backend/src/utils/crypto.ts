import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/** 256-bit random token, URL-safe. Only its SHA-256 hash is stored. */
export function generateLookupToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && bufA.length > 0 && timingSafeEqual(bufA, bufB);
}

export function hmacSha256Hex(secret: string, payload: string | Buffer): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

// ---------------------------------------------------------------------------------------------
// Session cryptography
// ---------------------------------------------------------------------------------------------

/** Distinct keys for distinct purposes, all derived from one master secret (HKDF-SHA256). */
export type KeyPurpose = 'session-signing' | 'session-encryption' | 'oauth-transaction';

export function deriveKey(masterSecret: string, purpose: KeyPurpose): Buffer {
  return Buffer.from(hkdfSync('sha256', masterSecret, 'skyroute-v1', purpose, 32));
}

/** 256 bits of randomness, base64url-encoded (43 characters). */
export function randomId(): string {
  return randomBytes(32).toString('base64url');
}

/** Appends an HMAC-SHA256 signature: "<value>.<signature>". */
export function sign(value: string, key: Buffer): string {
  const signature = createHmac('sha256', key).update(value).digest('base64url');
  return `${value}.${signature}`;
}

/** Returns the original value if the signature is valid, otherwise null. Constant-time compare. */
export function unsign(signed: string, key: Buffer): string | null {
  const dot = signed.lastIndexOf('.');
  if (dot <= 0) return null;
  const value = signed.slice(0, dot);
  const expected = Buffer.from(sign(value, key).slice(dot + 1));
  const actual = Buffer.from(signed.slice(dot + 1));
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? value : null;
}

/**
 * Authenticated encryption (AES-256-GCM). Output: base64url(iv[12] | ciphertext | tag[16]).
 * `associatedData` binds the ciphertext to a context (e.g. the session id hash) so it can't be
 * moved to another record.
 */
export function encrypt(plaintext: string, key: Buffer, associatedData = ''): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(associatedData));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString('base64url');
}

/** Returns the plaintext, or null if the data was tampered with, truncated or uses another key. */
export function decrypt(token: string, key: Buffer, associatedData = ''): string | null {
  try {
    const data = Buffer.from(token, 'base64url');
    if (data.length < 12 + 16) return null;
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(associatedData));
    decipher.setAuthTag(data.subarray(data.length - 16));
    return Buffer.concat([
      decipher.update(data.subarray(12, data.length - 16)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/** PKCE (RFC 7636): random verifier and its S256 challenge. */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/** Constant-time comparison of two strings (e.g. OAuth state values). */
export function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && bufA.length > 0 && timingSafeEqual(bufA, bufB);
}
