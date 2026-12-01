import { describe, expect, it } from 'vitest';
import { mapOffer } from '../../src/integrations/duffel/duffel.mappers.js';
import { preparePassengers } from '../../src/modules/bookings/bookings.passengers.js';
import type { PassengerInput } from '../../src/types/booking.js';
import { AppError, ErrorCodes } from '../../src/utils/AppError.js';
import { makeDuffelOffer } from '../fixtures/duffelOffer.js';

// Fixture departure: 2027-03-15 (one slice).
const adult = (overrides: Partial<PassengerInput> = {}): PassengerInput => ({
  id: 'pas_adult1',
  title: 'ms',
  gender: 'f',
  givenName: 'Amelia',
  familyName: 'Earhart',
  bornOn: '1987-07-24',
  ...overrides,
});

function problemsOf(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    const error = e as AppError;
    expect(error.code).toBe(ErrorCodes.INVALID_PASSENGERS);
    return (
      error.details as { problems: { passengerId: string; field: string; message: string }[] }
    ).problems;
  }
  throw new Error('expected preparePassengers to throw');
}

const adultOnlyOffer = mapOffer(
  makeDuffelOffer({ passengers: [{ id: 'pas_adult1', type: 'adult', age: null }] }),
);

describe('preparePassengers', () => {
  it('accepts a valid adult and returns the passengers to send', () => {
    expect(preparePassengers(adultOnlyOffer, [adult()])).toEqual([
      adult({ identityDocument: undefined }),
    ]);
  });

  it('requires every offer passenger exactly once and nothing extra', () => {
    expect(problemsOf(() => preparePassengers(adultOnlyOffer, []))).toEqual([
      expect.objectContaining({ passengerId: 'pas_adult1', message: 'Passenger details missing' }),
    ]);
    expect(
      problemsOf(() => preparePassengers(adultOnlyOffer, [adult(), adult({ id: 'pas_other' })])),
    ).toEqual([
      expect.objectContaining({
        passengerId: 'pas_other',
        message: 'Passenger is not part of this offer',
      }),
    ]);
    expect(problemsOf(() => preparePassengers(adultOnlyOffer, [adult(), adult()]))).toEqual([
      expect.objectContaining({ message: 'Each passenger may only be submitted once' }),
    ]);
  });

  it('rejects birth dates in the future', () => {
    const problems = problemsOf(() =>
      preparePassengers(adultOnlyOffer, [adult({ bornOn: '2099-01-01' })]),
    );
    expect(problems[0]).toMatchObject({
      field: 'bornOn',
      message: 'Date of birth cannot be in the future',
    });
  });

  it('rejects adults who are under 18 on the departure date', () => {
    const problems = problemsOf(() =>
      preparePassengers(adultOnlyOffer, [adult({ bornOn: '2010-05-01' })]),
    );
    expect(problems[0]!.message).toContain('passenger type (adult)');
  });

  it('requires the birth date to match the age used at search time', () => {
    const offer = mapOffer(makeDuffelOffer()); // includes pas_child1 aged 8
    const problems = problemsOf(() =>
      preparePassengers(offer, [
        adult(),
        adult({ id: 'pas_child1', title: 'miss', bornOn: '2015-01-01' }),
      ]),
    );
    expect(problems[0]).toMatchObject({ passengerId: 'pas_child1', field: 'bornOn' });
    expect(problems[0]!.message).toContain('search was for age 8');
  });

  it('requires lap infants to stay under 2 for the whole trip', () => {
    const offer = mapOffer(
      makeDuffelOffer({
        passengers: [
          { id: 'pas_adult1', type: 'adult', age: null },
          { id: 'pas_inf', type: 'infant_without_seat', age: null },
        ],
        slices: [
          makeDuffelOffer().slices[0]!,
          {
            ...makeDuffelOffer().slices[0]!,
            id: 'sli_back',
            segments: makeDuffelOffer().slices[0]!.segments.map((s) => ({
              ...s,
              departing_at: '2027-09-20T08:00:00',
              arriving_at: '2027-09-20T13:00:00',
            })),
          },
        ],
      }),
    );
    // 1 year old on the way out (2027-03-15) but 2 on the way back (2027-09-20)
    const problems = problemsOf(() =>
      preparePassengers(offer, [adult(), adult({ id: 'pas_inf', bornOn: '2025-08-01' })]),
    );
    expect(problems.map((p) => p.message)).toContain(
      'Lap infants must be under 2 for the whole trip.',
    );
  });

  describe('when the airline requires passports', () => {
    const offer = mapOffer(
      makeDuffelOffer({
        passenger_identity_documents_required: true,
        passengers: [{ id: 'pas_adult1', type: 'adult', age: null }],
      }),
    );
    const passport = {
      type: 'passport' as const,
      uniqueIdentifier: 'AB123456',
      issuingCountryCode: 'GB',
      expiresOn: '2032-01-01',
    };

    it('requires a passport for every passenger', () => {
      expect(problemsOf(() => preparePassengers(offer, [adult()]))[0]).toMatchObject({
        field: 'identityDocument',
      });
    });

    it('requires the passport to be valid after the last flight', () => {
      const problems = problemsOf(() =>
        preparePassengers(offer, [
          adult({ identityDocument: { ...passport, expiresOn: '2027-03-15' } }),
        ]),
      );
      expect(problems[0]).toMatchObject({ field: 'identityDocument.expiresOn' });
    });

    it('keeps the passport when valid', () => {
      expect(
        preparePassengers(offer, [adult({ identityDocument: passport })])[0]!.identityDocument,
      ).toEqual(passport);
    });
  });

  it('drops passports when the airline does not need them (data minimisation)', () => {
    const result = preparePassengers(adultOnlyOffer, [
      adult({
        identityDocument: {
          type: 'passport',
          uniqueIdentifier: 'AB123456',
          issuingCountryCode: 'GB',
          expiresOn: '2032-01-01',
        },
      }),
    ]);
    expect(result[0]!.identityDocument).toBeUndefined();
  });
});
