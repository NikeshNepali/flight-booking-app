import type { RequestHandler } from 'express';
import { AppError, ErrorCodes } from '../../utils/AppError.js';
import { parseCookies } from '../../utils/cookies.js';
import type { AuthModule } from './auth.module.js';

/** Attaches req.auth when the request carries a valid session cookie; clears invalid cookies. */
export function loadSession(auth: AuthModule): RequestHandler {
  return (req, res, next) => {
    if (!auth.sessions) return next();
    const cookie = parseCookies(req.headers.cookie)[auth.sessionCookie.name];
    if (!cookie) return next();
    auth.sessions
      .verify(cookie)
      .then((context) => {
        if (context) req.auth = context;
        else
          res.clearCookie(auth.sessionCookie.name, {
            ...auth.sessionCookie.options,
            maxAge: undefined,
          });
        next();
      })
      .catch(next);
  };
}

/** Rejects requests without a valid session (401), or 503 if sign-in isn't configured. */
export function requireAuth(auth: AuthModule): RequestHandler {
  return (req, _res, next) => {
    if (!auth.enabled) {
      return next(
        new AppError(
          503,
          ErrorCodes.CONFIG_ERROR,
          'Sign-in is not configured on the server (SESSION_SECRET is missing).',
        ),
      );
    }
    if (!req.auth)
      return next(new AppError(401, ErrorCodes.AUTH_REQUIRED, 'Please sign in to continue.'));
    next();
  };
}

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * CSRF protection for cookie-authenticated, state-changing requests: browsers send an Origin
 * (or Referer) header, which must be the app itself or an allowed frontend origin.
 * Requests without either header don't come from a browser page and carry no CSRF risk.
 */
export function requireSameOrigin(allowedOrigins: string[]): RequestHandler {
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin =
      originOf(req.get('origin') ?? undefined) ?? originOf(req.get('referer') ?? undefined);
    if (!origin) return next();
    const own = `${req.protocol}://${req.get('host')}`;
    if (origin === own || allowedOrigins.includes(origin)) return next();
    next(
      new AppError(
        403,
        ErrorCodes.CSRF_REJECTED,
        'This request was blocked because it came from another site.',
      ),
    );
  };
}
