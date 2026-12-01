import {
  decrypt,
  deriveKey,
  encrypt,
  hashToken,
  randomId,
  sign,
  unsign,
} from '../../utils/crypto.js';
import type { AuthRepository } from './auth.repository.js';
import type { AuthContext, SessionContext } from './auth.types.js';

/** lastSeenAt is written at most this often, to avoid a database write on every request. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export interface SessionServiceOptions {
  repository: AuthRepository;
  secret: string;
  ttlHours: number;
  idleHours: number;
  now?: () => Date;
}

/**
 * Server-side sessions protected with cryptography:
 * - the session id is 256 bits of randomness;
 * - the cookie carries the id plus an HMAC-SHA256 signature (tampered cookies are rejected
 *   before touching the database);
 * - the database stores only SHA-256(id), so a database leak doesn't expose usable sessions;
 * - session metadata is encrypted with AES-256-GCM, bound to the session's id hash.
 */
export function createSessionService(options: SessionServiceOptions) {
  const { repository, ttlHours, idleHours } = options;
  const now = options.now ?? (() => new Date());
  const signingKey = deriveKey(options.secret, 'session-signing');
  const encryptionKey = deriveKey(options.secret, 'session-encryption');
  const ttlMs = ttlHours * 3_600_000;
  const idleMs = idleHours * 3_600_000;

  function readContext(encrypted: string, idHash: string): SessionContext | null {
    const json = decrypt(encrypted, encryptionKey, idHash);
    if (!json) return null;
    try {
      return JSON.parse(json) as SessionContext;
    } catch {
      return null;
    }
  }

  return {
    ttlMs,

    /** Creates a session and returns the signed cookie value. */
    async create(userId: string, context: SessionContext): Promise<string> {
      const id = randomId();
      const idHash = hashToken(id);
      const createdAt = now();
      await repository.deleteExpiredSessions(createdAt, new Date(createdAt.getTime() - idleMs));
      await repository.insertSession({
        idHash,
        userId,
        context: encrypt(JSON.stringify(context), encryptionKey, idHash),
        createdAt,
        lastSeenAt: createdAt,
        expiresAt: new Date(createdAt.getTime() + ttlMs),
      });
      return sign(id, signingKey);
    },

    /** Returns the user and session for a cookie value, or null if invalid, expired or idle. */
    async verify(cookieValue: string | undefined): Promise<AuthContext | null> {
      if (!cookieValue) return null;
      const id = unsign(cookieValue, signingKey);
      if (!id) return null;
      const idHash = hashToken(id);
      const stored = await repository.findSession(idHash);
      if (!stored) return null;

      const current = now();
      const expired = stored.expiresAt.getTime() <= current.getTime();
      const idle = current.getTime() - stored.lastSeenAt.getTime() > idleMs;
      if (expired || idle) {
        await repository.deleteSession(idHash);
        return null;
      }

      const user = await repository.findUserById(stored.userId);
      if (!user) {
        await repository.deleteSession(idHash);
        return null;
      }

      let lastSeenAt = stored.lastSeenAt;
      if (current.getTime() - stored.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
        lastSeenAt = current;
        await repository.touchSession(idHash, current);
      }

      return {
        user,
        session: {
          idHash,
          userId: stored.userId,
          createdAt: stored.createdAt,
          lastSeenAt,
          expiresAt: stored.expiresAt,
          context: readContext(stored.context, idHash),
        },
      };
    },

    /** Deletes the session behind a cookie value (logout). Invalid values are ignored. */
    async revoke(cookieValue: string | undefined): Promise<void> {
      if (!cookieValue) return;
      const id = unsign(cookieValue, signingKey);
      if (id) await repository.deleteSession(hashToken(id));
    },
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
