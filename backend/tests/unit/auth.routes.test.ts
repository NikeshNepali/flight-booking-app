import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { requireSameOrigin } from '../../src/modules/auth/auth.middleware.js';
import {
  githubProvider,
  type OAuthProviderConfig,
} from '../../src/modules/auth/oauth.providers.js';
import { createBookingsService } from '../../src/modules/bookings/bookings.service.js';
import { createFlightsService } from '../../src/modules/flights/flights.service.js';
import { createWebhooksService } from '../../src/modules/webhooks/webhooks.service.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import {
  bookingInput,
  createFakeProvider,
  createMemoryAuthRepository,
  createMemoryRepository,
  createTestAuth,
  TEST_APP_URL,
} from '../helpers.js';

const github: OAuthProviderConfig = {
  ...githubProvider,
  clientId: 'gh-client',
  clientSecret: 'gh-secret',
};

function providerFetch() {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    if (url.endsWith('/access_token')) return json({ access_token: 'token-123' });
    if (url === 'https://api.github.com/user')
      return json({ id: 777, login: 'ada', name: 'Ada Lovelace', email: null, avatar_url: null });
    if (url === 'https://api.github.com/user/emails')
      return json([{ email: 'ada@example.com', primary: true, verified: true }]);
    return new Response('{}', { status: 404 });
  });
}

function build(options: { secret?: string; providers?: OAuthProviderConfig[] } = {}) {
  const repository = createMemoryRepository();
  const { provider, calls } = createFakeProvider();
  const authRepository = createMemoryAuthRepository();
  const testAuth = createTestAuth({
    repository: authRepository,
    secret: options.secret,
    providers: options.providers ?? [github],
    fetchImpl: providerFetch(),
  });
  const bookings = createBookingsService({ repository, provider, bookingsAllowed: true });
  const app = createApp({
    flights: createFlightsService(provider),
    bookings,
    webhooks: createWebhooksService({ secret: 's', expectedLiveMode: false, repository, bookings }),
    auth: testAuth.auth,
    allowedOrigins: [TEST_APP_URL],
    health: async () => ({ status: 'ok' }),
  });
  return { app, bookingsRepository: repository, calls, ...testAuth, repository: authRepository };
}

/** Extracts "name=value" pairs from Set-Cookie headers. */
function cookiesFrom(res: request.Response): Record<string, string> {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  return Object.fromEntries(
    raw.map((c) => c.split(';')[0]!.split('=')).map(([k, ...v]) => [k, v.join('=')]),
  );
}

function setCookieHeader(res: request.Response, name: string): string {
  return (
    ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith(`${name}=`)) ?? ''
  );
}

/** Runs the full redirect dance: /login → provider → /callback, returning the callback response. */
async function signIn(app: express.Express, returnTo = '/account/bookings', extraCookie = '') {
  const start = await request(app).get(
    `/api/auth/login/github?returnTo=${encodeURIComponent(returnTo)}`,
  );
  const state = new URL(start.headers.location!).searchParams.get('state')!;
  const tx = cookiesFrom(start).skyroute_oauth!;
  const callback = await request(app)
    .get(`/api/auth/callback/github?code=auth-code&state=${state}`)
    .set('Cookie', [`skyroute_oauth=${tx}`, extraCookie].filter(Boolean).join('; '));
  return {
    start,
    callback,
    sessionCookie: `skyroute_session=${cookiesFrom(callback).skyroute_session}`,
  };
}

