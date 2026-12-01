import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, http } from '@/services/api';
import { createBooking, lookupBooking } from '@/services/bookings';
import {
  getHealth,
  getOffer,
  loadMoreOffers,
  searchAirports,
  searchFlights,
} from '@/services/flights';
import { makeBooking, makeOffer } from '../fixtures';

function axiosResponse(status: number, data: unknown) {
  return { status, statusText: '', headers: {}, config: { headers: new AxiosHeaders() }, data };
}

function rejectWith(error: AxiosError) {
  return vi.spyOn(http, 'request').mockRejectedValue(error);
}

describe('apiRequest', () => {
  it('unwraps { success, data } and returns the HTTP status', async () => {
    vi.spyOn(http, 'request').mockResolvedValue(
      axiosResponse(201, { success: true, data: { id: 1 } }),
    );
    await expect(apiRequest({ url: '/x' })).resolves.toEqual({ data: { id: 1 }, status: 201 });
  });

  it('turns backend error envelopes into ApiError with code, status and field errors', async () => {
    const response = axiosResponse(400, {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid.',
        details: { fields: [{ path: 'origin', message: 'Required' }] },
      },
    });
    rejectWith(
      new AxiosError('Bad Request', 'ERR_BAD_REQUEST', undefined, undefined, response as never),
    );

    const error = (await apiRequest({ url: '/x' }).catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
      message: 'Some fields are invalid.',
    });
    expect(error.fieldErrors).toEqual([{ path: 'origin', message: 'Required' }]);
  });

  it('reports timeouts and unreachable servers in plain language', async () => {
    rejectWith(new AxiosError('timeout', 'ECONNABORTED'));
    await expect(apiRequest({ url: '/x' })).rejects.toMatchObject({
      code: 'NETWORK_TIMEOUT',
      status: 0,
    });

    rejectWith(new AxiosError('Network Error', 'ERR_NETWORK'));
    await expect(apiRequest({ url: '/x' })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('handles non-JSON error responses and unknown errors', async () => {
    rejectWith(
      new AxiosError(
        'Bad Gateway',
        'ERR_BAD_RESPONSE',
        undefined,
        undefined,
        axiosResponse(502, '<html>') as never,
      ),
    );
    await expect(apiRequest({ url: '/x' })).rejects.toMatchObject({
      code: 'HTTP_ERROR',
      status: 502,
    });

    vi.spyOn(http, 'request').mockRejectedValue(new Error('weird'));
    await expect(apiRequest({ url: '/x' })).rejects.toMatchObject({ code: 'UNKNOWN' });
  });

  it('ApiError.fieldErrors is empty when there are no details', () => {
    expect(new ApiError('x', 'X', 500).fieldErrors).toEqual([]);
  });
});

describe('flight and booking services', () => {
  it('call the right endpoints with the right payloads', async () => {
    const spy = vi
      .spyOn(http, 'request')
      .mockResolvedValue(axiosResponse(200, { success: true, data: 'ok' }));

    await searchAirports('Lon');
    expect(spy.mock.lastCall![0]).toMatchObject({ url: '/airports', params: { query: 'Lon' } });

    await searchFlights({
      origin: 'LHR',
      destination: 'JFK',
      departureDate: '2027-03-15',
      returnDate: '',
      adults: 1,
      childAges: [],
      infantAges: [],
      cabinClass: 'economy',
    });
    expect(spy.mock.lastCall![0]).toMatchObject({
      url: '/flights/search',
      method: 'POST',
      data: { origin: 'LHR', returnDate: undefined },
    });

    await loadMoreOffers('orq_1', 'cur');
    expect(spy.mock.lastCall![0]).toMatchObject({
      url: '/flights/offer-requests/orq_1/offers',
      params: { after: 'cur' },
    });

    await getOffer('off_1');
    expect(spy.mock.lastCall![0]).toMatchObject({ url: '/flights/offers/off_1' });

    await getHealth();
    expect(spy.mock.lastCall![0]).toMatchObject({ url: '/health' });

    await lookupBooking('t'.repeat(43));
    expect(spy.mock.lastCall![0]).toMatchObject({
      url: '/bookings/lookup',
      method: 'POST',
      data: { token: 't'.repeat(43) },
    });
  });

  it('createBooking trims input, normalises the phone and includes passports only when required', async () => {
    const spy = vi
      .spyOn(http, 'request')
      .mockResolvedValue(axiosResponse(201, { success: true, data: makeBooking() }));
    const passenger = {
      id: 'pas_1',
      type: 'adult' as const,
      age: null,
      title: 'ms' as const,
      gender: 'f' as const,
      givenName: ' Amelia ',
      familyName: ' Earhart ',
      bornOn: '1987-07-24',
      passportNumber: ' ab123456 ',
      passportCountry: 'gb',
      passportExpiresOn: '2032-01-01',
    };
    const base = {
      idempotencyKey: 'key-1',
      offerId: makeOffer().id,
      expectedTotal: { amount: '450.20', currency: 'GBP' },
      contact: { email: ' a@example.com ', phone: '+44 (20) 8016-0509' },
      passengers: [passenger],
    };

    const result = await createBooking({ ...base, includeDocuments: false });
    expect(result.status).toBe(201);
    const sent = spy.mock.lastCall![0].data as Record<string, unknown> & {
      passengers: Record<string, unknown>[];
    };
    expect(sent).toMatchObject({
      acceptedConditions: true,
      contact: { email: 'a@example.com', phone: '+442080160509' },
    });
    expect(sent.passengers[0]).toEqual({
      id: 'pas_1',
      title: 'ms',
      gender: 'f',
      givenName: 'Amelia',
      familyName: 'Earhart',
      bornOn: '1987-07-24',
    });

    await createBooking({ ...base, includeDocuments: true });
    const withDocs = spy.mock.lastCall![0].data as { passengers: Record<string, unknown>[] };
    expect(withDocs.passengers[0]!.identityDocument).toEqual({
      type: 'passport',
      uniqueIdentifier: 'AB123456',
      issuingCountryCode: 'GB',
      expiresOn: '2032-01-01',
    });
  });
});
