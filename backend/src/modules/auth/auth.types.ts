export type OAuthProviderId = 'github' | 'google';

/** The signed-in user, as exposed to route handlers and the API. */
export interface AuthUser {
  id: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
}

/** Normalised profile returned by an OAuth provider after sign-in. */
export interface OAuthProfile {
  provider: OAuthProviderId;
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
}

/** Session metadata stored AES-256-GCM-encrypted in the sessions table. */
export interface SessionContext {
  provider: OAuthProviderId;
  userAgent: string | null;
  ip: string | null;
}

export interface SessionInfo {
  idHash: string;
  userId: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  context: SessionContext | null;
}

export interface AuthContext {
  user: AuthUser;
  session: SessionInfo;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by the session middleware when the request carries a valid session cookie. */
      auth?: AuthContext;
    }
  }
}
