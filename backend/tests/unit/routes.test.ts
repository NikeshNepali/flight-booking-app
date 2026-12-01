import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { createBookingsService } from '../../src/modules/bookings/bookings.service.js';
import { createFlightsService } from '../../src/modules/flights/flights.service.js';
import { createWebhooksService } from '../../src/modules/webhooks/webhooks.service.js';
import type { FlightProvider } from '../../src/types/provider.js';
import { AppError, ErrorCodes } from '../../src/utils/AppError.js';
import { hmacSha256Hex } from '../../src/utils/crypto.js';
import {
  bookingInput,
  createFakeProvider,
  createMemoryRepository,
  createTestAuth,
} from '../helpers.js';

/** Each test app gets a signed-in session; cookieFor(app) returns its Cookie header. */
/** Signs in lazily (only for tests that need it) and memoizes the Cookie header per app. */
const sessionLogins = new WeakMap<object, () => Promise<string>>();
const cookieFor = (app: object) => sessionLogins.get(app)!();

const SECRET = 'whsec_routes';

function build(overrides: Partial<FlightProvider> = {}, frontendDist: string | null = null) {
  const repository = createMemoryRepository();
  const { provider, calls } = createFakeProvider(overrides);
  const bookings = createBookingsService({ repository, provider, bookingsAllowed: true });
  const testAuth = createTestAuth({ allowedOrigins: ['https://app.example.com'] });
  const app = createApp({
    flights: createFlightsService(provider),
    bookings,
    webhooks: createWebhooksService({
      secret: SECRET,
      expectedLiveMode: false,
      repository,
      bookings,
    }),
    auth: testAuth.auth,
    allowedOrigins: ['https://app.example.com'],
    health: async () => ({ status: 'ok' }),
    frontendDist,
  });
  let cookie: Promise<string> | undefined;
  sessionLogins.set(app, () => (cookie ??= testAuth.loginAs().then((login) => login.cookie)));
  return { app, repository, calls, testAuth };
}

describe('flight routes', () => {
  it('GET /api/airports validates the query and returns places', async () => {
    const searchPlaces = vi
      .fn()
      .mockResolvedValue([{ type: 'airport', iataCode: 'LHR', name: 'Heathrow' }]);
    const { app } = build({ searchPlaces });

    expect((await request(app).get('/api/airports?query=L')).status).toBe(400);
    const res = await request(app).get('/api/airports?query=%20London%20');
    expect(res.status).toBe(200);
    expect(res.body.data[0].iataCode).toBe('LHR');
    expect(searchPlaces).toHaveBeenCalledWith('London');
  });

  it('GET /api/flights/offers/:id rejects malformed ids before calling the provider', async () => {
    const { app, calls } = build();
    expect((await request(app).get('/api/flights/offers/not-an-offer')).status).toBe(400);
    expect(calls.getOffer).toBe(0);
    const res = await request(app).get('/api/flights/offers/off_0000TestOffer1');
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe('off_0000TestOffer1');
  });

  it('returns 410 when the provider says the offer expired', async () => {
    const { app } = build({
      getOffer: async () => {
        throw new AppError(410, ErrorCodes.OFFER_EXPIRED, 'gone');
      },
    });
    const res = await request(app).get('/api/flights/offers/off_1');
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('OFFER_EXPIRED');
  });

  it('GET /api/flights/offer-requests/:id/offers requires a cursor and valid id', async () => {
    const listOffers = vi
      .fn()
      .mockResolvedValue({ offerRequestId: 'orq_1', offers: [], nextCursor: null });
    const { app } = build({ listOffers });
    expect((await request(app).get('/api/flights/offer-requests/orq_1/offers')).status).toBe(400);
    expect((await request(app).get('/api/flights/offer-requests/bad/offers?after=x')).status).toBe(
      400,
    );
    const res = await request(app).get('/api/flights/offer-requests/orq_1/offers?after=g3QAAA');
    expect(res.status).toBe(200);
    expect(listOffers).toHaveBeenCalledWith('orq_1', 'g3QAAA', 50);
  });
});

