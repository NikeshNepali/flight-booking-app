import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError, ErrorCodes } from '../../src/utils/AppError.js';
import {
  generateLookupToken,
  hashToken,
  hmacSha256Hex,
  safeEqualHex,
} from '../../src/utils/crypto.js';
import { addDays, isValidIsoDate, todayUtc } from '../../src/utils/dates.js';
import { ageOnDate, isoDurationToMinutes, minutesBetweenLocal } from '../../src/utils/duration.js';
import { parseOrThrow } from '../../src/utils/http.js';
import { logger } from '../../src/utils/logger.js';

describe('dates', () => {
  it('validates real calendar dates only', () => {
    expect(isValidIsoDate('2027-02-28')).toBe(true);
    expect(isValidIsoDate('2028-02-29')).toBe(true); // leap year
    expect(isValidIsoDate('2027-02-29')).toBe(false);
    expect(isValidIsoDate('2027-13-01')).toBe(false);
    expect(isValidIsoDate('27-01-01')).toBe(false);
    expect(isValidIsoDate('not a date')).toBe(false);
  });

  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('returns today in UTC as YYYY-MM-DD', () => {
    expect(todayUtc()).toBe(new Date().toISOString().slice(0, 10));
  });
});

describe('duration helpers', () => {
  it('parses ISO durations including seconds and rejects garbage', () => {
    expect(isoDurationToMinutes('PT1H30M15S')).toBe(90);
    expect(isoDurationToMinutes('P2D')).toBe(2880);
    expect(isoDurationToMinutes('')).toBeNull();
    expect(isoDurationToMinutes(undefined)).toBeNull();
  });

  it('computes minutes between two local times at the same airport', () => {
    expect(minutesBetweenLocal('2027-03-15T22:30:00', '2027-03-16T01:10:00')).toBe(160);
  });

  it('computes age on a date, accounting for birthdays later in the year', () => {
    expect(ageOnDate('2000-06-15', '2018-06-14')).toBe(17);
    expect(ageOnDate('2000-06-15', '2018-06-15')).toBe(18);
    expect(ageOnDate('2025-12-01', '2027-03-15')).toBe(1);
  });
});

describe('crypto helpers', () => {
  it('generates unique 43-character base64url lookup tokens', () => {
    const tokens = new Set(Array.from({ length: 50 }, generateLookupToken));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hashes tokens with SHA-256 deterministically', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hashToken('abc')).toHaveLength(64);
  });

  it('compares hex strings safely', () => {
    expect(safeEqualHex('abcd', 'abcd')).toBe(true);
    expect(safeEqualHex('abcd', 'abce')).toBe(false);
    expect(safeEqualHex('abcd', 'abcdef')).toBe(false);
    expect(safeEqualHex('', '')).toBe(false);
  });

  it('computes HMAC-SHA256 like the documented examples', () => {
    expect(hmacSha256Hex('key', 'The quick brown fox jumps over the lazy dog')).toBe(
      'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
    );
  });
});

describe('parseOrThrow', () => {
  const schema = z.object({ name: z.string().min(2), nested: z.object({ age: z.number() }) });

  it('returns parsed data when valid', () => {
    expect(parseOrThrow(schema, { name: 'Ada', nested: { age: 36 } })).toEqual({
      name: 'Ada',
      nested: { age: 36 },
    });
  });

  it('throws a 400 VALIDATION_ERROR listing each invalid field path', () => {
    const error = (() => {
      try {
        parseOrThrow(schema, { name: 'A', nested: { age: 'x' } });
      } catch (e) {
        return e as AppError;
      }
    })()!;
    expect(error).toBeInstanceOf(AppError);
    expect(error.statusCode).toBe(400);
    expect(error.code).toBe(ErrorCodes.VALIDATION_ERROR);
    const paths = (error.details as { fields: { path: string }[] }).fields.map((f) => f.path);
    expect(paths).toEqual(['name', 'nested.age']);
  });
});

describe('logger', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('is silent during tests', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    logger.info('hidden');
    expect(log).not.toHaveBeenCalled();
  });

  it('writes one JSON line per message to the matching console method', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    logger.info('started', { port: 5000 });
    logger.warn('careful');
    logger.error('failed', { code: 'X' });

    expect(JSON.parse(log.mock.calls[0]![0] as string)).toMatchObject({
      level: 'info',
      message: 'started',
      port: 5000,
    });
    expect(JSON.parse(warn.mock.calls[0]![0] as string)).toMatchObject({
      level: 'warn',
      message: 'careful',
    });
    expect(JSON.parse(error.mock.calls[0]![0] as string)).toMatchObject({
      level: 'error',
      code: 'X',
    });
  });
});
