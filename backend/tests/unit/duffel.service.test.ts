import { describe, expect, it, vi } from 'vitest';
import {
  DuffelApiError,
  DuffelNetworkError,
  type DuffelClient,
} from '../../src/integrations/duffel/duffel.client.js';
import { mapOffer } from '../../src/integrations/duffel/duffel.mappers.js';
import { DuffelFlightProvider, toAppError } from '../../src/integrations/duffel/duffel.service.js';
import { AppError, ErrorCodes } from '../../src/utils/AppError.js';
import { makeDuffelOffer, makeDuffelOrder } from '../fixtures/duffelOffer.js';

function apiError(status: number, code?: string, type?: string, message = 'Provider message') {
  return new DuffelApiError(status, [{ code, type, message }], 'req_1');
}

describe('toAppError', () => {
  it.each([
    [apiError(401), 503, ErrorCodes.CONFIG_ERROR],
    [apiError(403), 503, ErrorCodes.CONFIG_ERROR],
    [apiError(429), 429, ErrorCodes.RATE_LIMITED],
    [apiError(422, 'offer_no_longer_available'), 410, ErrorCodes.OFFER_EXPIRED],
    [apiError(404, 'not_found'), 410, ErrorCodes.OFFER_EXPIRED],
    [apiError(422, 'price_changed'), 409, ErrorCodes.PRICE_CHANGED],
    [apiError(422, 'insufficient_balance'), 402, ErrorCodes.PAYMENT_FAILED],
    [apiError(402, undefined, 'payment_error'), 402, ErrorCodes.PAYMENT_FAILED],
    [apiError(422, 'invalid_phone_number', 'validation_error'), 422, ErrorCodes.VALIDATION_ERROR],
    [apiError(400, 'bad_request'), 422, ErrorCodes.VALIDATION_ERROR],
    [apiError(404, 'missing'), 404, ErrorCodes.NOT_FOUND],
    [apiError(409, 'already_booked', 'invalid_state_error'), 502, ErrorCodes.PROVIDER_ERROR],
  ])('maps Duffel %s to %i %s', (error, status, code) => {
    const result = toAppError(error, 'test');
    expect(result.statusCode).toBe(status);
    expect(result.code).toBe(code);
    expect(result.uncertain).toBeUndefined();
  });

  it('marks 5xx responses as uncertain (the order may exist)', () => {
    const result = toAppError(apiError(503), 'orders.create');
    expect(result).toMatchObject({
      statusCode: 502,
      code: ErrorCodes.PROVIDER_UNAVAILABLE,
      uncertain: true,
    });
  });

  it('marks timeouts and connection errors as uncertain', () => {
    expect(toAppError(new DuffelNetworkError('timeout', true), 'x')).toMatchObject({
      statusCode: 504,
      code: ErrorCodes.PROVIDER_TIMEOUT,
      uncertain: true,
    });
    expect(toAppError(new DuffelNetworkError('reset', false), 'x')).toMatchObject({
      code: ErrorCodes.PROVIDER_UNAVAILABLE,
      uncertain: true,
    });
  });

  it('passes AppErrors through and wraps unknown errors', () => {
    const original = new AppError(410, ErrorCodes.OFFER_EXPIRED, 'gone');
    expect(toAppError(original, 'x')).toBe(original);
    expect(toAppError(new Error('boom'), 'x')).toMatchObject({
      statusCode: 502,
      code: ErrorCodes.PROVIDER_ERROR,
    });
  });

  it('keeps the provider message for validation errors so users can fix input', () => {
    const result = toAppError(
      apiError(422, 'invalid_phone_number', 'validation_error', 'Phone is invalid'),
      'x',
    );
    expect(result.message).toBe('Phone is invalid');
    expect(result.details).toEqual({ providerCode: 'invalid_phone_number' });
  });
});

