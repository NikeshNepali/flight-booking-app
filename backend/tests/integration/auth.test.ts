/**
 * Sign-in persistence and protected endpoints against PostgreSQL.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { db, pool } from '../../src/db/index.js';
import { createAuthRepository } from '../../src/modules/auth/auth.repository.js';
import { createBookingsRepository } from '../../src/modules/bookings/bookings.repository.js';
import { createBookingsService } from '../../src/modules/bookings/bookings.service.js';
import { createFlightsService } from '../../src/modules/flights/flights.service.js';
import { createWebhooksService } from '../../src/modules/webhooks/webhooks.service.js';
import { hashToken } from '../../src/utils/crypto.js';
import { bookingInput, createFakeProvider, createTestAuth, TEST_APP_URL } from '../helpers.js';

const repository = createAuthRepository(db);

const profile = (overrides: Record<string, unknown> = {}) => ({
  provider: 'github' as const,
  providerUserId: '1001',
  email: 'ada@example.com',
  emailVerified: true,
  name: 'Ada',
  avatarUrl: 'https://avatars.githubusercontent.com/u/1001',
  ...overrides,
});

async function query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await pool.query(sql, params)).rows as T[];
}

describe('auth repository (PostgreSQL)', () => {
  it('creates a user and identity on first sign-in and updates details later', async () => {
    const first = await repository.upsertUserFromProfile(profile());
    const again = await repository.upsertUserFromProfile(
      profile({ name: 'Ada Lovelace', email: 'ada@new.example.com' }),
    );
    expect(again.id).toBe(first.id);
    expect(again).toMatchObject({ name: 'Ada Lovelace', email: 'ada@new.example.com' });
    expect(await query('SELECT provider, provider_user_id FROM user_identities')).toEqual([
      { provider: 'github', provider_user_id: '1001' },
    ]);
    expect(await repository.findUserById(first.id)).toMatchObject({ name: 'Ada Lovelace' });
  });

  it('never links accounts by email: the same email at another provider is a different user', async () => {
    const github = await repository.upsertUserFromProfile(profile());
    const google = await repository.upsertUserFromProfile(
      profile({ provider: 'google', providerUserId: 'g-1' }),
    );
    expect(google.id).not.toBe(github.id);
  });

  it('enforces one identity per provider account', async () => {
    const user = await repository.upsertUserFromProfile(profile());
    await expect(
      pool.query(
        'INSERT INTO user_identities (user_id, provider, provider_user_id) VALUES ($1, $2, $3)',
        [user.id, 'github', '1001'],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('stores, touches, finds and deletes sessions; cleans up expired and idle ones', async () => {
    const user = await repository.upsertUserFromProfile(profile());
    const now = new Date();
    const base = { userId: user.id, context: 'encrypted', createdAt: now, lastSeenAt: now };
    await repository.insertSession({
      ...base,
      idHash: 'a'.repeat(64),
      expiresAt: new Date(now.getTime() + 3_600_000),
    });
    await repository.insertSession({
      ...base,
      idHash: 'b'.repeat(64),
      expiresAt: new Date(now.getTime() - 1000),
    });
    await repository.insertSession({
      ...base,
      idHash: 'c'.repeat(64),
      lastSeenAt: new Date(now.getTime() - 10 * 3_600_000),
      expiresAt: new Date(now.getTime() + 3_600_000),
    });

    const later = new Date(now.getTime() + 60_000);
    await repository.touchSession('a'.repeat(64), later);
    expect((await repository.findSession('a'.repeat(64)))!.lastSeenAt.getTime()).toBe(
      later.getTime(),
    );

    expect(await repository.deleteExpiredSessions(now, new Date(now.getTime() - 3_600_000))).toBe(
      2,
    );
    expect((await query('SELECT id_hash FROM sessions')).map((r) => r.id_hash)).toEqual([
      'a'.repeat(64),
    ]);

    await repository.deleteSession('a'.repeat(64));
    expect(await repository.findSession('a'.repeat(64))).toBeNull();
  });

  it('deleting a user removes their sessions and identities but keeps bookings (user_id set to null)', async () => {
    const user = await repository.upsertUserFromProfile(profile());
    const now = new Date();
    await repository.insertSession({
      idHash: 'd'.repeat(64),
      userId: user.id,
      context: 'x',
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
    });
    const bookings = createBookingsRepository(db);
    const created = await bookings.createPending(
      {
        idempotencyKey: crypto.randomUUID(),
        userId: user.id,
        providerOfferId: 'off_1',
        lookupTokenHash: hashToken(crypto.randomUUID()),
        contactEmail: 'ada@example.com',
        contactPhone: '+442080160509',
        totalAmount: '10.00',
        currency: 'GBP',
        liveMode: false,
      },
      [],
    );

    await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
    expect(await query('SELECT * FROM sessions')).toEqual([]);
    expect(await query('SELECT * FROM user_identities')).toEqual([]);
    expect(
      (await query('SELECT user_id FROM bookings WHERE id = $1', [created!.booking.id]))[0],
    ).toEqual({ user_id: null });
  });
});

describe('protected API with PostgreSQL sessions', () => {
  function buildApp() {
    const bookingsRepository = createBookingsRepository(db);
    const { provider } = createFakeProvider();
    const testAuth = createTestAuth({ repository });
    const bookings = createBookingsService({
      repository: bookingsRepository,
      provider,
      bookingsAllowed: true,
    });
    const app = createApp({
      flights: createFlightsService(provider),
      bookings,
      webhooks: createWebhooksService({
        secret: 's',
        expectedLiveMode: false,
        repository: bookingsRepository,
        bookings,
      }),
      auth: testAuth.auth,
      allowedOrigins: [TEST_APP_URL],
      health: async () => ({ status: 'ok' }),
    });
    return { app, ...testAuth };
  }

  it('stores only the session id hash and encrypted context', async () => {
    const { loginAs } = buildApp();
    const { value } = await loginAs();
    const [row] = await query<{ id_hash: string; context: string }>(
      'SELECT id_hash, context FROM sessions',
    );
    const id = value.slice(0, value.lastIndexOf('.'));
    expect(row!.id_hash).toBe(hashToken(id));
    expect(JSON.stringify(row)).not.toContain(id);
    expect(row!.context).not.toContain('vitest');
    expect(row!.context).not.toContain('127.0.0.1');
  });

  it('links bookings to the signed-in user and lists them per user', async () => {
    const { app, loginAs } = buildApp();
    const ada = await loginAs({ providerUserId: 'ada' });
    const bob = await loginAs({ providerUserId: 'bob' });

    const created = await request(app)
      .post('/api/bookings')
      .set('Cookie', ada.cookie)
      .set('Origin', TEST_APP_URL)
      .send(bookingInput());
    expect(created.status).toBe(201);
    expect(await query('SELECT user_id FROM bookings')).toEqual([{ user_id: ada.user.id }]);

    expect(
      (await request(app).get('/api/bookings/mine').set('Cookie', ada.cookie)).body.data,
    ).toHaveLength(1);
    expect(
      (await request(app).get('/api/bookings/mine').set('Cookie', bob.cookie)).body.data,
    ).toEqual([]);
  });

  it('rejects expired sessions and deletes them', async () => {
    const { app, loginAs } = buildApp();
    const { cookie } = await loginAs();
    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 minute'");
    const res = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(await query('SELECT * FROM sessions')).toEqual([]);
  });

  it('logout removes the session row', async () => {
    const { app, loginAs } = buildApp();
    const { cookie } = await loginAs();
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(200);
    await request(app).post('/api/auth/logout').set('Cookie', cookie).set('Origin', TEST_APP_URL);
    expect(await query('SELECT * FROM sessions')).toEqual([]);
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
  });
});
