import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  configuredProviders,
  githubProvider,
  googleProvider,
  type OAuthProviderConfig,
} from '../../src/modules/auth/oauth.providers.js';
import { createOAuthService, safeReturnTo } from '../../src/modules/auth/oauth.service.js';

const github: OAuthProviderConfig = {
  ...githubProvider,
  clientId: 'gh-client',
  clientSecret: 'gh-secret',
};
const google: OAuthProviderConfig = {
  ...googleProvider,
  clientId: 'g-client',
  clientSecret: 'g-secret',
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Fake provider endpoints: token exchange + profile APIs. */
function fakeFetch(overrides: Record<string, () => Response> = {}) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = String(input);
    if (overrides[url]) return overrides[url]();
    if (url.endsWith('/access_token') || url.endsWith('/token'))
      return json(200, { access_token: 'provider-access-token', token_type: 'bearer' });
    if (url === 'https://api.github.com/user')
      return json(200, {
        id: 123,
        login: 'ada',
        name: null,
        email: 'public@example.com',
        avatar_url: 'https://avatars.githubusercontent.com/u/123',
      });
    if (url === 'https://api.github.com/user/emails')
      return json(200, [
        { email: 'old@example.com', primary: false, verified: true },
        { email: 'ada@example.com', primary: true, verified: true },
      ]);
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo')
      return json(200, {
        sub: 'g-987',
        email: 'ada@gmail.com',
        email_verified: true,
        name: 'Ada L',
        picture: 'https://lh3.googleusercontent.com/a',
      });
    return json(404, {});
  });
}

function service(fetchImpl = fakeFetch(), now = () => 1_000_000) {
  return {
    oauth: createOAuthService({
      providers: [github, google],
      appUrl: 'https://app.example.com',
      fetchImpl,
      now,
    }),
    fetchImpl,
  };
}

describe('safeReturnTo', () => {
  it.each([
    ['/book/off_1/passengers', '/book/off_1/passengers'],
    ['/search?from=LHR', '/search?from=LHR'],
    ['https://evil.example.com', '/'],
    ['//evil.example.com', '/'],
    ['/\\evil.example.com', '/'],
    ['relative/path', '/'],
    [undefined, '/'],
    [['/a'], '/'],
    [`/${'a'.repeat(600)}`, '/'],
  ])('%s -> %s', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected);
  });
});

