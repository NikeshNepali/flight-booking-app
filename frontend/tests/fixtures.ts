/** Mock data in the app's API shapes, for tests only. */
import type { BookingView, FlightOffer, Segment, Slice } from '@/types';

const carrier = {
  name: 'Duffel Airways',
  iataCode: 'ZZ',
  logoUrl: 'https://assets.duffel.com/zz.svg',
};
const LHR = { iataCode: 'LHR', name: 'Heathrow', cityName: 'London', timeZone: 'Europe/London' };
const DUB = { iataCode: 'DUB', name: 'Dublin', cityName: 'Dublin', timeZone: 'Europe/Dublin' };
const JFK = {
  iataCode: 'JFK',
  name: 'John F. Kennedy International',
  cityName: 'New York',
  timeZone: 'America/New_York',
};

export function makeSegment(overrides: Partial<Segment> = {}): Segment {
  return {
    id: 'seg_1',
    origin: LHR,
    destination: JFK,
    departingAt: '2027-03-15T08:00:00',
    arrivingAt: '2027-03-15T11:00:00',
    durationMinutes: 480,
    marketingCarrier: carrier,
    operatingCarrier: carrier,
    flightNumber: 'ZZ101',
    aircraft: 'Airbus A350',
    cabinClass: 'economy',
    cabinMarketingName: 'Economy',
    baggage: [
      { type: 'checked', quantity: 1 },
      { type: 'carry_on', quantity: 1 },
    ],
    fareBasisCode: null,
    ...overrides,
  };
}

export function makeSlice(overrides: Partial<Slice> = {}): Slice {
  return {
    id: 'sli_1',
    origin: LHR,
    destination: JFK,
    departingAt: '2027-03-15T08:00:00',
    arrivingAt: '2027-03-15T11:00:00',
    durationMinutes: 480,
    stops: 0,
    segments: [makeSegment()],
    connections: [],
    fareBrandName: 'Basic',
    changeConditions: null,
    ...overrides,
  };
}

export const connectingSlice = makeSlice({
  id: 'sli_conn',
  departingAt: '2027-03-15T22:00:00',
  arrivingAt: '2027-03-16T09:30:00',
  durationMinutes: 690,
  stops: 1,
  segments: [
    makeSegment({
      id: 'seg_a',
      destination: DUB,
      departingAt: '2027-03-15T22:00:00',
      arrivingAt: '2027-03-15T23:20:00',
      durationMinutes: 80,
    }),
    makeSegment({
      id: 'seg_b',
      origin: DUB,
      flightNumber: 'ZZ202',
      departingAt: '2027-03-16T00:05:00',
      arrivingAt: '2027-03-16T09:30:00',
      durationMinutes: 565,
      operatingCarrier: { name: 'Partner Air', iataCode: 'PA', logoUrl: null },
    }),
  ],
  connections: [{ airport: DUB, durationMinutes: 45 }],
});

export function makeOffer(overrides: Partial<FlightOffer> = {}): FlightOffer {
  return {
    id: 'off_1',
    provider: 'duffel',
    totalAmount: '450.20',
    totalCurrency: 'GBP',
    baseAmount: '380.00',
    baseCurrency: 'GBP',
    taxAmount: '70.20',
    taxCurrency: 'GBP',
    expiresAt: '2099-01-01T00:00:00Z',
    owner: carrier,
    slices: [makeSlice()],
    passengers: [{ id: 'pas_1', type: 'adult', age: null }],
    conditions: {
      refundBeforeDeparture: { allowed: false, penaltyAmount: null, penaltyCurrency: null },
      changeBeforeDeparture: { allowed: true, penaltyAmount: '50.00', penaltyCurrency: 'GBP' },
    },
    identityDocumentsRequired: false,
    supportedIdentityDocumentTypes: ['passport'],
    paymentRequirements: {
      requiresInstantPayment: true,
      priceGuaranteeExpiresAt: null,
      paymentRequiredBy: null,
    },
    totalEmissionsKg: null,
    liveMode: false,
    ...overrides,
  };
}

export function makeBooking(overrides: Partial<BookingView> = {}): BookingView {
  return {
    status: 'confirmed',
    paymentStatus: 'paid',
    ticketingStatus: 'not_issued',
    provider: 'duffel',
    providerOrderId: 'ord_1',
    bookingReference: 'RZPNX8',
    totalAmount: '450.20',
    currency: 'GBP',
    liveMode: false,
    contactEmail: 'traveller@example.com',
    createdAt: '2026-11-30T10:00:00Z',
    updatedAt: '2026-11-30T10:00:00Z',
    itinerary: {
      owner: carrier,
      slices: [makeSlice()],
      baseAmount: '380.00',
      taxAmount: '70.20',
      conditions: makeOffer().conditions,
      tickets: [],
      cancelledAt: null,
      paymentRequiredBy: null,
    },
    passengers: [
      {
        providerPassengerId: 'pas_1',
        title: 'ms',
        givenName: 'Amelia',
        familyName: 'Earhart',
        dateOfBirth: '1987-07-24',
        passengerType: 'adult',
        ticketNumbers: [],
      },
    ],
    failure: null,
    ...overrides,
  };
}