describe('auth routes', () => {
  it('lists configured providers', async () => {
    const { app } = build();
    const res = await request(app).get('/api/auth/providers');
    expect(res.body.data).toEqual({ enabled: true, providers: [{ id: 'github', name: 'GitHub' }] });
  });

  it('login redirects to the provider and stores state + PKCE in an encrypted, HttpOnly cookie', async () => {
    const { app } = build();
    const res = await request(app).get('/api/auth/login/github?returnTo=/book/off_1/passengers');
    expect(res.status).toBe(302);
    const location = new URL(res.headers.location!);
    expect(location.origin).toBe('https://github.com');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');

    const header = setCookieHeader(res, 'skyroute_oauth');
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=Lax/i);
    expect(header).toMatch(/Path=\/api\/auth\/callback/);
    const value = cookiesFrom(res).skyroute_oauth!;
    expect(value).not.toContain(location.searchParams.get('state')!); // encrypted, not readable
    expect(value).not.toContain('/book/off_1');
  });

  it('completes sign-in, sets a session cookie and returns to the requested page', async () => {
    const { app, repository } = build();
    const { callback, sessionCookie } = await signIn(app, '/book/off_1/passengers');

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe(`${TEST_APP_URL}/book/off_1/passengers`);
    const header = setCookieHeader(callback, 'skyroute_session');
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=Lax/i);
    expect(header).toMatch(/Path=\//);
    expect(setCookieHeader(callback, 'skyroute_oauth')).toMatch(/Expires=Thu, 01 Jan 1970/); // one-time use
    expect(repository.users).toMatchObject([{ email: 'ada@example.com', name: 'Ada Lovelace' }]);

    const me = await request(app).get('/api/auth/me').set('Cookie', sessionCookie);
    expect(me.status).toBe(200);
    expect(me.headers['cache-control']).toBe('no-store');
    expect(me.body.data.user).toMatchObject({ email: 'ada@example.com', emailVerified: true });
    expect(me.body.data.session.provider).toBe('github');
  });

  it('signs the same provider account into the same user every time', async () => {
    const { app, repository } = build();
    await signIn(app);
    await signIn(app);
    expect(repository.users).toHaveLength(1);
    expect(repository.sessions).toHaveLength(2);
  });

  it('replaces an existing session on sign-in (no session fixation)', async () => {
    const { app, repository } = build();
    const first = await signIn(app);
    const second = await signIn(app, '/', first.sessionCookie);
    expect(repository.sessions).toHaveLength(1);
    expect((await request(app).get('/api/auth/me').set('Cookie', first.sessionCookie)).status).toBe(
      401,
    );
    expect(
      (await request(app).get('/api/auth/me').set('Cookie', second.sessionCookie)).status,
    ).toBe(200);
  });

  it.each([
    ['a forged state', (state: string) => `code=c&state=${state}x`, 'expired'],
    ['a provider error', () => 'error=access_denied&state=x', 'denied'],
  ])('redirects to the login page with an error for %s', async (_label, query, error) => {
    const { app } = build();
    const start = await request(app).get('/api/auth/login/github?returnTo=/account/bookings');
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    const res = await request(app)
      .get(`/api/auth/callback/github?${query(state)}`)
      .set('Cookie', `skyroute_oauth=${cookiesFrom(start).skyroute_oauth}`);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.location!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('error')).toBe(error);
    expect(location.searchParams.get('returnTo')).toBe('/account/bookings');
    expect(cookiesFrom(res).skyroute_session).toBeUndefined();
  });

  it('rejects a callback without the transaction cookie or with a tampered one', async () => {
    const { app } = build();
    const start = await request(app).get('/api/auth/login/github');
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    const missing = await request(app).get(`/api/auth/callback/github?code=c&state=${state}`);
    expect(new URL(missing.headers.location!).searchParams.get('error')).toBe('expired');

    const tampered = `${cookiesFrom(start).skyroute_oauth!.slice(0, -2)}AA`;
    const res = await request(app)
      .get(`/api/auth/callback/github?code=c&state=${state}`)
      .set('Cookie', `skyroute_oauth=${tampered}`);
    expect(new URL(res.headers.location!).searchParams.get('error')).toBe('expired');
  });

  it('redirects unknown providers to the login page', async () => {
    const { app } = build();
    const res = await request(app).get('/api/auth/login/facebook');
    expect(new URL(res.headers.location!).searchParams.get('error')).toBe('unknown_provider');
  });

  it('logout deletes the session on the server and clears the cookie', async () => {
    const { app, repository } = build();
    const { sessionCookie } = await signIn(app);
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', sessionCookie)
      .set('Origin', TEST_APP_URL);
    expect(res.status).toBe(200);
    expect(setCookieHeader(res, 'skyroute_session')).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(repository.sessions).toHaveLength(0);
    expect((await request(app).get('/api/auth/me').set('Cookie', sessionCookie)).status).toBe(401);
  });

  it('blocks cross-site logout (CSRF)', async () => {
    const { app, repository } = build();
    const { sessionCookie } = await signIn(app);
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', sessionCookie)
      .set('Origin', 'https://evil.example.com');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_REJECTED');
    expect(repository.sessions).toHaveLength(1);
  });

  it('clears invalid session cookies and answers 401', async () => {
    const { app } = build();
    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', 'skyroute_session=forged.value');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
    expect(setCookieHeader(res, 'skyroute_session')).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('explains when sign-in is not configured (no SESSION_SECRET)', async () => {
    const { app } = build({ secret: '' });
    expect((await request(app).get('/api/auth/providers')).body.data).toEqual({
      enabled: false,
      providers: [],
    });
    const login = await request(app).get('/api/auth/login/github');
    expect(new URL(login.headers.location!).searchParams.get('error')).toBe('not_configured');
    const callback = await request(app).get('/api/auth/callback/github?code=c&state=s');
    expect(new URL(callback.headers.location!).searchParams.get('error')).toBe('not_configured');
    const me = await request(app).get('/api/auth/me');
    expect(me.status).toBe(503);
    expect(me.body.error.code).toBe('CONFIG_ERROR');
  });
});