describe('beginAuthorization', () => {
  it('builds a GitHub authorization-code URL with state and a PKCE S256 challenge', () => {
    const { oauth } = service();
    const { url, transaction } = oauth.beginAuthorization('github', '/book/off_1/passengers');
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'gh-client',
      redirect_uri: 'https://app.example.com/api/auth/callback/github',
      scope: 'read:user user:email',
      state: transaction.state,
      code_challenge: createHash('sha256').update(transaction.codeVerifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    expect(transaction).toMatchObject({
      provider: 'github',
      returnTo: '/book/off_1/passengers',
      createdAt: 1_000_000,
    });
    expect(url).not.toContain(transaction.codeVerifier); // the verifier never leaves the server
  });

  it('adds Google-specific parameters and uses fresh state each time', () => {
    const { oauth } = service();
    const a = oauth.beginAuthorization('google', '/');
    const b = oauth.beginAuthorization('google', '/');
    expect(new URL(a.url).searchParams.get('prompt')).toBe('select_account');
    expect(new URL(a.url).searchParams.get('scope')).toBe('openid email profile');
    expect(a.transaction.state).not.toBe(b.transaction.state);
  });

  it('rejects unknown providers and sanitises the return path', () => {
    const { oauth } = service();
    expect(() => oauth.beginAuthorization('facebook', '/')).toThrow('not available');
    expect(
      oauth.beginAuthorization('github', 'https://evil.example.com').transaction.returnTo,
    ).toBe('/');
  });
});

describe('completeAuthorization', () => {
  function started(provider: 'github' | 'google' = 'github') {
    const ctx = service();
    const { transaction } = ctx.oauth.beginAuthorization(provider, '/account/bookings');
    return { ...ctx, transaction };
  }

  it('exchanges the code with the PKCE verifier and returns the GitHub profile with the primary verified email', async () => {
    const { oauth, fetchImpl, transaction } = started();
    const result = await oauth.completeAuthorization(
      'github',
      { code: 'auth-code', state: transaction.state },
      transaction,
    );

    expect(result).toEqual({
      returnTo: '/account/bookings',
      profile: {
        provider: 'github',
        providerUserId: '123',
        email: 'ada@example.com',
        emailVerified: true,
        name: 'ada',
        avatarUrl: 'https://avatars.githubusercontent.com/u/123',
      },
    });
    const [tokenUrl, init] = fetchImpl.mock.calls[0]!;
    expect(tokenUrl).toBe('https://github.com/login/oauth/access_token');
    expect(Object.fromEntries(new URLSearchParams(String(init!.body)))).toEqual({
      grant_type: 'authorization_code',
      code: 'auth-code',
      redirect_uri: 'https://app.example.com/api/auth/callback/github',
      client_id: 'gh-client',
      client_secret: 'gh-secret',
      code_verifier: transaction.codeVerifier,
    });
    expect((fetchImpl.mock.calls[1]![1]!.headers as Record<string, string>).Authorization).toBe(
      'Bearer provider-access-token',
    );
  });

  it('falls back to the public GitHub email when the email list is unavailable', async () => {
    const fetchImpl = fakeFetch({ 'https://api.github.com/user/emails': () => json(403, {}) });
    const { oauth } = service(fetchImpl);
    const { transaction } = oauth.beginAuthorization('github', '/');
    const { profile } = await oauth.completeAuthorization(
      'github',
      { code: 'c', state: transaction.state },
      transaction,
    );
    expect(profile).toMatchObject({ email: 'public@example.com', emailVerified: false });
  });

  it('maps the Google OpenID Connect userinfo', async () => {
    const { oauth, transaction } = started('google');
    const { profile } = await oauth.completeAuthorization(
      'google',
      { code: 'c', state: transaction.state },
      transaction,
    );
    expect(profile).toEqual({
      provider: 'google',
      providerUserId: 'g-987',
      email: 'ada@gmail.com',
      emailVerified: true,
      name: 'Ada L',
      avatarUrl: 'https://lh3.googleusercontent.com/a',
    });
  });

  it.each([
    ['the provider reported an error', { error: 'access_denied', state: 'x' }, 'OAUTH_DENIED'],
    ['the state does not match', { code: 'c', state: 'forged' }, 'OAUTH_INVALID_STATE'],
    ['the state is missing', { code: 'c' }, 'OAUTH_INVALID_STATE'],
    ['no code was returned', { state: 'VALID' }, 'OAUTH_INVALID_STATE'],
  ])('rejects the callback when %s', async (_label, params: Record<string, string>, code) => {
    const { oauth, transaction, fetchImpl } = started();
    const withState = params.state === 'VALID' ? { ...params, state: transaction.state } : params;
    await expect(
      oauth.completeAuthorization('github', withState, transaction),
    ).rejects.toMatchObject({ code });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a missing, expired or other-provider transaction', async () => {
    let time = 1_000_000;
    const oauth = createOAuthService({
      providers: [github, google],
      appUrl: 'https://app.example.com',
      fetchImpl: fakeFetch(),
      now: () => time,
    });
    const { transaction } = oauth.beginAuthorization('github', '/');
    await expect(
      oauth.completeAuthorization('github', { code: 'c', state: transaction.state }, null),
    ).rejects.toMatchObject({ code: 'OAUTH_INVALID_STATE' });
    await expect(
      oauth.completeAuthorization('google', { code: 'c', state: transaction.state }, transaction),
    ).rejects.toMatchObject({ code: 'OAUTH_INVALID_STATE' });
    time += 11 * 60_000;
    await expect(
      oauth.completeAuthorization('github', { code: 'c', state: transaction.state }, transaction),
    ).rejects.toMatchObject({ code: 'OAUTH_INVALID_STATE' });
  });

  it('reports token and profile failures', async () => {
    const tokenFails = fakeFetch({
      'https://github.com/login/oauth/access_token': () =>
        json(200, { error: 'bad_verification_code' }),
    });
    let ctx = service(tokenFails);
    let { transaction } = ctx.oauth.beginAuthorization('github', '/');
    await expect(
      ctx.oauth.completeAuthorization(
        'github',
        { code: 'c', state: transaction.state },
        transaction,
      ),
    ).rejects.toMatchObject({
      code: 'OAUTH_EXCHANGE_FAILED',
      details: { reason: 'bad_verification_code' },
    });

    const profileFails = fakeFetch({ 'https://api.github.com/user': () => json(500, {}) });
    ctx = service(profileFails);
    ({ transaction } = ctx.oauth.beginAuthorization('github', '/'));
    await expect(
      ctx.oauth.completeAuthorization(
        'github',
        { code: 'c', state: transaction.state },
        transaction,
      ),
    ).rejects.toMatchObject({
      code: 'OAUTH_EXCHANGE_FAILED',
    });
  });
});

describe('configuredProviders', () => {
  it('only offers providers with both a client id and secret', () => {
    expect(configuredProviders({}).map((p) => p.id)).toEqual([]);
    expect(
      configuredProviders({ github: { clientId: 'id', clientSecret: '' } }).map((p) => p.id),
    ).toEqual([]);
    expect(
      configuredProviders({
        github: { clientId: 'id', clientSecret: 'secret' },
        google: { clientId: 'gid', clientSecret: 'gsecret' },
      }).map((p) => p.id),
    ).toEqual(['github', 'google']);
  });
});
