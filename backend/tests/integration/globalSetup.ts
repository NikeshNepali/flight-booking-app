/**
 * Runs once before the integration tests: creates the test database if needed and applies
 * all migrations, so the tests exercise the real schema, constraints and indexes.
 */
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { TEST_DATABASE_URL } from '../../vitest.config.js';

export default async function setup() {
  const url = new URL(TEST_DATABASE_URL);
  const databaseName = url.pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(databaseName)) {
    throw new Error(`Unexpected test database name "${databaseName}"`);
  }

  const adminUrl = new URL(TEST_DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(
      `Integration tests need PostgreSQL at ${url.host}. Start it with "npm run db:up" ` +
        `(or set TEST_DATABASE_URL). Cause: ${(error as Error).message}`,
      { cause: error },
    );
  }
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
  if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${databaseName}"`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL('../../src/db/migrations', import.meta.url)),
  });
  await pool.end();
}
