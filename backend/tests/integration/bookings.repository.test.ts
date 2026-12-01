import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { db, pool } from '../../src/db/index.js';
import { createBookingsRepository } from '../../src/modules/bookings/bookings.repository.js';
import { hashToken } from '../../src/utils/crypto.js';

const repository = createBookingsRepository(db);

function newBooking(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    providerOfferId: 'off_123',
    lookupTokenHash: hashToken(randomUUID()),
    contactEmail: 'traveller@example.com',
    contactPhone: '+442080160509',
    totalAmount: '450.20',
    currency: 'GBP',
    liveMode: false,
    ...overrides,
  };
}

const passengerRows = [
  {
    providerPassengerId: 'pas_1',
    title: 'ms',
    givenName: 'Amelia',
    familyName: 'Earhart',
    dateOfBirth: '1987-07-24',
    passengerType: 'adult' as const,
  },
  {
    providerPassengerId: 'pas_2',
    title: 'miss',
    givenName: 'Ada',
    familyName: 'Earhart',
    dateOfBirth: '2018-06-01',
    passengerType: 'child' as const,
  },
];

async function count(table: string) {
  return Number((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
}

describe('bookings repository (PostgreSQL)', () => {
  it('creates a pending booking and its passengers in one transaction', async () => {
    const created = await repository.createPending(newBooking(), passengerRows);

    expect(created!.booking).toMatchObject({
      status: 'pending',
      paymentStatus: 'pending',
      ticketingStatus: 'not_issued',
      providerOrderId: null,
    });
    expect(created!.booking.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created!.passengers.map((p) => p.givenName)).toEqual(['Amelia', 'Ada']);
    expect(created!.passengers.every((p) => p.bookingId === created!.booking.id)).toBe(true);
  });

  it('returns null for a duplicate idempotency key and leaves no partial rows', async () => {
    const key = randomUUID();
    await repository.createPending(newBooking({ idempotencyKey: key }), passengerRows);
    const duplicate = await repository.createPending(
      newBooking({ idempotencyKey: key }),
      passengerRows,
    );

    expect(duplicate).toBeNull();
    expect(await count('bookings')).toBe(1);
    expect(await count('passengers')).toBe(2); // the second transaction was rolled back
  });

  it('finds bookings by id, idempotency key, token hash and provider order id', async () => {
    const tokenHash = hashToken('secret-token');
    const created = (await repository.createPending(
      newBooking({ lookupTokenHash: tokenHash }),
      passengerRows,
    ))!;
    await repository.update(created.booking.id, {
      status: 'confirmed',
      providerOrderId: 'ord_abc',
    });

    expect((await repository.findById(created.booking.id))!.booking.id).toBe(created.booking.id);
    expect(
      (await repository.findByIdempotencyKey(created.booking.idempotencyKey))!.passengers,
    ).toHaveLength(2);
    expect((await repository.findByLookupTokenHash(tokenHash))!.booking.providerOrderId).toBe(
      'ord_abc',
    );
    expect((await repository.findByProviderOrderId('ord_abc'))!.booking.status).toBe('confirmed');
    expect(await repository.findByLookupTokenHash(hashToken('wrong'))).toBeNull();
    expect(await repository.findById(randomUUID())).toBeNull();
  });

  it('stores the itinerary snapshot as JSONB and updates updated_at', async () => {
    const created = (await repository.createPending(newBooking(), passengerRows))!;
    const snapshot = {
      owner: { name: 'Duffel Airways', iataCode: 'ZZ', logoUrl: null },
      slices: [],
      baseAmount: '380.00',
      taxAmount: '70.20',
      conditions: { refundBeforeDeparture: null, changeBeforeDeparture: null },
      tickets: [{ passengerIds: ['pas_1'], ticketNumber: '1252212250' }],
      cancelledAt: null,
      paymentRequiredBy: null,
    };
    const updated = (await repository.update(created.booking.id, {
      status: 'confirmed',
      providerOrderId: 'ord_json',
      bookingReference: 'RZPNX8',
      ticketingStatus: 'issued',
      itinerarySnapshot: snapshot,
    }))!;

    expect(updated.booking.itinerarySnapshot).toEqual(snapshot);
    expect(updated.booking.updatedAt.getTime()).toBeGreaterThanOrEqual(
      created.booking.updatedAt.getTime(),
    );
    expect(await repository.update(randomUUID(), { status: 'failed' })).toBeNull();
  });

  it('enforces that confirmed or cancelled bookings have a provider order id', async () => {
    const created = (await repository.createPending(newBooking(), passengerRows))!;
    await expect(
      repository.update(created.booking.id, { status: 'confirmed' }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ code: '23514', constraint: 'bookings_confirmed_has_order' }),
    });
    await expect(
      repository.update(created.booking.id, { status: 'cancelled' }),
    ).rejects.toBeDefined();
  });

  it('rejects invalid currencies, negative totals and duplicate order ids', async () => {
    await expect(
      repository.createPending(newBooking({ currency: 'gbp' }), []),
    ).rejects.toBeDefined();
    await expect(
      repository.createPending(newBooking({ totalAmount: '-1.00' }), []),
    ).rejects.toBeDefined();

    const a = (await repository.createPending(newBooking(), passengerRows))!;
    const b = (await repository.createPending(newBooking(), passengerRows))!;
    await repository.update(a.booking.id, { status: 'confirmed', providerOrderId: 'ord_same' });
    await expect(
      repository.update(b.booking.id, { status: 'confirmed', providerOrderId: 'ord_same' }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ code: '23505' }),
    });
  });

  it('deletes passengers together with their booking (ON DELETE CASCADE)', async () => {
    const created = (await repository.createPending(newBooking(), passengerRows))!;
    await pool.query('DELETE FROM bookings WHERE id = $1', [created.booking.id]);
    expect(await count('passengers')).toBe(0);
  });

  it('records each webhook event once and keeps it if its booking is deleted', async () => {
    const created = (await repository.createPending(newBooking(), passengerRows))!;

    expect(await repository.hasEvent('wev_1')).toBe(false);
    expect(await repository.recordEvent('wev_1', 'order.updated', created.booking.id)).toBe(true);
    expect(await repository.recordEvent('wev_1', 'order.updated', created.booking.id)).toBe(false);
    expect(await repository.hasEvent('wev_1')).toBe(true);
    expect(await repository.recordEvent('wev_unknown', 'order.created', null)).toBe(true);

    await pool.query('DELETE FROM bookings WHERE id = $1', [created.booking.id]);
    const events = (
      await pool.query(
        'SELECT provider_event_id, booking_id FROM booking_events ORDER BY provider_event_id',
      )
    ).rows;
    expect(events).toEqual([
      { provider_event_id: 'wev_1', booking_id: null }, // ON DELETE SET NULL
      { provider_event_id: 'wev_unknown', booking_id: null },
    ]);
  });
});
