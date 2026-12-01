import { afterEach, describe, expect, it, vi } from 'vitest';

/** Re-imports config/env.ts with a modified environment; process.exit throws instead of exiting. */
async function loadEnv(overrides: Record<string, string>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(overrides)) vi.stubEnv(key, value);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${code})`);
  }) as never);
  return (await import('../../src/config/env.js')).env;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('environment configuration', () => {
  it('loads defaults and allows bookings in test mode', async () => {
    const env = await loadEnv({
      PORT: '5050',
      FRONTEND_URL: 'http://localhost:5173, http://localhost:8080/',
    });
    expect(env.PORT).toBe(5050);
    expect(env.DUFFEL_MODE).toBe('test');
    expect(env.BOOKINGS_ALLOWED).toBe(true);
    expect(env.FRONTEND_ORIGINS).toEqual(['http://localhost:5173', 'http://localhost:8080']);
  });

  it('adds the Render URL to the allowed origins', async () => {
    const env = await loadEnv({
      FRONTEND_URL: '',
      RENDER_EXTERNAL_URL: 'https://skyroute.onrender.com/',
    });
    expect(env.FRONTEND_ORIGINS).toEqual(['https://skyroute.onrender.com']);
  });

  it('refuses to start in test mode with a live token', async () => {
    await expect(
      loadEnv({ DUFFEL_MODE: 'test', DUFFEL_ACCESS_TOKEN: 'duffel_live_abc' }),
    ).rejects.toThrow('process.exit(1)');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('not a test token'));
  });

  it('refuses to start in live mode with a test token', async () => {
    await expect(
      loadEnv({ DUFFEL_MODE: 'live', DUFFEL_ACCESS_TOKEN: 'duffel_test_abc' }),
    ).rejects.toThrow('process.exit(1)');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('not a live token'));
  });

  it('blocks live bookings unless DUFFEL_LIVE_BOOKINGS_ENABLED=true', async () => {
    const disabled = await loadEnv({
      DUFFEL_MODE: 'live',
      DUFFEL_ACCESS_TOKEN: 'duffel_live_abc',
      DUFFEL_LIVE_BOOKINGS_ENABLED: 'false',
    });
    expect(disabled.BOOKINGS_ALLOWED).toBe(false);

    const enabled = await loadEnv({
      DUFFEL_MODE: 'live',
      DUFFEL_ACCESS_TOKEN: 'duffel_live_abc',
      DUFFEL_LIVE_BOOKINGS_ENABLED: 'true',
    });
    expect(enabled.BOOKINGS_ALLOWED).toBe(true);
  });

  it('exits with a list of problems when required values are invalid', async () => {
    await expect(loadEnv({ DATABASE_URL: '', DUFFEL_MODE: 'sandbox' })).rejects.toThrow(
      'process.exit(1)',
    );
    expect(console.error).toHaveBeenCalledWith('Invalid environment configuration:');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('DATABASE_URL'));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('DUFFEL_MODE'));
  });

  it('allows starting without a token (search then returns a configuration error)', async () => {
    const env = await loadEnv({ DUFFEL_ACCESS_TOKEN: '' });
    expect(env.DUFFEL_ACCESS_TOKEN).toBe('');
  });
});
