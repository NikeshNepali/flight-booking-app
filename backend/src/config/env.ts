import 'dotenv/config';
import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: booleanString,
  DUFFEL_ACCESS_TOKEN: z.string().trim().default(''),
  DUFFEL_MODE: z.enum(['test', 'live']).default('test'),
  DUFFEL_LIVE_BOOKINGS_ENABLED: booleanString,
  DUFFEL_WEBHOOK_SECRET: z.string().trim().default(''),
  DUFFEL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  /** Path to the built frontend; set in the Docker image so one service serves API + web app. */
  FRONTEND_DIST: z.string().trim().default(''),
  /** Set automatically by Render to the service's public URL. */
  RENDER_EXTERNAL_URL: z.string().trim().default(''),

  // --- Sign-in (OAuth + sessions) ---
  /** Public URL where browsers reach the web app and /api (used for OAuth callbacks and redirects). */
  APP_URL: z.string().trim().default(''),
  /** Master secret for signing session cookies and encrypting session data (32+ characters). */
  SESSION_SECRET: z
    .string()
    .trim()
    .default('')
    .refine(
      (value) => value === '' || value.length >= 32,
      'SESSION_SECRET must be at least 32 characters',
    ),
  /** Absolute session lifetime and inactivity timeout, in hours. */
  SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .default(24 * 7),
  SESSION_IDLE_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .default(24 * 3),
  GITHUB_CLIENT_ID: z.string().trim().default(''),
  GITHUB_CLIENT_SECRET: z.string().trim().default(''),
  GOOGLE_CLIENT_ID: z.string().trim().default(''),
  GOOGLE_CLIENT_SECRET: z.string().trim().default(''),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

const raw = parsed.data;

/**
 * Safety check: a token must match the configured mode. This makes it impossible
 * to accidentally create real airline orders with a live token while you think you
 * are in test mode (and vice versa).
 */
if (raw.DUFFEL_ACCESS_TOKEN) {
  const isTestToken = raw.DUFFEL_ACCESS_TOKEN.startsWith('duffel_test_');
  const isLiveToken = raw.DUFFEL_ACCESS_TOKEN.startsWith('duffel_live_');
  if (raw.DUFFEL_MODE === 'test' && !isTestToken) {
    console.error(
      'DUFFEL_MODE=test but DUFFEL_ACCESS_TOKEN is not a test token (expected prefix "duffel_test_"). Refusing to start.',
    );
    process.exit(1);
  }
  if (raw.DUFFEL_MODE === 'live' && !isLiveToken) {
    console.error(
      'DUFFEL_MODE=live but DUFFEL_ACCESS_TOKEN is not a live token (expected prefix "duffel_live_"). Refusing to start.',
    );
    process.exit(1);
  }
}

const frontendOrigins = [...raw.FRONTEND_URL.split(','), raw.RENDER_EXTERNAL_URL, raw.APP_URL]
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);
const appUrl = (
  raw.APP_URL ||
  raw.RENDER_EXTERNAL_URL ||
  frontendOrigins[0] ||
  'http://localhost:5173'
).replace(/\/$/, '');

export const env = {
  ...raw,
  FRONTEND_ORIGINS: [...new Set(frontendOrigins)],
  /** Resolved public URL of the app (APP_URL, else the Render URL, else the first frontend origin). */
  APP_URL: appUrl,
  /** Cookies are marked Secure whenever the app is served over HTTPS. */
  COOKIE_SECURE: appUrl.startsWith('https://'),
  /** Sign-in works only with a session secret configured. */
  AUTH_ENABLED: raw.SESSION_SECRET !== '',
  /** Bookings may only be created in test mode, or in live mode with the explicit switch on. */
  BOOKINGS_ALLOWED: raw.DUFFEL_MODE === 'test' || raw.DUFFEL_LIVE_BOOKINGS_ENABLED,
};

export type Env = typeof env;
