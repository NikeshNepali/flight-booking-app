/**
 * End-to-end API tests: real Express app + real PostgreSQL repository + real services.
 * Only the Duffel provider is replaced by a fake (no network, no Duffel account needed).
 */
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { db, pool } from '../../src/db/index.js';
import { mapOffer, mapOrder } from '../../src/integrations/duffel/duffel.mappers.js';
import { createBookingsRepository } from '../../src/modules/bookings/bookings.repository.js';
import { createBookingsService } from '../../src/modules/bookings/bookings.service.js';
import { createFlightsService } from '../../src/modules/flights/flights.service.js';
import { createWebhooksService } from '../../src/modules/webhooks/webhooks.service.js';
import type { FlightProvider } from '../../src/types/provider.js';
import { AppError, ErrorCodes } from '../../src/utils/AppError.js';
import { hashToken, hmacSha256Hex } from '../../src/utils/crypto.js';
import { makeDuffelOffer, makeDuffelOrder } from '../fixtures/duffelOffer.js';
import { bookingInput, createFakeProvider, createTestAuth } from '../helpers.js';
import { createAuthRepository } from '../../src/modules/auth/auth.repository.js';

/** Signs in lazily (only for tests that need it) and memoizes the Cookie header per app. */
const sessionLogins = new WeakMap<object, () => Promise<string>>();
const cookieFor = (app: object) => sessionLogins.get(app)!();

const SECRET = 'whsec_integration';

function buildApp(overrides: Partial<FlightProvider> = {}) {
  const repository = createBookingsRepository(db);
  const { provider, calls } = createFakeProvider(overrides);
  const bookings = createBookingsService({ repository, provider, bookingsAllowed: true });
  const testAuth = createTestAuth({ repository: createAuthRepository(db) });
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
    allowedOrigins: [],
    health: async () => {
      await db.execute(sql`select 1`);
      return { status: 'ok', database: 'ok' };
    },
  });
  let cookie: Promise<string> | undefined;
  sessionLogins.set(app, () => (cookie ??= testAuth.loginAs().then((login) => login.cookie)));
  return { app, calls, testAuth };
}

async function bookingRows() {
  return (await pool.query('SELECT * FROM bookings ORDER BY created_at')).rows;
}

function signedWebhook(app: ReturnType<typeof buildApp>['app'], event: object) {
  const body = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  return request(app)
    .post('/api/webhooks/duffel')
    .set('Content-Type', 'application/json')
    .set('X-Duffel-Signature', `t=${t},v1=${hmacSha256Hex(SECRET, `${t}.${body}`)}`)
    .send(body);
}

