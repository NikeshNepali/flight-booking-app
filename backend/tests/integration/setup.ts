/** Runs before each integration test file: every test starts with empty tables. */
import { afterAll, beforeEach } from 'vitest';
import { pool } from '../../src/db/index.js';

beforeEach(async () => {
  await pool.query(
    'TRUNCATE booking_events, passengers, bookings, sessions, user_identities, users RESTART IDENTITY CASCADE',
  );
});

afterAll(async () => {
  await pool.end();
});
