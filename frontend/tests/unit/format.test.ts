import { describe, expect, it } from 'vitest';
import {
  baggageSummary,
  conditionLabel,
  dayOffset,
  formatBirthDate,
  formatDuration,
  formatLocalDate,
  formatLocalTime,
  formatMoney,
  passengerTypeLabel,
  stopsLabel,
  timeZoneLabel,
} from '@/utils/format';

describe('formatMoney', () => {
  it('formats amounts with the currency', () => {
    expect(formatMoney('450.2', 'GBP')).toMatch(/450\.20/);
    expect(formatMoney(1000, 'USD')).toMatch(/1,000\.00/);
  });
  it('shows a dash when amount or currency is missing', () => {
    expect(formatMoney(null, 'GBP')).toBe('—');
    expect(formatMoney('10', null)).toBe('—');
  });
  it('falls back to "amount CODE" for unknown currency codes', () => {
    expect(formatMoney('10', 'NOT_A_CURRENCY')).toBe('10.00 NOT_A_CURRENCY');
  });
});

describe('durations and times', () => {
  it('formats minutes as hours and minutes', () => {
    expect(formatDuration(45)).toBe('45m');
    expect(formatDuration(120)).toBe('2h');
    expect(formatDuration(445)).toBe('7h 25m');
    expect(formatDuration(null)).toBe('Duration unavailable');
  });

  it('reads the local clock time straight from the provider string', () => {
    expect(formatLocalTime('2027-03-15T08:05:00')).toBe('08:05');
  });

  it('formats local dates without shifting time zones', () => {
    expect(formatLocalDate('2027-03-15T23:59:00', { weekday: undefined })).toMatch(/15/);
  });

  it('labels the airport time zone', () => {
    expect(timeZoneLabel('2027-01-15T08:00:00', 'America/New_York')).toBe('EST');
    expect(timeZoneLabel('2027-07-15T08:00:00', 'America/New_York')).toBe('EDT');
    expect(timeZoneLabel('2027-01-15T08:00:00', null)).toBe('');
    expect(timeZoneLabel('2027-01-15T08:00:00', 'Not/AZone')).toBe('');
  });

  it('computes overnight day offsets', () => {
    expect(dayOffset('2027-03-15T22:00:00', '2027-03-16T09:30:00')).toBe(1);
    expect(dayOffset('2027-03-15T08:00:00', '2027-03-15T11:00:00')).toBe(0);
  });

  it('formats birth dates in UTC so the day never changes', () => {
    expect(formatBirthDate('1987-07-24')).toMatch(/24/);
  });
});

describe('labels', () => {
  it('describes stops', () => {
    expect(stopsLabel(0)).toBe('Nonstop');
    expect(stopsLabel(1)).toBe('1 stop');
    expect(stopsLabel(2)).toBe('2 stops');
  });

  it('describes passenger types with ages', () => {
    expect(passengerTypeLabel('adult')).toBe('Adult');
    expect(passengerTypeLabel('child', 8)).toBe('Child (age 8)');
    expect(passengerTypeLabel('child')).toBe('Child');
    expect(passengerTypeLabel('infant_without_seat', 1)).toBe('Infant (age 1, on lap)');
    expect(passengerTypeLabel('infant_without_seat')).toBe('Infant (on lap)');
    expect(passengerTypeLabel(null)).toBe('Passenger');
  });

  it('never guesses fare conditions the airline did not provide', () => {
    expect(conditionLabel(null, 'Refunds')).toBe(
      'Refunds: information not provided by the airline',
    );
    expect(
      conditionLabel({ allowed: false, penaltyAmount: null, penaltyCurrency: null }, 'Refunds'),
    ).toBe('Refunds not allowed');
    expect(
      conditionLabel({ allowed: true, penaltyAmount: '0.00', penaltyCurrency: 'GBP' }, 'Changes'),
    ).toBe('Changes allowed free of charge');
    expect(
      conditionLabel({ allowed: true, penaltyAmount: null, penaltyCurrency: null }, 'Changes'),
    ).toBe('Changes allowed (fee may apply)');
    expect(
      conditionLabel({ allowed: true, penaltyAmount: '50.00', penaltyCurrency: 'GBP' }, 'Changes'),
    ).toMatch(/^Changes allowed \(fee .*50\.00\)$/);
  });

  it('summarises baggage', () => {
    expect(baggageSummary(undefined)).toBe('Baggage info unavailable');
    expect(baggageSummary([])).toBe('Baggage info unavailable');
    expect(baggageSummary([{ type: 'carry_on', quantity: 1 }])).toBe('No checked bag · 1 carry-on');
    expect(baggageSummary([{ type: 'checked', quantity: 2 }])).toBe('2 checked bags');
    expect(
      baggageSummary([
        { type: 'checked', quantity: 1 },
        { type: 'carry_on', quantity: 1 },
      ]),
    ).toBe('1 checked bag · 1 carry-on');
  });
});
