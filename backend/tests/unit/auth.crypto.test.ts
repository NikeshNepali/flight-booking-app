import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createPkcePair,
  decrypt,
  deriveKey,
  encrypt,
  randomId,
  safeEqualString,
  sign,
  unsign,
} from '../../src/utils/crypto.js';

const SECRET = 'a-master-secret-that-is-long-enough-for-tests';

describe('deriveKey (HKDF-SHA256)', () => {
  it('derives a stable 256-bit key per purpose', () => {
    const a = deriveKey(SECRET, 'session-signing');
    expect(a).toHaveLength(32);
    expect(deriveKey(SECRET, 'session-signing').equals(a)).toBe(true);
  });

  it('derives different keys for different purposes and secrets', () => {
    const signing = deriveKey(SECRET, 'session-signing');
    expect(deriveKey(SECRET, 'session-encryption').equals(signing)).toBe(false);
    expect(deriveKey(SECRET, 'oauth-transaction').equals(signing)).toBe(false);
    expect(deriveKey(`${SECRET}x`, 'session-signing').equals(signing)).toBe(false);
  });
});

describe('sign / unsign (HMAC-SHA256)', () => {
  const key = deriveKey(SECRET, 'session-signing');

  it('round-trips a value', () => {
    const signed = sign('abc123', key);
    expect(signed).toMatch(/^abc123\.[A-Za-z0-9_-]{43}$/);
    expect(unsign(signed, key)).toBe('abc123');
  });

  it('rejects tampered values, tampered signatures, other keys and malformed input', () => {
    const signed = sign('abc123', key);
    expect(unsign(signed.replace('abc123', 'abc124'), key)).toBeNull();
    expect(unsign(`${signed.slice(0, -1)}${signed.endsWith('A') ? 'B' : 'A'}`, key)).toBeNull();
    expect(
      unsign(signed, deriveKey('another-secret-that-is-long-enough!!', 'session-signing')),
    ).toBeNull();
    expect(unsign('no-signature', key)).toBeNull();
    expect(unsign('.onlysignature', key)).toBeNull();
    expect(unsign(`${signed}extra`, key)).toBeNull();
  });
});

describe('encrypt / decrypt (AES-256-GCM)', () => {
  const key = deriveKey(SECRET, 'session-encryption');

  it('round-trips and never repeats ciphertext (random IV)', () => {
    const a = encrypt('{"ip":"203.0.113.9"}', key, 'ctx');
    const b = encrypt('{"ip":"203.0.113.9"}', key, 'ctx');
    expect(a).not.toBe(b);
    expect(a).not.toContain('203.0.113.9');
    expect(decrypt(a, key, 'ctx')).toBe('{"ip":"203.0.113.9"}');
  });

  it('detects tampering, wrong associated data, wrong key and truncation', () => {
    const token = encrypt('secret data', key, 'session-1');
    const bytes = Buffer.from(token, 'base64url');
    bytes[14] = bytes[14]! ^ 0xff;
    expect(decrypt(bytes.toString('base64url'), key, 'session-1')).toBeNull();
    expect(decrypt(token, key, 'session-2')).toBeNull(); // can't be moved to another session
    expect(decrypt(token, deriveKey(SECRET, 'oauth-transaction'), 'session-1')).toBeNull();
    expect(decrypt(token.slice(0, 20), key, 'session-1')).toBeNull();
    expect(decrypt('%%%not-base64%%%', key)).toBeNull();
  });
});

describe('random ids, PKCE and constant-time comparison', () => {
  it('generates unique 256-bit ids', () => {
    const ids = new Set(Array.from({ length: 100 }, randomId));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('creates a PKCE S256 pair (challenge = base64url(sha256(verifier)))', () => {
    const { verifier, challenge } = createPkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/); // RFC 7636: 43-128 characters
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });

  it('compares strings safely', () => {
    expect(safeEqualString('state-1', 'state-1')).toBe(true);
    expect(safeEqualString('state-1', 'state-2')).toBe(false);
    expect(safeEqualString('short', 'longer-value')).toBe(false);
    expect(safeEqualString('', '')).toBe(false);
  });
});
