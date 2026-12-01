import { describe, expect, it } from 'vitest';
import { addDaysLocal, ageOnDate, todayLocal } from '@/utils/dates';
import {
  airlineOptions,
  filterOffers,
  maxStopsOf,
  sortOffers,
  totalDuration,
} from '@/utils/offers';
import { fromQuery, toQuery } from '@/utils/searchQuery';
import { connectingSlice, makeOffer, makeSlice } from '../fixtures';

const cheapSlow = makeOffer({
  id: 'cheap',
  totalAmount: '200.00',
  slices: [connectingSlice],
  owner: { name: 'Budget Air', iataCode: 'BA', logoUrl: null },
});
const fastPricey = makeOffer({
  id: 'fast',
  totalAmount: '900.00',
  slices: [makeSlice({ durationMinutes: 420, departingAt: '2027-03-15T10:00:00' })],
});
const early = makeOffer({
  id: 'early',
  totalAmount: '500.00',
  slices: [makeSlice({ durationMinutes: 480, departingAt: '2027-03-15T06:00:00' })],
});
const offers = [fastPricey, cheapSlow, early];

describe('offer helpers', () => {
  it('computes total duration and maximum stops', () => {
    expect(totalDuration(cheapSlow)).toBe(690);
    expect(maxStopsOf(cheapSlow)).toBe(1);
    expect(maxStopsOf(early)).toBe(0);
  });

  it('sorts by cheapest, fastest and earliest departure without mutating the input', () => {
    expect(sortOffers(offers, 'cheapest').map((o) => o.id)).toEqual(['cheap', 'early', 'fast']);
    expect(sortOffers(offers, 'fastest').map((o) => o.id)).toEqual(['fast', 'early', 'cheap']);
    expect(sortOffers(offers, 'earliest').map((o) => o.id)).toEqual(['early', 'fast', 'cheap']);
    expect(offers.map((o) => o.id)).toEqual(['fast', 'cheap', 'early']);
  });

  it('filters by stops, maximum price and airline', () => {
    const none = { airlines: [], maxStops: null, maxPrice: null };
    expect(filterOffers(offers, none)).toHaveLength(3);
    expect(filterOffers(offers, { ...none, maxStops: 0 }).map((o) => o.id)).toEqual([
      'fast',
      'early',
    ]);
    expect(filterOffers(offers, { ...none, maxPrice: 500 }).map((o) => o.id)).toEqual([
      'cheap',
      'early',
    ]);
    expect(filterOffers(offers, { ...none, airlines: ['Budget Air'] }).map((o) => o.id)).toEqual([
      'cheap',
    ]);
  });

  it('lists airlines alphabetically with their cheapest price', () => {
    expect(airlineOptions(offers)).toEqual([
      { name: 'Budget Air', minPrice: 200, currency: 'GBP' },
      { name: 'Duffel Airways', minPrice: 500, currency: 'GBP' },
    ]);
  });
});

describe('search parameters in the URL', () => {
  const params = {
    origin: 'LHR',
    originLabel: 'London (LHR)',
    destination: 'JFK',
    destinationLabel: 'New York (JFK)',
    departureDate: '2027-03-15',
    returnDate: '2027-03-22',
    adults: 2,
    childAges: [8, 12],
    infantAges: [0],
    cabinClass: 'business' as const,
  };

  it('round-trips through the query string', () => {
    const query = toQuery(params);
    expect(query).toEqual({
      from: 'LHR',
      to: 'JFK',
      depart: '2027-03-15',
      return: '2027-03-22',
      adults: '2',
      cabin: 'business',
      fromName: 'London (LHR)',
      toName: 'New York (JFK)',
      children: '8,12',
      infants: '0',
    });
    expect(fromQuery(query)).toEqual(params);
  });

  it('omits optional values for a one-way adult search', () => {
    const query = toQuery({
      ...params,
      returnDate: undefined,
      childAges: [],
      infantAges: [],
      originLabel: undefined,
      destinationLabel: undefined,
    });
    expect(query).not.toHaveProperty('return');
    expect(query).not.toHaveProperty('children');
    expect(query).not.toHaveProperty('fromName');
  });

  it('rejects incomplete or invalid queries and fixes bad values', () => {
    expect(fromQuery({})).toBeNull();
    expect(fromQuery({ from: 'LONDON', to: 'JFK', depart: '2027-03-15' })).toBeNull();
    const parsed = fromQuery({
      from: 'lhr',
      to: 'jfk',
      depart: '2027-03-15',
      adults: 'abc',
      cabin: 'spaceship',
      children: '5,x',
    });
    expect(parsed).toMatchObject({
      origin: 'LHR',
      destination: 'JFK',
      adults: 1,
      cabinClass: 'economy',
      childAges: [5],
    });
  });
});

describe('date helpers', () => {
  it('returns today in local time and adds days', () => {
    expect(todayLocal()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(addDaysLocal('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysLocal('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('computes ages on a given date', () => {
    expect(ageOnDate('2009-03-16', '2027-03-15')).toBe(17);
    expect(ageOnDate('2009-03-15', '2027-03-15')).toBe(18);
  });
});
