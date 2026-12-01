import type { OAuthProfile, OAuthProviderId } from './auth.types.js';

/**
 * OAuth 2.0 provider definitions. Endpoints from the providers' documentation:
 * - GitHub: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
 * - Google: https://developers.google.com/identity/openid-connect/openid-connect
 */
export interface OAuthProviderDefinition {
  id: OAuthProviderId;
  name: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  extraAuthorizeParams?: Record<string, string>;
  fetchProfile(accessToken: string, fetchImpl: typeof fetch): Promise<OAuthProfile>;
}

export interface OAuthProviderConfig extends OAuthProviderDefinition {
  clientId: string;
  clientSecret: string;
}

const USER_AGENT = 'SkyRoute-OAuth';

async function getJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  accessToken: string,
  accept = 'application/json',
): Promise<T> {
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: accept, 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Profile request failed with status ${response.status}`);
  return (await response.json()) as T;
}

export const githubProvider: OAuthProviderDefinition = {
  id: 'github',
  name: 'GitHub',
  authorizeUrl: 'https://github.com/login/oauth/authorize',
  tokenUrl: 'https://github.com/login/oauth/access_token',
  scope: 'read:user user:email',
  async fetchProfile(accessToken, fetchImpl) {
    const accept = 'application/vnd.github+json';
    const user = await getJson<{
      id: number;
      login: string;
      name: string | null;
      email: string | null;
      avatar_url: string | null;
    }>(fetchImpl, 'https://api.github.com/user', accessToken, accept);
    let email = user.email;
    let emailVerified = false;
    try {
      const emails = await getJson<{ email: string; primary: boolean; verified: boolean }[]>(
        fetchImpl,
        'https://api.github.com/user/emails',
        accessToken,
        accept,
      );
      const best = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
      if (best) {
        email = best.email;
        emailVerified = true;
      }
    } catch {
      // The email list needs the user:email scope; fall back to the public profile email.
    }
    return {
      provider: 'github',
      providerUserId: String(user.id),
      email,
      emailVerified,
      name: user.name ?? user.login,
      avatarUrl: user.avatar_url,
    };
  },
};

export const googleProvider: OAuthProviderDefinition = {
  id: 'google',
  name: 'Google',
  authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  scope: 'openid email profile',
  extraAuthorizeParams: { prompt: 'select_account' },
  async fetchProfile(accessToken, fetchImpl) {
    const info = await getJson<{
      sub: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    }>(fetchImpl, 'https://openidconnect.googleapis.com/v1/userinfo', accessToken);
    return {
      provider: 'google',
      providerUserId: info.sub,
      email: info.email ?? null,
      emailVerified: info.email_verified ?? false,
      name: info.name ?? null,
      avatarUrl: info.picture ?? null,
    };
  },
};

/** Providers with credentials configured. A provider without a client id/secret is simply not offered. */
export function configuredProviders(
  credentials: Partial<Record<OAuthProviderId, { clientId: string; clientSecret: string }>>,
) {
  const definitions = [githubProvider, googleProvider];
  return definitions
    .map((definition) => ({ ...definition, ...credentials[definition.id] }))
    .filter((p): p is OAuthProviderConfig => Boolean(p.clientId && p.clientSecret));
}
