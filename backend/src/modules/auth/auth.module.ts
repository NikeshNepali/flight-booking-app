import type { CookieOptions } from 'express';
import { deriveKey } from '../../utils/crypto.js';
import type { AuthRepository } from './auth.repository.js';
import { configuredProviders, type OAuthProviderConfig } from './oauth.providers.js';
import { createOAuthService, type OAuthService } from './oauth.service.js';
import { createSessionService, type SessionService } from './session.service.js';

export interface AuthModule {
  /** False when SESSION_SECRET is missing: sign-in endpoints answer with a configuration error. */
  enabled: boolean;
  sessions: SessionService | null;
  oauth: OAuthService;
  repository: AuthRepository;
  appUrl: string;
  allowedOrigins: string[];
  sessionCookie: { name: string; options: CookieOptions };
  transactionCookie: { name: string; options: CookieOptions };
  /** Key for encrypting the short-lived OAuth transaction cookie (null when disabled). */
  transactionKey: Buffer | null;
}

export interface AuthModuleOptions {
  repository: AuthRepository;
  secret: string;
  appUrl: string;
  allowedOrigins: string[];
  cookieSecure: boolean;
  ttlHours: number;
  idleHours: number;
  providers?: OAuthProviderConfig[];
  credentials?: Parameters<typeof configuredProviders>[0];
  fetchImpl?: typeof fetch;
}

export function createAuthModule(options: AuthModuleOptions): AuthModule {
  const enabled = options.secret.length >= 32;
  const providers = options.providers ?? configuredProviders(options.credentials ?? {});
  const sessions = enabled
    ? createSessionService({
        repository: options.repository,
        secret: options.secret,
        ttlHours: options.ttlHours,
        idleHours: options.idleHours,
      })
    : null;

  return {
    enabled,
    sessions,
    oauth: createOAuthService({
      providers: enabled ? providers : [],
      appUrl: options.appUrl,
      fetchImpl: options.fetchImpl,
    }),
    repository: options.repository,
    appUrl: options.appUrl,
    allowedOrigins: options.allowedOrigins,
    sessionCookie: {
      // The __Host- prefix makes browsers refuse the cookie unless it is Secure, host-only and Path=/.
      name: options.cookieSecure ? '__Host-skyroute_session' : 'skyroute_session',
      options: {
        httpOnly: true,
        secure: options.cookieSecure,
        sameSite: 'lax',
        path: '/',
        maxAge: options.ttlHours * 3_600_000,
      },
    },
    transactionCookie: {
      name: 'skyroute_oauth',
      options: {
        httpOnly: true,
        secure: options.cookieSecure,
        sameSite: 'lax', // must be sent on the top-level redirect back from the provider
        path: '/api/auth/callback',
        maxAge: 10 * 60_000,
      },
    },
    transactionKey: enabled ? deriveKey(options.secret, 'oauth-transaction') : null,
  };
}
