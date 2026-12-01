import { and, eq, lt, or } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { sessions, userIdentities, users, type UserRow } from '../../db/schema/index.js';
import type { AuthUser, OAuthProfile } from './auth.types.js';

export interface StoredSession {
  idHash: string;
  userId: string;
  context: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
}

/** Persistence used by the auth module. Implemented with PostgreSQL; tests use an in-memory version. */
export interface AuthRepository {
  upsertUserFromProfile(profile: OAuthProfile): Promise<AuthUser>;
  findUserById(id: string): Promise<AuthUser | null>;
  insertSession(session: StoredSession): Promise<void>;
  findSession(idHash: string): Promise<StoredSession | null>;
  touchSession(idHash: string, lastSeenAt: Date): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
  deleteExpiredSessions(now: Date, idleCutoff: Date): Promise<number>;
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    emailVerified: row.emailVerified,
    name: row.name,
    avatarUrl: row.avatarUrl,
  };
}

export function createAuthRepository(db: Database): AuthRepository {
  return {
    /** Finds the user linked to this provider account, creating the user on first sign-in. */
    async upsertUserFromProfile(profile) {
      return db.transaction(async (tx) => {
        const [identity] = await tx
          .select({ userId: userIdentities.userId })
          .from(userIdentities)
          .where(
            and(
              eq(userIdentities.provider, profile.provider),
              eq(userIdentities.providerUserId, profile.providerUserId),
            ),
          )
          .limit(1);

        const details = {
          email: profile.email,
          emailVerified: profile.emailVerified,
          name: profile.name,
          avatarUrl: profile.avatarUrl,
        };

        if (identity) {
          const [updated] = await tx
            .update(users)
            .set(details)
            .where(eq(users.id, identity.userId))
            .returning();
          return toAuthUser(updated!);
        }

        const [created] = await tx.insert(users).values(details).returning();
        await tx.insert(userIdentities).values({
          userId: created!.id,
          provider: profile.provider,
          providerUserId: profile.providerUserId,
        });
        return toAuthUser(created!);
      });
    },

    async findUserById(id) {
      const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      return row ? toAuthUser(row) : null;
    },

    async insertSession(session) {
      await db.insert(sessions).values(session);
    },

    async findSession(idHash) {
      const [row] = await db.select().from(sessions).where(eq(sessions.idHash, idHash)).limit(1);
      return row ?? null;
    },

    async touchSession(idHash, lastSeenAt) {
      await db.update(sessions).set({ lastSeenAt }).where(eq(sessions.idHash, idHash));
    },

    async deleteSession(idHash) {
      await db.delete(sessions).where(eq(sessions.idHash, idHash));
    },

    async deleteExpiredSessions(now, idleCutoff) {
      const deleted = await db
        .delete(sessions)
        .where(or(lt(sessions.expiresAt, now), lt(sessions.lastSeenAt, idleCutoff)))
        .returning({ idHash: sessions.idHash });
      return deleted.length;
    },
  };
}
