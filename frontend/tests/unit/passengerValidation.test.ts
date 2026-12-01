import { describe, expect, it } from 'vitest';
import type { PassengerForm } from '@/types';
import { validatePassengers } from '@/utils/passengerValidation';
import { makeOffer, makeSlice } from '../fixtures';

const contact = { email: 'traveller@example.com', phone: '+44 20 8016 0509' };

function passenger(overrides: Partial<PassengerForm> = {}): PassengerForm {
  return {
    id: 'pas_1',
    type: 'adult',
    age: null,
    title: 'ms',
    gender: 'f',
    givenName: 'Amelia',
    familyName: "O'Neil-Earhart",
    bornOn: '1987-07-24',
    passportNumber: '',
    passportCountry: '',
    passportExpiresOn: '',
    ...overrides,
  };
}

describe('validatePassengers', () => {
  const offer = makeOffer();

  it('accepts valid details (phone may contain spaces and dashes)', () => {
    expect(validatePassengers(offer, [passenger()], contact)).toEqual({});
    expect(
      validatePassengers(offer, [passenger()], { ...contact, phone: '+1 (415) 555-0100' }),
    ).toEqual({});
  });

  it('requires title, gender, names and birth date', () => {
    const errors = validatePassengers(
      offer,
      [passenger({ title: '', gender: '', givenName: ' ', familyName: '', bornOn: '' })],
      contact,
    );
    expect(errors).toEqual({
      '0.title': 'Select a title',
      '0.gender': 'Select a gender',
      '0.givenName': 'Required',
      '0.familyName': 'Required',
      '0.bornOn': 'Required',
    });
  });

  it('rejects names with digits or symbols', () => {
    expect(
      validatePassengers(offer, [passenger({ givenName: 'Am3lia' })], contact)['0.givenName'],
    ).toMatch(/letters/);
  });

  it('checks birth dates against the passenger type and searched age', () => {
    expect(
      validatePassengers(offer, [passenger({ bornOn: '2099-01-01' })], contact)['0.bornOn'],
    ).toBe('Date of birth cannot be in the future');
    expect(
      validatePassengers(offer, [passenger({ bornOn: '2015-01-01' })], contact)['0.bornOn'],
    ).toBe('Adults must be 18 or older on the departure date');
    expect(
      validatePassengers(
        offer,
        [passenger({ type: 'child', age: 8, bornOn: '2010-01-01' })],
        contact,
      )['0.bornOn'],
    ).toMatch(/you searched for age 8/);
  });

  it('requires lap infants to be under 2 on the return flight too', () => {
    const roundTrip = makeOffer({
      slices: [makeSlice(), makeSlice({ id: 'sli_2', departingAt: '2027-09-20T08:00:00' })],
    });
    const errors = validatePassengers(
      roundTrip,
      [passenger({ type: 'infant_without_seat', bornOn: '2025-08-01' })],
      contact,
    );
    expect(errors['0.bornOn']).toBe('Lap infants must be under 2 for the whole trip');
  });

  it('validates passports only when the airline requires them', () => {
    expect(validatePassengers(offer, [passenger()], contact)).toEqual({});
    const strict = makeOffer({ identityDocumentsRequired: true });
    expect(validatePassengers(strict, [passenger()], contact)).toEqual({
      '0.passportNumber': '5–20 letters or digits',
      '0.passportCountry': 'Use a 2-letter code, e.g. GB',
      '0.passportExpiresOn': 'Required',
    });
    expect(
      validatePassengers(
        strict,
        [
          passenger({
            passportNumber: 'AB123456',
            passportCountry: 'gb',
            passportExpiresOn: '2027-03-01',
          }),
        ],
        contact,
      )['0.passportExpiresOn'],
    ).toBe('Must be valid after your last flight');
    expect(
      validatePassengers(
        strict,
        [
          passenger({
            passportNumber: 'AB123456',
            passportCountry: 'gb',
            passportExpiresOn: '2032-01-01',
          }),
        ],
        contact,
      ),
    ).toEqual({});
  });

  it('requires a valid email and an international phone number', () => {
    const errors = validatePassengers(offer, [passenger()], {
      email: 'nope',
      phone: '020 8016 0509',
    });
    expect(errors['contact.email']).toBe('Enter a valid email address');
    expect(errors['contact.phone']).toMatch(/international format/);
  });

  it('keys errors by passenger index', () => {
    const errors = validatePassengers(
      offer,
      [passenger(), passenger({ id: 'pas_2', givenName: '' })],
      contact,
    );
    expect(Object.keys(errors)).toEqual(['1.givenName']);
  });
});
