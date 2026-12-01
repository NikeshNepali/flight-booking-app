import { AppError, ErrorCodes } from '../../utils/AppError.js';
import { createPkcePair, randomId, safeEqualString } from '../../utils/crypto.js';
import type { OAuthProfile, OAuthProviderId } from './auth.types.js';
import type { OAuthProviderConfig } from './oauth.providers.js';

/** Data kept between the redirect to the provider and the callback (stored in an encrypted cookie). */
export interface OAuthTransaction {
  provider: OAuthProviderId;
  state: string;
  codeVerifier: string;
  returnTo: string;
  createdAt: number;
}

export const OAUTH_TRANSACTION_TTL_MS = 10 * 60_000;

/** Only same-site relative paths are allowed as post-login destinations (no open redirects). */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || value.length > 500) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value;
}

export function createOAuthService(options: {
  providers: OAuthProviderConfig[];
  appUrl: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const callbackUrl = (provider: OAuthProviderId) =>
    `${options.appUrl}/api/auth/callback/${provider}`;

  function getProvider(id: string): OAuthProviderConfig {
    const provider = options.providers.find((p) => p.id === id);
    if (!provider)
      throw new AppError(404, ErrorCodes.NOT_FOUND, 'This sign-in provider is not available.');
    return provider;
  }

  return {
    listProviders() {
      return options.providers.map((p) => ({ id: p.id, name: p.name }));
    },

    callbackUrl,

    /** Builds the provider's authorization URL (authorization code flow with PKCE S256 and state). */
    beginAuthorization(providerId: string, returnTo: unknown) {
      const provider = getProvider(providerId);
      const { verifier, challenge } = createPkcePair();
      const transaction: OAuthTransaction = {
        provider: provider.id,
        state: randomId(),
        codeVerifier: verifier,
        returnTo: safeReturnTo(returnTo),
        createdAt: now(),
      };
      const url = new URL(provider.authorizeUrl);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: provider.clientId,
        redirect_uri: callbackUrl(provider.id),
        scope: provider.scope,
        state: transaction.state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        ...provider.extraAuthorizeParams,
      }).toString();
      return { url: url.toString(), transaction };
    },

    /**
     * Validates the callback against the stored transaction, exchanges the code for an access
     * token (sending the PKCE verifier) and returns the user's profile.
     */
    async completeAuthorization(
      providerId: string,
      params: { code?: unknown; state?: unknown; error?: unknown },
      transaction: OAuthTransaction | null,
    ): Promise<{ profile: OAuthProfile; returnTo: string }> {
      const provider = getProvider(providerId);
      if (typeof params.error === 'string') {
        throw new AppError(401, 'OAUTH_DENIED', 'Sign-in was cancelled or denied at the provider.');
      }
      if (
        !transaction ||
        transaction.provider !== provider.id ||
        now() - transaction.createdAt > OAUTH_TRANSACTION_TTL_MS ||
        typeof params.state !== 'string' ||
        !safeEqualString(params.state, transaction.state)
      ) {
        throw new AppError(
          400,
          'OAUTH_INVALID_STATE',
          'The sign-in request expired or did not match. Please try again.',
        );
      }
      if (
        typeof params.code !== 'string' ||
        params.code.length === 0 ||
        params.code.length > 2048
      ) {
        throw new AppError(
          400,
          'OAUTH_INVALID_STATE',
          'The provider did not return an authorization code.',
        );
      }

      let accessToken: string;
      try {
        const response = await fetchImpl(provider.tokenUrl, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code: params.code,
            redirect_uri: callbackUrl(provider.id),
            client_id: provider.clientId,
            client_secret: provider.clientSecret,
            code_verifier: transaction.codeVerifier,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        const body = (await response.json().catch(() => ({}))) as {
          access_token?: string;
          error?: string;
        };
        if (!response.ok || !body.access_token)
          throw new Error(body.error ?? `status ${response.status}`);
        accessToken = body.access_token;
      } catch (error) {
        throw new AppError(
          502,
          'OAUTH_EXCHANGE_FAILED',
          `Could not complete sign-in with ${provider.name}.`,
          {
            reason: (error as Error).message,
          },
        );
      }

      try {
        const profile = await provider.fetchProfile(accessToken, fetchImpl);
        return { profile, returnTo: transaction.returnTo };
      } catch (error) {
        throw new AppError(
          502,
          'OAUTH_EXCHANGE_FAILED',
          `Could not read your ${provider.name} profile.`,
          {
            reason: (error as Error).message,
          },
        );
      }
    },
  };
}

export type OAuthService = ReturnType<typeof createOAuthService>;