describe('API with PostgreSQL', () => {
  it('health check reaches the database', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/api/health');
    expect(res.body.data).toEqual({ status: 'ok', database: 'ok' });
  });

  it('books a flight, stores it, and finds it again with the lookup token', async () => {
    const { app } = buildApp();
    const created = await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send(bookingInput());
    expect(created.status).toBe(201);

    const [row] = await bookingRows();
    expect(row).toMatchObject({
      status: 'confirmed',
      payment_status: 'paid',
      ticketing_status: 'not_issued',
      provider_order_id: 'ord_0000TestOrder1',
      booking_reference: 'RZPNX8',
      total_amount: '450.20',
      currency: 'GBP',
      contact_email: 'traveller@example.com',
      live_mode: false,
    });
    // Only the hash of the token is stored.
    expect(row.lookup_token_hash).toBe(hashToken(created.body.data.lookupToken));
    expect(JSON.stringify(row)).not.toContain(created.body.data.lookupToken);
    expect(row.itinerary_snapshot.owner.name).toBe('Duffel Airways');

    const passengers = (
      await pool.query(
        'SELECT given_name, date_of_birth::text AS date_of_birth, passenger_type FROM passengers ORDER BY given_name',
      )
    ).rows;
    expect(passengers).toEqual([
      { given_name: 'Ada', date_of_birth: '2018-06-01', passenger_type: 'child' },
      { given_name: 'Amelia', date_of_birth: '1987-07-24', passenger_type: 'adult' },
    ]);

    const lookup = await request(app)
      .post('/api/bookings/lookup')
      .set('Cookie', await cookieFor(app))
      .send({ token: created.body.data.lookupToken });
    expect(lookup.status).toBe(200);
    expect(lookup.body.data).toMatchObject({ status: 'confirmed', bookingReference: 'RZPNX8' });
    expect(lookup.body.data.passengers).toHaveLength(2);
  });

  it('never creates a second order for the same idempotency key, even under concurrent requests', async () => {
    const { app, calls } = buildApp();
    const input = bookingInput();
    const results = await Promise.all([
      request(app)
        .post('/api/bookings')
        .set('Cookie', await cookieFor(app))
        .send(input),
      request(app)
        .post('/api/bookings')
        .set('Cookie', await cookieFor(app))
        .send(input),
      request(app)
        .post('/api/bookings')
        .set('Cookie', await cookieFor(app))
        .send(input),
    ]);

    expect(results.every((r) => r.status === 201 || r.status === 202)).toBe(true);
    expect(calls.createOrder).toBe(1);
    expect(await bookingRows()).toHaveLength(1);
  });

  it('stores nothing when the price changed', async () => {
    const { app, calls } = buildApp({
      getOffer: async () => mapOffer(makeDuffelOffer({ total_amount: '499.00' })),
    });
    const res = await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send(bookingInput());
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'PRICE_CHANGED',
      details: { totalAmount: '499.00', totalCurrency: 'GBP' },
    });
    expect(calls.createOrder).toBe(0);
    expect(await bookingRows()).toHaveLength(0);
  });

  it('records a definitive provider rejection as a failed booking', async () => {
    const { app } = buildApp({
      createOrder: async () => {
        throw new AppError(402, ErrorCodes.PAYMENT_FAILED, 'Insufficient balance');
      },
    });
    const res = await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send(bookingInput());
    expect(res.status).toBe(402);
    const [row] = await bookingRows();
    expect(row).toMatchObject({
      status: 'failed',
      payment_status: 'failed',
      failure_code: 'PAYMENT_FAILED',
      provider_order_id: null,
    });
  });

  it('keeps an uncertain booking pending, then confirms it from the order.created webhook', async () => {
    let bookingId = '';
    const { app } = buildApp({
      createOrder: async () => {
        throw Object.assign(new AppError(504, ErrorCodes.PROVIDER_TIMEOUT, 'timeout'), {
          uncertain: true,
        });
      },
      getOrder: async () => mapOrder(makeDuffelOrder({ metadata: { booking_id: bookingId } })),
    });

    const created = await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send(bookingInput());
    expect(created.status).toBe(202);
    let [row] = await bookingRows();
    expect(row).toMatchObject({ status: 'pending', failure_code: 'OUTCOME_UNKNOWN' });
    bookingId = row.id;

    const event = {
      id: 'wev_created_1',
      type: 'order.created',
      live_mode: false,
      data: { object: { id: 'ord_0000TestOrder1' } },
    };
    const first = await signedWebhook(app, event);
    expect(first.body.data).toEqual({ received: true });

    [row] = await bookingRows();
    expect(row).toMatchObject({
      status: 'confirmed',
      provider_order_id: 'ord_0000TestOrder1',
      failure_code: null,
    });

    const duplicate = await signedWebhook(app, event);
    expect(duplicate.body.data).toEqual({ received: true, duplicate: true });
    const events = (await pool.query('SELECT provider_event_id, booking_id FROM booking_events'))
      .rows;
    expect(events).toEqual([{ provider_event_id: 'wev_created_1', booking_id: bookingId }]);

    const lookup = await request(app)
      .post('/api/bookings/lookup')
      .set('Cookie', await cookieFor(app))
      .send({ token: created.body.data.lookupToken });
    expect(lookup.body.data.status).toBe('confirmed');
  });

  it('marks bookings cancelled and ticketed from order.updated webhooks', async () => {
    const { app } = buildApp({
      getOrder: async () =>
        mapOrder(
          makeDuffelOrder({
            cancelled_at: '2026-12-01T10:00:00Z',
            documents: [
              {
                type: 'electronic_ticket',
                unique_identifier: '1252212250',
                passenger_ids: ['pas_adult1'],
              },
            ],
          }),
        ),
    });
    await request(app)
      .post('/api/bookings')
      .set('Cookie', await cookieFor(app))
      .send(bookingInput());

    await signedWebhook(app, {
      id: 'wev_upd_1',
      type: 'order.updated',
      live_mode: false,
      data: { object: { id: 'ord_0000TestOrder1' } },
    });
    const [row] = await bookingRows();
    expect(row).toMatchObject({ status: 'cancelled', ticketing_status: 'issued' });
    expect(row.itinerary_snapshot.tickets).toEqual([
      { passengerIds: ['pas_adult1'], ticketNumber: '1252212250' },
    ]);
  });

  it('ignores webhooks from the other Duffel mode and stores nothing', async () => {
    const { app } = buildApp();
    const res = await signedWebhook(app, {
      id: 'wev_live',
      type: 'order.updated',
      live_mode: true,
      data: { object: { id: 'ord_x' } },
    });
    expect(res.body.data).toEqual({ received: true, ignored: 'mode_mismatch' });
    expect((await pool.query('SELECT count(*) FROM booking_events')).rows[0].count).toBe('0');
  });

  it('records events for unknown orders without failing', async () => {
    const { app } = buildApp({
      getOrder: async () => mapOrder(makeDuffelOrder({ id: 'ord_someone_else' })),
    });
    const res = await signedWebhook(app, {
      id: 'wev_unknown',
      type: 'order.updated',
      live_mode: false,
      data: { object: { id: 'ord_someone_else' } },
    });
    expect(res.status).toBe(200);
    const events = (await pool.query('SELECT provider_event_id, booking_id FROM booking_events'))
      .rows;
    expect(events).toEqual([{ provider_event_id: 'wev_unknown', booking_id: null }]);
  });

  it('returns 404 for a lookup token that does not exist', async () => {
    const { app } = buildApp();
    const res = await request(app)
      .post('/api/bookings/lookup')
      .set('Cookie', await cookieFor(app))
      .send({ token: 'a'.repeat(43) });
    expect(res.status).toBe(404);
  });
});
