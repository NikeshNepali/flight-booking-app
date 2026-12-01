/**
 * ⚠️ INTENTIONAL CI FAILURE — demonstration only. Do not merge.
 *
 * This test is deliberately wrong so the "Tests and coverage" job in GitHub Actions fails,
 * showing how a broken change is caught before it reaches main. The code under test is
 * correct: PT2H30M is 150 minutes, not 120.
 *
 * To make CI green again, delete this file (or change 120 to 150).
 */
import { describe, expect, it } from 'vitest';
import { isoDurationToMinutes } from '../../src/utils/duration.js';

describe('CI failure example (intentional)', () => {
  it('fails on purpose: expects the wrong number of minutes', () => {
    expect(isoDurationToMinutes('PT2H30M')).toBe(120); // correct value is 150
  });
});