function providerWith(
  handler: (method: string, path: string, options: Record<string, unknown>) => unknown,
  liveMode = false,
) {
  const request = vi.fn(
    async (method: string, path: string, options: Record<string, unknown> = {}) =>
      handler(method, path, options),
  );
  const provider = new DuffelFlightProvider({ request } as unknown as DuffelClient, liveMode);
  return { provider, request };
}

describe('DuffelFlightProvider', () => {
  it('searchPlaces maps suggestions and drops places without an IATA code', async () => {
    const { provider, request } = providerWith(() => ({
      data: [
        {
          type: 'city',
          id: 'cit_1',
          iata_code: 'LON',
          name: 'London',
          iata_country_code: 'GB',
          airports: [{ iata_code: 'LHR', name: 'Heathrow' }],
        },
        { type: 'airport', id: 'arp_2', iata_code: null, name: 'Heliport' },
      ],
    }));
    const places = await provider.searchPlaces('Lon');
    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({ type: 'city', iataCode: 'LON', cityName: 'London' });
    expect(places[0]!.airports![0]).toMatchObject({
      iataCode: 'LHR',
      cityName: 'London',
      countryCode: 'GB',
    });
    expect(request).toHaveBeenCalledWith('GET', '/places/suggestions', {
      query: { query: 'Lon' },
      timeoutMs: 10_000,
    });
  });

  it('searchOffers builds a round-trip offer request with ages, then lists offers sorted by price', async () => {
    const { provider, request } = providerWith((method, path) => {
      if (path === '/air/offer_requests') return { data: { id: 'orq_9', live_mode: false } };
      return {
        data: [makeDuffelOffer(), makeDuffelOffer({ id: 'off_dup' })],
        meta: { after: 'cursor_2' },
      };
    });

    const page = await provider.searchOffers(
      {
        origin: 'LHR',
        destination: 'JFK',
        departureDate: '2027-03-15',
        returnDate: '2027-03-22',
        adults: 2,
        childAges: [8],
        infantAges: [1],
        cabinClass: 'business',
      },
      50,
    );

    const [, , createOptions] = request.mock.calls[0]!;
    expect(createOptions).toEqual({
      query: { return_offers: false, supplier_timeout: 20_000 },
      body: {
        slices: [
          { origin: 'LHR', destination: 'JFK', departure_date: '2027-03-15' },
          { origin: 'JFK', destination: 'LHR', departure_date: '2027-03-22' },
        ],
        passengers: [{ type: 'adult' }, { type: 'adult' }, { age: 8 }, { age: 1 }],
        cabin_class: 'business',
        max_connections: 1,
      },
    });
    expect(request.mock.calls[1]).toEqual([
      'GET',
      '/air/offers',
      { query: { offer_request_id: 'orq_9', limit: 50, sort: 'total_amount', after: undefined } },
    ]);
    expect(page.offerRequestId).toBe('orq_9');
    expect(page.nextCursor).toBe('cursor_2');
    expect(page.offers).toHaveLength(1); // identical offers are de-duplicated
  });

  it('listOffers passes the cursor and returns null when there are no more pages', async () => {
    const { provider, request } = providerWith(() => ({ data: [] }));
    const page = await provider.listOffers('orq_1', 'cursor_x', 50);
    expect(request.mock.calls[0]![2]).toMatchObject({ query: { after: 'cursor_x' } });
    expect(page).toEqual({ offerRequestId: 'orq_1', offers: [], nextCursor: null });
  });

  it('getOffer returns the latest offer', async () => {
    const { provider, request } = providerWith(() => ({ data: makeDuffelOffer() }));
    const offer = await provider.getOffer('off_0000TestOffer1');
    expect(offer.totalAmount).toBe('450.20');
    expect(request).toHaveBeenCalledWith('GET', '/air/offers/off_0000TestOffer1', {
      query: { return_available_services: false },
    });
  });

  it('getOffer rejects offers whose expiry time has passed', async () => {
    const { provider } = providerWith(() => ({
      data: makeDuffelOffer({ expires_at: '2020-01-01T00:00:00Z' }),
    }));
    await expect(provider.getOffer('off_1')).rejects.toMatchObject({
      code: ErrorCodes.OFFER_EXPIRED,
    });
  });

  it('refuses live-mode data when configured for test mode (and vice versa)', async () => {
    const live = providerWith(() => ({ data: makeDuffelOffer({ live_mode: true }) }), false);
    await expect(live.provider.getOffer('off_1')).rejects.toMatchObject({
      code: ErrorCodes.CONFIG_ERROR,
    });

    const test = providerWith(() => ({ data: makeDuffelOffer({ live_mode: false }) }), true);
    await expect(test.provider.getOffer('off_1')).rejects.toMatchObject({
      code: ErrorCodes.CONFIG_ERROR,
    });
  });

  it('translates client errors into AppErrors', async () => {
    const { provider } = providerWith(() => {
      throw apiError(422, 'offer_no_longer_available');
    });
    await expect(provider.getOffer('off_1')).rejects.toMatchObject({
      code: ErrorCodes.OFFER_EXPIRED,
    });
  });

  it('createOrder sends an instant balance payment, links infants to adults and tags the booking id', async () => {
    const offer = mapOffer(
      makeDuffelOffer({
        passengers: [
          { id: 'pas_a1', type: 'adult' },
          { id: 'pas_a2', type: 'adult' },
          { id: 'pas_i1', type: 'infant_without_seat', age: 1 },
        ],
      }),
    );
    const { provider, request } = providerWith(() => ({ data: makeDuffelOrder() }));
    const base = { title: 'ms' as const, gender: 'f' as const, givenName: 'A', familyName: 'B' };

    const order = await provider.createOrder({
      offer,
      bookingId: '7f1e6a8e-1c1b-4c47-9a4c-3f3b6a1d2e10',
      contact: { email: 'a@example.com', phone: '+442080160509' },
      passengers: [
        {
          ...base,
          id: 'pas_a1',
          bornOn: '1980-01-01',
          identityDocument: {
            type: 'passport',
            uniqueIdentifier: 'AB123456',
            issuingCountryCode: 'GB',
            expiresOn: '2031-01-01',
          },
        },
        { ...base, id: 'pas_a2', bornOn: '1982-01-01' },
        { ...base, id: 'pas_i1', bornOn: '2026-01-01' },
      ],
    });

    expect(order.id).toBe('ord_0000TestOrder1');
    const [method, path, rawOptions] = request.mock.calls[0]!;
    const options = rawOptions ?? {};
    expect([method, path, options.timeoutMs]).toEqual(['POST', '/air/orders', 90_000]);
    const body = options.body as Record<string, unknown> & {
      passengers: Record<string, unknown>[];
    };
    expect(body).toMatchObject({
      type: 'instant',
      selected_offers: [offer.id],
      payments: [{ type: 'balance', currency: 'GBP', amount: '450.20' }],
      metadata: { booking_id: '7f1e6a8e-1c1b-4c47-9a4c-3f3b6a1d2e10' },
    });
    expect(body.passengers[0]).toMatchObject({
      id: 'pas_a1',
      given_name: 'A',
      born_on: '1980-01-01',
      email: 'a@example.com',
      phone_number: '+442080160509',
      infant_passenger_id: 'pas_i1',
      identity_documents: [
        {
          type: 'passport',
          unique_identifier: 'AB123456',
          issuing_country_code: 'GB',
          expires_on: '2031-01-01',
        },
      ],
    });
    expect(body.passengers[1]).not.toHaveProperty('infant_passenger_id');
    expect(body.passengers[1]).not.toHaveProperty('identity_documents');
  });

  it('getOrder maps the order', async () => {
    const { provider, request } = providerWith(() => ({ data: makeDuffelOrder() }));
    const order = await provider.getOrder('ord_0000TestOrder1');
    expect(order.bookingReference).toBe('RZPNX8');
    expect(request).toHaveBeenCalledWith('GET', '/air/orders/ord_0000TestOrder1');
  });
});