describe('protected booking endpoints', () => {
  it('require a signed-in session to book', async () => {
    const { app, calls } = build();
    const res = await request(app).post('/api/bookings').send(bookingInput());
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
    expect(calls.getOffer).toBe(0);
  });

  it('reject cookie-authenticated bookings from other sites (CSRF)', async () => {
    const { app, loginAs, calls } = build();
    const { cookie } = await loginAs();
    const res = await request(app)
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example.com')
      .send(bookingInput());
    expect(res.status).toBe(403);
    expect(calls.createOrder).toBe(0);
  });

  it('book for the signed-in user and list only their bookings', async () => {
    const { app, loginAs, bookingsRepository } = build();
    const ada = await loginAs({ providerUserId: 'ada' });
    const bob = await loginAs({ providerUserId: 'bob', email: 'bob@example.com' });

    const created = await request(app)
      .post('/api/bookings')
      .set('Cookie', ada.cookie)
      .set('Origin', TEST_APP_URL)
      .send(bookingInput());
    expect(created.status).toBe(201);
    expect(bookingsRepository.bookings[0]!.userId).toBe(ada.user.id);

    const adaList = await request(app).get('/api/bookings/mine').set('Cookie', ada.cookie);
    expect(adaList.status).toBe(200);
    expect(adaList.headers['cache-control']).toBe('no-store');
    expect(adaList.body.data).toHaveLength(1);
    expect(adaList.body.data[0]).toMatchObject({ bookingReference: 'RZPNX8' });
    expect(adaList.body.data[0]).not.toHaveProperty('lookupToken');

    expect(
      (await request(app).get('/api/bookings/mine').set('Cookie', bob.cookie)).body.data,
    ).toEqual([]);
    expect((await request(app).get('/api/bookings/mine')).status).toBe(401);
  });

  it("won't replay another user's checkout key", async () => {
    const { app, loginAs, calls } = build();
    const ada = await loginAs({ providerUserId: 'ada' });
    const bob = await loginAs({ providerUserId: 'bob' });
    const input = bookingInput();
    await request(app).post('/api/bookings').set('Cookie', ada.cookie).send(input);
    const replay = await request(app).post('/api/bookings').set('Cookie', bob.cookie).send(input);
    expect(replay.status).toBe(409);
    expect(calls.createOrder).toBe(1);
  });

  it('require sign-in to look up a booking by its code', async () => {
    const { app, loginAs } = build();
    const { cookie } = await loginAs();
    const created = await request(app)
      .post('/api/bookings')
      .set('Cookie', cookie)
      .send(bookingInput());
    const res = await request(app)
      .post('/api/bookings/lookup')
      .send({ token: created.body.data.lookupToken });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
  });

  it("only find the signed-in user's own bookings by code", async () => {
    const { app, loginAs } = build();
    const ada = await loginAs({ providerUserId: 'ada' });
    const bob = await loginAs({ providerUserId: 'bob' });
    const created = await request(app)
      .post('/api/bookings')
      .set('Cookie', ada.cookie)
      .send(bookingInput());
    const token = created.body.data.lookupToken;

    const own = await request(app)
      .post('/api/bookings/lookup')
      .set('Cookie', ada.cookie)
      .send({ token });
    expect(own.status).toBe(200);
    expect(own.headers['cache-control']).toBe('no-store');

    // Another user with the right code gets the same answer as for an unknown code.
    const other = await request(app)
      .post('/api/bookings/lookup')
      .set('Cookie', bob.cookie)
      .send({ token });
    expect(other.status).toBe(404);
    expect(other.body.error.message).toBe('No booking matches this code.');
  });

  it('still open bookings made before sign-in existed (no owner) for any signed-in user', async () => {
    const { app, loginAs, bookingsRepository } = build();
    const { cookie } = await loginAs();
    const created = await request(app)
      .post('/api/bookings')
      .set('Cookie', cookie)
      .send(bookingInput());
    bookingsRepository.bookings[0]!.userId = null; // a legacy guest booking
    const other = await loginAs({ providerUserId: 'someone-else' });
    const res = await request(app)
      .post('/api/bookings/lookup')
      .set('Cookie', other.cookie)
      .send({ token: created.body.data.lookupToken });
    expect(res.status).toBe(200);
  });

  it('reject cross-site lookups (CSRF)', async () => {
    const { app, loginAs } = build();
    const { cookie } = await loginAs();
    const res = await request(app)
      .post('/api/bookings/lookup')
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example.com')
      .send({ token: 'a'.repeat(43) });
    expect(res.status).toBe(403);
  });
});

describe('requireSameOrigin', () => {
  const app = express();
  app.set('trust proxy', 1);
  app.post(
    '/x',
    requireSameOrigin(['https://allowed.example.com']),
    (_req, res) => void res.json({ ok: true }),
  );
  app.get('/x', requireSameOrigin([]), (_req, res) => void res.json({ ok: true }));
  app.use(errorHandler);

  it.each([
    ['an allowed Origin', { Origin: 'https://allowed.example.com' }, 200],
    ['an allowed Referer', { Referer: 'https://allowed.example.com/checkout' }, 200],
    ['the request host itself', { Origin: 'http://own.example.com', Host: 'own.example.com' }, 200],
    ['no Origin or Referer (non-browser client)', {}, 200],
    ['another site', { Origin: 'https://evil.example.com' }, 403],
    ['another site via Referer', { Referer: 'https://evil.example.com/page' }, 403],
  ])('POST with %s → %i', async (_label, headers, status) => {
    let req = request(app).post('/x');
    for (const [key, value] of Object.entries(headers)) req = req.set(key, value);
    expect((await req).status).toBe(status);
  });

  it('never blocks safe methods', async () => {
    expect((await request(app).get('/x').set('Origin', 'https://evil.example.com')).status).toBe(
      200,
    );
  });
});