describe('booking routes', () => {
  it('POST /api/bookings returns 201 with the booking and a lookup token', async () => {
    const { app } = build();
    const res = await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send(bookingInput());
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data).toMatchObject({ status: 'confirmed', bookingReference: 'RZPNX8' });
    expect(res.body.data.lookupToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('POST /api/bookings returns 202 when the outcome is unknown', async () => {
    const { app } = build({
      createOrder: async () => {
        throw Object.assign(new AppError(504, ErrorCodes.PROVIDER_TIMEOUT, 'timeout'), {
          uncertain: true,
        });
      },
    });
    const res = await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send(bookingInput());
    expect(res.status).toBe(202);
    expect(res.body.data.status).toBe('pending');
  });

  it('POST /api/bookings validates the body', async () => {
    const { app } = build();
    const res = await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send({ ...bookingInput(), acceptedConditions: false });
    expect(res.status).toBe(400);
    expect(res.body.error.details.fields.map((f: { path: string }) => f.path)).toContain(
      'acceptedConditions',
    );
  });

  it('POST /api/bookings/lookup finds a booking by its token', async () => {
    const { app } = build();
    const created = await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send(bookingInput());
    const res = await request(app)
      .post('/api/bookings/lookup')
      .set('Cookie', await cookieFor(app))
      .send({ token: created.body.data.lookupToken });
    expect(res.status).toBe(200);
    expect(res.body.data.providerOrderId).toBe('ord_0000TestOrder1');
    expect(res.body.data).not.toHaveProperty('lookupToken');
  });

  it('POST /api/bookings/lookup rejects malformed tokens with 400', async () => {
    const { app } = build();
    expect(
      (
        await request(app)
          .post('/api/bookings/lookup')
          .set('Cookie', await cookieFor(app))
          .send({ token: 'short' })
      ).status,
    ).toBe(400);
  });
});

describe('webhook route', () => {
  function signed(body: string) {
    const t = Math.floor(Date.now() / 1000);
    return `t=${t},v1=${hmacSha256Hex(SECRET, `${t}.${body}`)}`;
  }

  it('verifies the signature against the exact raw body', async () => {
    const { app, repository } = build();
    const body = JSON.stringify({ id: 'wev_http_1', type: 'ping.triggered', live_mode: false });
    const res = await request(app)
      .post('/api/webhooks/duffel')
      .set('Content-Type', 'application/json')
      .set('X-Duffel-Signature', signed(body))
      .send(body);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ received: true });
    expect(repository.events).toEqual([
      { providerEventId: 'wev_http_1', eventType: 'ping.triggered', bookingId: null },
    ]);
  });

  it('rejects unsigned requests with 401', async () => {
    const { app } = build();
    const res = await request(app)
      .post('/api/webhooks/duffel')
      .set('Content-Type', 'application/json')
      .send('{}');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');
  });
});

describe('CORS', () => {
  it('allows configured origins and omits the header for others', async () => {
    const { app } = build();
    const allowed = await request(app).get('/api/health').set('Origin', 'https://app.example.com');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://app.example.com');
    const blocked = await request(app).get('/api/health').set('Origin', 'https://evil.example.com');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('serving the built web app (single-container deployment)', () => {
  const dist = mkdtempSync(path.join(tmpdir(), 'skyroute-dist-'));
  writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>SkyRoute</title>');
  mkdirSync(path.join(dist, 'assets'));
  writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');

  it('serves index.html for app routes so deep links work', async () => {
    const { app } = build({}, dist);
    const res = await request(app).get('/booking/lookup');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>SkyRoute</title>');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('caches hashed assets for a year', async () => {
    const { app } = build({}, dist);
    const res = await request(app).get('/assets/app-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('immutable');
  });

  it('still returns JSON 404s for unknown API routes', async () => {
    const { app } = build({}, dist);
    const res = await request(app).get('/api/unknown');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('sets a Content-Security-Policy that allows Duffel airline logos', async () => {
    const { app } = build({}, dist);
    const res = await request(app).get('/');
    expect(res.headers['content-security-policy']).toContain(
      "img-src 'self' data: https://assets.duffel.com",
    );
  });

  it('does not serve the web app when no build is configured', async () => {
    const { app } = build({}, null);
    expect((await request(app).get('/booking/lookup')).status).toBe(404);
  });
});
