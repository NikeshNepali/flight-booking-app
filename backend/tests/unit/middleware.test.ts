import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/errorHandler.js';
import { searchLimiter } from '../../src/middleware/rateLimit.js';
import { requireProvider } from '../../src/middleware/requireProvider.js';
import { AppError, ErrorCodes } from '../../src/utils/AppError.js';

function appWith(setup: (app: express.Express) => void) {
  const app = express();
  setup(app);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('errorHandler', () => {
  it('returns AppErrors as the standard error envelope', async () => {
    const app = appWith((a) =>
      a.get('/x', () => {
        throw new AppError(409, ErrorCodes.PRICE_CHANGED, 'Price changed', {
          totalAmount: '10.00',
        });
      }),
    );
    const res = await request(app).get('/x');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'PRICE_CHANGED', message: 'Price changed', details: { totalAmount: '10.00' } },
    });
  });

  it('handles 5xx AppErrors the same way', async () => {
    const app = appWith((a) =>
      a.get('/x', () => {
        throw new AppError(503, ErrorCodes.CONFIG_ERROR, 'Not configured');
      }),
    );
    const res = await request(app).get('/x');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('CONFIG_ERROR');
  });

  it('turns malformed JSON into a 400 validation error', async () => {
    const app = appWith((a) => {
      a.use(express.json());
      a.post('/x', (_req, res) => {
        res.json({ ok: true });
      });
    });
    const res = await request(app)
      .post('/x')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'Request body is not valid JSON.',
    });
  });

  it('turns oversized bodies into a 413', async () => {
    const app = appWith((a) => {
      a.use(express.json({ limit: '10b' }));
      a.post('/x', (_req, res) => {
        res.json({ ok: true });
      });
    });
    const res = await request(app).post('/x').send({ text: 'this is longer than ten bytes' });
    expect(res.status).toBe(413);
    expect(res.body.error.message).toBe('Request body is too large.');
  });

  it('hides unexpected errors behind a generic 500 message', async () => {
    const app = appWith((a) =>
      a.get('/x', () => {
        throw new Error('database password is hunter2');
      }),
    );
    const res = await request(app).get('/x');
    expect(res.status).toBe(500);
    expect(res.body.error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
    });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });

  it('notFoundHandler names the missing route', async () => {
    const res = await request(appWith(() => undefined)).delete('/nowhere');
    expect(res.status).toBe(404);
    expect(res.body.error.message).toBe('Route DELETE /nowhere not found.');
  });
});

describe('requireProvider', () => {
  it('lets requests through when a Duffel token is configured', async () => {
    const app = appWith((a) =>
      a.get('/x', requireProvider, (_req, res) => void res.json({ ok: true })),
    );
    expect((await request(app).get('/x')).status).toBe(200);
  });

  it('returns a clear 503 configuration error when the token is missing', async () => {
    const original = env.DUFFEL_ACCESS_TOKEN;
    env.DUFFEL_ACCESS_TOKEN = '';
    try {
      const app = appWith((a) =>
        a.get('/x', requireProvider, (_req, res) => void res.json({ ok: true })),
      );
      const res = await request(app).get('/x');
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('CONFIG_ERROR');
      expect(res.body.error.message).toContain('DUFFEL_ACCESS_TOKEN');
    } finally {
      env.DUFFEL_ACCESS_TOKEN = original;
    }
  });
});

describe('rate limiting', () => {
  it('is skipped in the test environment', async () => {
    const app = appWith((a) =>
      a.get('/x', searchLimiter, (_req, res) => void res.json({ ok: true })),
    );
    for (let i = 0; i < 25; i += 1) expect((await request(app).get('/x')).status).toBe(200);
  });

  it('returns 429 RATE_LIMITED with standard headers once the limit is exceeded', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const app = appWith((a) => {
      a.set('trust proxy', 1);
      a.get('/x', searchLimiter, (_req, res) => void res.json({ ok: true }));
    });
    const ip = '203.0.113.77';
    for (let i = 0; i < 20; i += 1) {
      expect((await request(app).get('/x').set('X-Forwarded-For', ip)).status).toBe(200);
    }
    const res = await request(app).get('/x').set('X-Forwarded-For', ip);
    expect(res.status).toBe(429);
    expect(res.body.error).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many searches. Please wait a minute.',
    });
    expect(res.headers).toHaveProperty('ratelimit-policy');
  });
});
