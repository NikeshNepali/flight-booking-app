import { Router, type Request, type Response } from 'express';
import { authLimiter } from '../../middleware/rateLimit.js';
import { AppError } from '../../utils/AppError.js';
import { decrypt, encrypt } from '../../utils/crypto.js';
import { parseCookies } from '../../utils/cookies.js';
import { asyncHandler, sendSuccess } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import type { AuthModule } from './auth.module.js';
import { requireAuth, requireSameOrigin } from './auth.middleware.js';
import type { OAuthTransaction } from './oauth.service.js';

const TRANSACTION_AAD = 'skyroute-oauth-transaction';

/** Maps internal error codes to the short codes shown on the login page (?error=...). */
function loginErrorCode(error: unknown): string {
  const code = error instanceof AppError ? error.code : '';
  if (code === 'OAUTH_DENIED') return 'denied';
  if (code === 'OAUTH_INVALID_STATE') return 'expired';
  if (code === 'NOT_FOUND') return 'unknown_provider';
  return 'failed';
}

export function createAuthRouter(auth: AuthModule) {
  const router = Router();
  const sameOrigin = requireSameOrigin(auth.allowedOrigins);

  function redirectToLogin(res: Response, error: string, returnTo = '/') {
    const params = new URLSearchParams({ error, returnTo });
    res.redirect(302, `${auth.appUrl}/login?${params.toString()}`);
  }

  function readTransaction(req: Request): OAuthTransaction | null {
    const raw = parseCookies(req.headers.cookie)[auth.transactionCookie.name];
    if (!raw || !auth.transactionKey) return null;
    const json = decrypt(raw, auth.transactionKey, TRANSACTION_AAD);
    if (!json) return null;
    try {
      return JSON.parse(json) as OAuthTransaction;
    } catch {
      return null;
    }
  }

  /** Which sign-in options the login page should show. */
  router.get('/auth/providers', (_req, res) => {
    sendSuccess(res, { enabled: auth.enabled, providers: auth.oauth.listProviders() });
  });

  /** Starts sign-in: stores state + PKCE verifier in an encrypted cookie, redirects to the provider. */
  router.get('/auth/login/:provider', authLimiter, (req, res) => {
    if (!auth.enabled || !auth.transactionKey) return redirectToLogin(res, 'not_configured');
    try {
      const { url, transaction } = auth.oauth.beginAuthorization(
        String(req.params.provider),
        req.query.returnTo,
      );
      res.cookie(
        auth.transactionCookie.name,
        encrypt(JSON.stringify(transaction), auth.transactionKey, TRANSACTION_AAD),
        auth.transactionCookie.options,
      );
      res.redirect(302, url);
    } catch (error) {
      redirectToLogin(res, loginErrorCode(error));
    }
  });

  /** Provider redirects back here with ?code&state. Creates a fresh session on success. */
  router.get(
    '/auth/callback/:provider',
    authLimiter,
    asyncHandler(async (req, res) => {
      const transaction = readTransaction(req);
      res.clearCookie(auth.transactionCookie.name, {
        ...auth.transactionCookie.options,
        maxAge: undefined,
      });
      if (!auth.enabled || !auth.sessions) return redirectToLogin(res, 'not_configured');

      try {
        const { profile, returnTo } = await auth.oauth.completeAuthorization(
          String(req.params.provider),
          req.query,
          transaction,
        );
        const user = await auth.repository.upsertUserFromProfile(profile);

        // Never reuse a session id across sign-ins (session fixation): drop any old session first.
        await auth.sessions.revoke(parseCookies(req.headers.cookie)[auth.sessionCookie.name]);
        const cookie = await auth.sessions.create(user.id, {
          provider: profile.provider,
          userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
          ip: req.ip ?? null,
        });
        res.cookie(auth.sessionCookie.name, cookie, auth.sessionCookie.options);
        logger.info('User signed in', { userId: user.id, provider: profile.provider });
        res.redirect(302, `${auth.appUrl}${returnTo}`);
      } catch (error) {
        logger.warn('Sign-in failed', {
          provider: String(req.params.provider),
          code: error instanceof AppError ? error.code : 'UNKNOWN',
        });
        redirectToLogin(res, loginErrorCode(error), transaction?.returnTo ?? '/');
      }
    }),
  );

  /** The signed-in user and session details. */
  router.get('/auth/me', requireAuth(auth), (req, res) => {
    const { user, session } = req.auth!;
    res.setHeader('Cache-Control', 'no-store');
    sendSuccess(res, {
      user,
      session: {
        provider: session.context?.provider ?? null,
        createdAt: session.createdAt.toISOString(),
        expiresAt: session.expiresAt.toISOString(),
      },
    });
  });

  /** Ends the session on the server and clears the cookie. */
  router.post(
    '/auth/logout',
    sameOrigin,
    asyncHandler(async (req, res) => {
      await auth.sessions?.revoke(parseCookies(req.headers.cookie)[auth.sessionCookie.name]);
      res.clearCookie(auth.sessionCookie.name, {
        ...auth.sessionCookie.options,
        maxAge: undefined,
      });
      sendSuccess(res, { signedOut: true });
    }),
  );

  return router;
}
