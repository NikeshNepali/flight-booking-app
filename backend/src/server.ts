import { sql } from 'drizzle-orm';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { db, pool } from './db/index.js';
import { flightProvider } from './integrations/duffel/index.js';
import { createAuthModule } from './modules/auth/auth.module.js';
import { createAuthRepository } from './modules/auth/auth.repository.js';
import { createBookingsRepository } from './modules/bookings/bookings.repository.js';
import { createBookingsService } from './modules/bookings/bookings.service.js';
import { createFlightsService } from './modules/flights/flights.service.js';
import { createWebhooksService } from './modules/webhooks/webhooks.service.js';
import { logger } from './utils/logger.js';

const repository = createBookingsRepository(db);
const bookings = createBookingsService({
  repository,
  provider: flightProvider,
  bookingsAllowed: env.BOOKINGS_ALLOWED,
});

const auth = createAuthModule({
  repository: createAuthRepository(db),
  secret: env.SESSION_SECRET,
  appUrl: env.APP_URL,
  allowedOrigins: env.FRONTEND_ORIGINS,
  cookieSecure: env.COOKIE_SECURE,
  ttlHours: env.SESSION_TTL_HOURS,
  idleHours: env.SESSION_IDLE_HOURS,
  credentials: {
    github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
    google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
  },
});

const app = createApp({
  flights: createFlightsService(flightProvider),
  bookings,
  webhooks: createWebhooksService({
    secret: env.DUFFEL_WEBHOOK_SECRET,
    expectedLiveMode: env.DUFFEL_MODE === 'live',
    repository,
    bookings,
  }),
  auth,
  allowedOrigins: env.FRONTEND_ORIGINS,
  frontendDist: env.FRONTEND_DIST || null,
  health: async () => {
    let database = 'ok';
    try {
      await db.execute(sql`select 1`);
    } catch {
      database = 'unavailable';
    }
    return {
      status: 'ok',
      database,
      provider: {
        name: 'duffel',
        mode: env.DUFFEL_MODE,
        configured: Boolean(env.DUFFEL_ACCESS_TOKEN),
        bookingsEnabled: env.BOOKINGS_ALLOWED,
        webhooksConfigured: Boolean(env.DUFFEL_WEBHOOK_SECRET),
      },
      auth: {
        enabled: auth.enabled,
        providers: auth.oauth.listProviders().map((p) => p.id),
      },
    };
  },
});

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}`, { duffelMode: env.DUFFEL_MODE });
  if (!env.DUFFEL_ACCESS_TOKEN) {
    logger.warn(
      'DUFFEL_ACCESS_TOKEN is not set: flight search and booking will return a configuration error.',
    );
  }
  if (!auth.enabled) {
    logger.warn('SESSION_SECRET is not set: sign-in is disabled, so bookings cannot be created.');
  } else if (auth.oauth.listProviders().length === 0) {
    logger.warn(
      'No OAuth provider configured: set GITHUB_CLIENT_ID/SECRET or GOOGLE_CLIENT_ID/SECRET.',
    );
  }
  if (env.DUFFEL_MODE === 'live') {
    logger.warn(
      env.BOOKINGS_ALLOWED
        ? 'LIVE MODE: bookings create REAL airline orders and charge your Duffel balance.'
        : 'Live mode with bookings disabled (DUFFEL_LIVE_BOOKINGS_ENABLED=false).',
    );
  }
});

function shutdown() {
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
