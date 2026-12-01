import { nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBookingDraft } from '@/composables/useBookingDraft';
import { makeBooking, makeOffer } from '../fixtures';

vi.mock('@/services/flights', () => ({ searchAirports: vi.fn() }));

describe('useBookingDraft', () => {
  beforeEach(() => useBookingDraft().clear());

  it('creates empty passenger forms from the offer and a fresh idempotency key', () => {
    const { draft, setOffer } = useBookingDraft();
    const before = draft.idempotencyKey;
    setOffer(
      makeOffer({
        passengers: [
          { id: 'pas_1', type: 'adult', age: null },
          { id: 'pas_2', type: 'child', age: 8 },
        ],
      }),
    );
    expect(draft.passengers.map((p) => [p.id, p.type, p.age, p.givenName])).toEqual([
      ['pas_1', 'adult', null, ''],
      ['pas_2', 'child', 8, ''],
    ]);
    expect(draft.idempotencyKey).not.toBe(before);
  });

  it('keeps entered details and the key when the same offer is set again (e.g. after re-pricing)', () => {
    const { draft, setOffer } = useBookingDraft();
    setOffer(makeOffer());
    draft.passengers[0]!.givenName = 'Amelia';
    const key = draft.idempotencyKey;
    setOffer(makeOffer({ totalAmount: '470.00' }));
    expect(draft.passengers[0]!.givenName).toBe('Amelia');
    expect(draft.idempotencyKey).toBe(key);
    expect(draft.offer!.totalAmount).toBe('470.00');
  });

  it('starts over for a different offer', () => {
    const { draft, setOffer } = useBookingDraft();
    setOffer(makeOffer());
    draft.passengers[0]!.givenName = 'Amelia';
    setOffer(makeOffer({ id: 'off_2' }));
    expect(draft.passengers[0]!.givenName).toBe('');
  });

  it('newAttempt rotates the key; clear wipes everything', () => {
    const { draft, setOffer, newAttempt, clear } = useBookingDraft();
    setOffer(makeOffer());
    const key = draft.idempotencyKey;
    newAttempt();
    expect(draft.idempotencyKey).not.toBe(key);
    clear();
    expect(draft.offer).toBeNull();
    expect(draft.passengers).toEqual([]);
    expect(draft.contact).toEqual({ email: '', phone: '' });
  });

  it('hasPassengerDetails requires names, birth dates and contact details for this offer', () => {
    const { draft, setOffer, hasPassengerDetails } = useBookingDraft();
    setOffer(makeOffer());
    expect(hasPassengerDetails('off_1')).toBe(false);
    Object.assign(draft.passengers[0]!, {
      givenName: 'Amelia',
      familyName: 'Earhart',
      bornOn: '1987-07-24',
    });
    expect(hasPassengerDetails('off_1')).toBe(false);
    draft.contact = { email: 'a@example.com', phone: '+442080160509' };
    expect(hasPassengerDetails('off_1')).toBe(true);
    expect(hasPassengerDetails('off_other')).toBe(false);
  });
});

describe('useLastBooking', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.resetModules();
  });

  it('keeps the booking in memory and in sessionStorage for a page refresh', async () => {
    const first = await import('@/composables/useLastBooking');
    first.saveLastBooking(makeBooking());
    expect(first.loadLastBooking()!.bookingReference).toBe('RZPNX8');

    vi.resetModules(); // simulates a page refresh: memory is gone, sessionStorage remains
    const second = await import('@/composables/useLastBooking');
    expect(second.loadLastBooking()!.bookingReference).toBe('RZPNX8');
  });

  it('returns null when nothing was saved or storage is unusable', async () => {
    const mod = await import('@/composables/useLastBooking');
    expect(mod.loadLastBooking()).toBeNull();

    sessionStorage.setItem('skyroute:last-booking', '{not json');
    expect(mod.loadLastBooking()).toBeNull();
  });

  it('still works in memory if sessionStorage throws', async () => {
    const mod = await import('@/composables/useLastBooking');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    mod.saveLastBooking(makeBooking({ bookingReference: 'MEMORY' }));
    expect(mod.loadLastBooking()!.bookingReference).toBe('MEMORY');
  });
});

describe('useAirportSearch', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function setup() {
    const flights = await import('@/services/flights');
    const { useAirportSearch } = await import('@/composables/useAirportSearch');
    const query = ref('');
    return { query, search: vi.mocked(flights.searchAirports), ...useAirportSearch(query, 250) };
  }

  it('waits for typing to pause, then searches once with the trimmed text', async () => {
    const { query, search, results, loading } = await setup();
    search.mockResolvedValue([
      {
        type: 'airport',
        iataCode: 'LHR',
        name: 'Heathrow',
        cityName: 'London',
        countryCode: 'GB',
        timeZone: null,
      },
    ]);

    query.value = 'Lo';
    await nextTick();
    query.value = 'Lon ';
    await nextTick();
    expect(loading.value).toBe(true);
    await vi.advanceTimersByTimeAsync(250);

    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]![0]).toBe('Lon');
    expect(results.value[0]!.iataCode).toBe('LHR');
    expect(loading.value).toBe(false);
  });

  it('does not search for fewer than 2 characters and clears results', async () => {
    const { query, search, results } = await setup();
    query.value = 'L';
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(search).not.toHaveBeenCalled();
    expect(results.value).toEqual([]);
  });

  it('shows the API error message', async () => {
    const { query, search, error, results } = await setup();
    // Use the same module instance as the composable (earlier tests reset the module cache).
    const { ApiError: FreshApiError } = await import('@/services/api');
    search.mockRejectedValue(new FreshApiError('Too many airport lookups.', 'RATE_LIMITED', 429));
    query.value = 'Par';
    await nextTick();
    await vi.advanceTimersByTimeAsync(250);
    expect(error.value).toBe('Too many airport lookups.');
    expect(results.value).toEqual([]);
  });
});
