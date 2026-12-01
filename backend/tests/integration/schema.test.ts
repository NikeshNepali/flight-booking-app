import { describe, expect, it } from 'vitest';
import { pool } from '../../src/db/index.js';

async function rows<T>(sql: string, params: unknown[] = []) {
  return (await pool.query(sql, params)).rows as T[];
}

describe('database schema (after migrations)', () => {
  it('creates the booking and auth tables', async () => {
    const tables = await rows<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
    );
    expect(tables.map((t) => t.table_name)).toEqual([
      'booking_events',
      'bookings',
      'passengers',
      'sessions',
      'user_identities',
      'users',
    ]);
  });

  it('defines the status enums', async () => {
    const enums = await rows<{ name: string; values: string[] }>(
      `SELECT t.typname AS name, array_agg(e.enumlabel ORDER BY e.enumsortorder)::text[] AS values
         FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY t.typname ORDER BY t.typname`,
    );
    expect(enums).toEqual([
      { name: 'booking_status', values: ['pending', 'confirmed', 'failed', 'cancelled'] },
      { name: 'passenger_type', values: ['adult', 'child', 'infant_without_seat'] },
      {
        name: 'payment_status',
        values: ['pending', 'paid', 'awaiting_payment', 'failed', 'refunded'],
      },
      { name: 'ticketing_status', values: ['not_issued', 'issued'] },
    ]);
  });

  it('has the unique and check constraints the booking logic relies on', async () => {
    const constraints = await rows<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'bookings'::regclass ORDER BY conname`,
    );
    expect(constraints.map((c) => c.conname)).toEqual(
      expect.arrayContaining([
        'bookings_idempotency_key_unique',
        'bookings_lookup_token_hash_unique',
        'bookings_provider_order_id_unique',
        'bookings_confirmed_has_order',
        'bookings_currency_format',
        'bookings_total_amount_non_negative',
      ]),
    );
  });

  it('indexes foreign keys and frequently filtered columns', async () => {
    const indexes = await rows<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`,
    );
    expect(indexes.map((i) => i.indexname)).toEqual(
      expect.arrayContaining([
        'bookings_status_idx',
        'bookings_created_at_idx',
        'passengers_booking_id_idx',
        'booking_events_booking_id_idx',
      ]),
    );
  });

  it('stores money as NUMERIC(12,2), never floating point', async () => {
    const [column] = await rows<{
      data_type: string;
      numeric_precision: number;
      numeric_scale: number;
    }>(
      `SELECT data_type, numeric_precision, numeric_scale FROM information_schema.columns
        WHERE table_name = 'bookings' AND column_name = 'total_amount'`,
    );
    expect(column).toEqual({ data_type: 'numeric', numeric_precision: 12, numeric_scale: 2 });
  });

  it('links identities to users uniquely per provider account and cascades deletes', async () => {
    const constraints = await rows<{ conname: string; contype: string; confdeltype: string }>(
      `SELECT conname, contype, confdeltype FROM pg_constraint
        WHERE conrelid IN ('user_identities'::regclass, 'sessions'::regclass, 'bookings'::regclass)
          AND contype IN ('u', 'f') ORDER BY conname`,
    );
    expect(constraints).toEqual(
      expect.arrayContaining([
        { conname: 'user_identities_provider_user_unique', contype: 'u', confdeltype: ' ' },
        { conname: 'user_identities_user_id_users_id_fk', contype: 'f', confdeltype: 'c' },
        { conname: 'sessions_user_id_users_id_fk', contype: 'f', confdeltype: 'c' },
        { conname: 'bookings_user_id_users_id_fk', contype: 'f', confdeltype: 'n' },
      ]),
    );
  });

  it('stores only a fixed-length hash as the session primary key', async () => {
    const [column] = await rows<{ data_type: string; character_maximum_length: number }>(
      `SELECT data_type, character_maximum_length FROM information_schema.columns
        WHERE table_name = 'sessions' AND column_name = 'id_hash'`,
    );
    expect(column).toEqual({ data_type: 'character', character_maximum_length: 64 });
  });
});
