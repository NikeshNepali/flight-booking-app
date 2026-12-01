/**
 * Page-level integration tests: real views, components, composables and router working together.
 * Only the HTTP service layer is mocked, so no backend is needed.
 */
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '@/App.vue';
import { useBookingDraft } from '@/composables/useBookingDraft';
import { saveLastBooking } from '@/composables/useLastBooking';
import { ApiError } from '@/services/api';
import * as bookingsApi from '@/services/bookings';
import * as flightsApi from '@/services/flights';
import BookingConfirmationView from '@/views/BookingConfirmationView.vue';
import BookingLookupView from '@/views/BookingLookupView.vue';
import CheckoutView from '@/views/CheckoutView.vue';
import FlightDetailsView from '@/views/FlightDetailsView.vue';
import HomeView from '@/views/HomeView.vue';
import NotFoundView from '@/views/NotFoundView.vue';
import PassengerDetailsView from '@/views/PassengerDetailsView.vue';
import SearchResultsView from '@/views/SearchResultsView.vue';
import { connectingSlice, makeBooking, makeOffer, makeSlice } from '../fixtures';

vi.mock('@/services/flights', () => ({
  searchAirports: vi.fn(),
  searchFlights: vi.fn(),
  loadMoreOffers: vi.fn(),
  getOffer: vi.fn(),
  getHealth: vi.fn(),
}));
vi.mock('@/services/bookings', () => ({ createBooking: vi.fn(), lookupBooking: vi.fn() }));
vi.mock('@/services/auth', () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
  getAuthProviders: vi.fn().mockResolvedValue({ enabled: false, providers: [] }),
  signOut: vi.fn(),
  loginUrl: vi.fn(() => '/api/auth/login/github'),
}));

const flights = vi.mocked(flightsApi);
const bookings = vi.mocked(bookingsApi);

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: HomeView },
      { path: '/search', name: 'results', component: SearchResultsView },
      {
        path: '/flights/:offerId',
        name: 'flight-details',
        component: FlightDetailsView,
        props: true,
      },
      {
        path: '/book/:offerId/passengers',
        name: 'passengers',
        component: PassengerDetailsView,
        props: true,
      },
      { path: '/book/:offerId/checkout', name: 'checkout', component: CheckoutView, props: true },
      { path: '/booking/confirmation', name: 'confirmation', component: BookingConfirmationView },
      { path: '/booking/lookup', name: 'lookup', component: BookingLookupView },
      { path: '/login', name: 'login', component: { template: '<div>login</div>' } },
      {
        path: '/account/bookings',
        name: 'my-bookings',
        component: { template: '<div>mine</div>' },
      },
      { path: '/:pathMatch(.*)*', name: 'not-found', component: NotFoundView },
    ],
  });
}

async function visit(path: string) {
  const router = makeRouter();
  router.push(path);
  await router.isReady();
  const Root = defineComponent({ render: () => h(RouterView) });
  const wrapper = mount(Root, { global: { plugins: [router] }, attachTo: document.body });
  await flushPromises();
  return { wrapper, router };
}

const cheap = makeOffer({
  id: 'off_cheap',
  totalAmount: '200.00',
  slices: [connectingSlice],
  owner: { name: 'Budget Air', iataCode: 'BU', logoUrl: null },
});
const fast = makeOffer({
  id: 'off_fast',
  totalAmount: '450.20',
  slices: [makeSlice({ durationMinutes: 420 })],
});
const SEARCH =
  '/search?from=LHR&to=JFK&depart=2027-03-15&adults=1&cabin=economy&fromName=London%20(LHR)&toName=New%20York%20(JFK)';

beforeEach(() => {
  vi.clearAllMocks();
  useBookingDraft().clear();
  document.body.innerHTML = '';
});

describe('Home → search', () => {
  it('validates the form and navigates to results with the search in the URL', async () => {
    const { wrapper, router } = await visit('/');
    expect(wrapper.text()).toContain('Find Your Next Flight');

    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Choose a departure airport from the list');
    expect(wrapper.text()).toContain('Choose a destination from the list');
    expect(router.currentRoute.value.name).toBe('home');
  });

  it('selects airports from autocomplete with the keyboard', async () => {
    vi.useFakeTimers();
    flights.searchAirports.mockResolvedValue([
      {
        type: 'city',
        iataCode: 'LON',
        name: 'London',
        cityName: 'London',
        countryCode: 'GB',
        timeZone: null,
        airports: [
          {
            type: 'airport',
            iataCode: 'LHR',
            name: 'Heathrow',
            cityName: 'London',
            countryCode: 'GB',
            timeZone: null,
          },
        ],
      },
    ]);
    const { wrapper } = await visit('/');
    const input = wrapper.get('#origin');
    await input.setValue('Lon');
    await input.trigger('focus');
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();

    expect(wrapper.text()).toContain('London (all airports) · LON');
    expect(wrapper.text()).toContain('London · Heathrow (LHR)');
    await input.trigger('keydown', { key: 'ArrowDown' });
    await input.trigger('keydown', { key: 'ArrowDown' });
    await input.trigger('keydown', { key: 'Enter' });
    expect((input.element as HTMLInputElement).value).toBe('London (LHR)');
    vi.useRealTimers();
  });
});

describe('Search results', () => {
  it('shows offers with badges, sorts, filters and opens details with the seen price', async () => {
    flights.searchFlights.mockResolvedValue({
      offerRequestId: 'orq_1',
      offers: [fast, cheap],
      nextCursor: null,
    });
    const { wrapper, router } = await visit(SEARCH);

    expect(flights.searchFlights).toHaveBeenCalledWith(
      expect.objectContaining({ origin: 'LHR', destination: 'JFK', adults: 1 }),
    );
    expect(wrapper.text()).toContain('London (LHR) → New York (JFK)');
    expect(wrapper.text()).toContain('Showing 2 of 2 offers');
    let cards = wrapper.findAll('article');
    expect(cards[0]!.text()).toContain('Budget Air'); // cheapest first
    expect(cards[0]!.text()).toContain('Cheapest');
    expect(cards[1]!.text()).toContain('Fastest');

    await wrapper
      .findAll('[role="radio"]')
      .find((b) => b.text() === 'Fastest')!
      .trigger('click');
    cards = wrapper.findAll('article');
    expect(cards[0]!.text()).toContain('Duffel Airways');

    await wrapper.findAll('input[name="stops"]')[1]!.trigger('change'); // Nonstop only
    expect(wrapper.findAll('article')).toHaveLength(1);
    expect(wrapper.text()).toContain('Showing 1 of 2 offers');

    await wrapper.get('article button').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('flight-details');
    expect(router.currentRoute.value.params.offerId).toBe('off_fast');
    expect(router.currentRoute.value.query).toEqual({ p: '450.20', c: 'GBP' });
  });

  it('loads more offers without duplicating existing ones', async () => {
    flights.searchFlights.mockResolvedValue({
      offerRequestId: 'orq_1',
      offers: [fast],
      nextCursor: 'cursor_2',
    });
    flights.loadMoreOffers.mockResolvedValue({
      offerRequestId: 'orq_1',
      offers: [fast, cheap],
      nextCursor: null,
    });
    const { wrapper } = await visit(SEARCH);

    const loadMore = wrapper.findAll('button').find((b) => b.text().includes('Load more flights'))!;
    await loadMore.trigger('click');
    await flushPromises();
    expect(flights.loadMoreOffers).toHaveBeenCalledWith('orq_1', 'cursor_2');
    expect(wrapper.findAll('article')).toHaveLength(2);
    expect(wrapper.text()).not.toContain('Load more flights');
  });

  it('explains when no flights are found', async () => {
    flights.searchFlights.mockResolvedValue({
      offerRequestId: 'orq_1',
      offers: [],
      nextCursor: null,
    });
    const { wrapper } = await visit(SEARCH);
    expect(wrapper.text()).toContain('No flights found');
  });

  it('shows a configuration error without a retry button, and other errors with one', async () => {
    flights.searchFlights.mockRejectedValue(
      new ApiError('Set DUFFEL_ACCESS_TOKEN', 'CONFIG_ERROR', 503),
    );
    let { wrapper } = await visit(SEARCH);
    expect(wrapper.text()).toContain('Flight search is not configured');
    expect(wrapper.text()).not.toContain('Try again');

    flights.searchFlights.mockRejectedValueOnce(new ApiError('Timed out', 'PROVIDER_TIMEOUT', 504));
    ({ wrapper } = await visit(SEARCH));
    expect(wrapper.text()).toContain('We could not complete your search');
    flights.searchFlights.mockResolvedValue({
      offerRequestId: 'orq_1',
      offers: [fast],
      nextCursor: null,
    });
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Try again'))!
      .trigger('click');
    await flushPromises();
    expect(wrapper.findAll('article')).toHaveLength(1);
  });

  it('asks for a new search when the URL has no search', async () => {
    const { wrapper } = await visit('/search');
    expect(wrapper.text()).toContain('Missing search details');
  });
});

describe('Flight details', () => {
  it('warns when the price changed since the search and continues to passengers', async () => {
    flights.getOffer.mockResolvedValue(makeOffer({ id: 'off_fast', totalAmount: '470.00' }));
    const { wrapper, router } = await visit('/flights/off_fast?p=450.20&c=GBP');

    expect(wrapper.text()).toContain('The price has changed since your search');
    expect(wrapper.text()).toContain('Refunds not allowed');
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Continue to booking'))!
      .trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('passengers');
    expect(useBookingDraft().draft.offer!.totalAmount).toBe('470.00');
  });

  it('explains expired offers', async () => {
    flights.getOffer.mockRejectedValue(new ApiError('gone', 'OFFER_EXPIRED', 410));
    const { wrapper } = await visit('/flights/off_old');
    expect(wrapper.text()).toContain('This offer is no longer available');
  });
});

describe('Passenger details', () => {
  it('shows field errors, then continues to checkout when the form is valid', async () => {
    useBookingDraft().setOffer(makeOffer());
    const { wrapper, router } = await visit('/book/off_1/passengers');
    expect(flights.getOffer).not.toHaveBeenCalled(); // uses the offer already in the draft

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('Please fix the highlighted fields.');
    expect(wrapper.text()).toContain('Select a title');

    await wrapper.get('#p0-title').setValue('ms');
    await wrapper.get('#p0-gender').setValue('f');
    await wrapper.get('#p0-dob').setValue('1987-07-24');
    await wrapper.get('#p0-given').setValue('Amelia');
    await wrapper.get('#p0-family').setValue('Earhart');
    await wrapper.get('#contact-email').setValue('traveller@example.com');
    await wrapper.get('#contact-phone').setValue('+44 20 8016 0509');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('checkout');
  });

  it('loads the offer when opened directly and shows passport fields only when required', async () => {
    flights.getOffer.mockResolvedValue(makeOffer({ identityDocumentsRequired: true }));
    const { wrapper } = await visit('/book/off_1/passengers');
    expect(flights.getOffer).toHaveBeenCalledWith('off_1');
    expect(wrapper.text()).toContain('Passport details');
  });
});

function fillDraft() {
  const { draft, setOffer } = useBookingDraft();
  setOffer(makeOffer());
  Object.assign(draft.passengers[0]!, {
    title: 'ms',
    gender: 'f',
    givenName: 'Amelia',
    familyName: 'Earhart',
    bornOn: '1987-07-24',
  });
  draft.contact = { email: 'traveller@example.com', phone: '+442080160509' };
  return draft;
}

function bookButton(wrapper: Awaited<ReturnType<typeof visit>>['wrapper']) {
  return wrapper
    .findAll('button')
    .find((b) => b.text().includes('Book now') || b.text().includes('Booking with the airline'))!;
}

describe('Checkout', () => {
  it('sends people back to the passenger form if details are missing', async () => {
    useBookingDraft().setOffer(makeOffer());
    const { router } = await visit('/book/off_1/checkout');
    expect(router.currentRoute.value.name).toBe('passengers');
  });

  it('requires accepting the conditions, books, and shows the confirmation', async () => {
    const draft = fillDraft();
    const key = draft.idempotencyKey;
    flights.getOffer.mockResolvedValue(makeOffer());
    bookings.createBooking.mockResolvedValue({
      booking: makeBooking({ lookupToken: 'T'.repeat(43) }),
      status: 201,
    });
    const { wrapper, router } = await visit('/book/off_1/checkout');

    expect(wrapper.text()).toContain('Amelia Earhart');
    expect(wrapper.text()).toContain('test balance');
    expect(bookButton(wrapper).attributes()).toHaveProperty('disabled');

    await wrapper.get('input[type="checkbox"]').setValue(true);
    await bookButton(wrapper).trigger('click');
    await flushPromises();

    expect(bookings.createBooking).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: key,
        offerId: 'off_1',
        expectedTotal: { amount: '450.20', currency: 'GBP' },
        includeDocuments: false,
      }),
    );
    expect(router.currentRoute.value.name).toBe('confirmation');
    expect(useBookingDraft().draft.passengers).toEqual([]); // personal data cleared after booking
    expect(wrapper.text()).toContain('Your flight is booked');
    expect(wrapper.text()).toContain('T'.repeat(43));
  });

  it('makes the traveller re-accept when the airline changed the price', async () => {
    fillDraft();
    flights.getOffer.mockResolvedValue(makeOffer({ totalAmount: '480.00' }));
    const { wrapper } = await visit('/book/off_1/checkout');
    expect(wrapper.text()).toContain('The airline changed the price');
    expect(bookButton(wrapper).text()).toMatch(/480\.00/);
  });

  it('keeps the same idempotency key after a network error so retrying cannot double-book', async () => {
    const draft = fillDraft();
    const key = draft.idempotencyKey;
    flights.getOffer.mockResolvedValue(makeOffer());
    bookings.createBooking.mockRejectedValue(
      new ApiError('Cannot reach the server.', 'NETWORK_ERROR', 0),
    );
    const { wrapper } = await visit('/book/off_1/checkout');

    await wrapper.get('input[type="checkbox"]').setValue(true);
    await bookButton(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('We lost connection while booking');
    expect(wrapper.text()).toContain('will not create a second booking');
    expect(useBookingDraft().draft.idempotencyKey).toBe(key);
  });

  it('starts a new attempt after a definitive failure', async () => {
    const draft = fillDraft();
    const key = draft.idempotencyKey;
    flights.getOffer.mockResolvedValue(makeOffer());
    bookings.createBooking.mockRejectedValue(
      new ApiError('Insufficient balance', 'PAYMENT_FAILED', 402),
    );
    const { wrapper } = await visit('/book/off_1/checkout');

    await wrapper.get('input[type="checkbox"]').setValue(true);
    await bookButton(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Payment failed');
    expect(useBookingDraft().draft.idempotencyKey).not.toBe(key);
  });

  it('updates the total when the server reports a price change during booking', async () => {
    fillDraft();
    flights.getOffer.mockResolvedValue(makeOffer());
    bookings.createBooking.mockRejectedValue(
      new ApiError('Price changed', 'PRICE_CHANGED', 409, {
        totalAmount: '499.00',
        totalCurrency: 'GBP',
      }),
    );
    const { wrapper } = await visit('/book/off_1/checkout');

    await wrapper.get('input[type="checkbox"]').setValue(true);
    await bookButton(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('The price has changed');
    expect(useBookingDraft().draft.offer!.totalAmount).toBe('499.00');
    expect(bookButton(wrapper).attributes()).toHaveProperty('disabled'); // must accept again
  });
});

describe('Confirmation and lookup', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  it('confirmation shows a pending booking without claiming success', async () => {
    saveLastBooking(
      makeBooking({
        status: 'pending',
        failure: { code: 'OUTCOME_UNKNOWN', message: 'Still waiting for the airline.' },
        lookupToken: 'P'.repeat(43),
      }),
    );
    const { wrapper } = await visit('/booking/confirmation');
    expect(wrapper.text()).toContain('Your booking is being confirmed');
    expect(wrapper.text()).toContain('Please do not book again');
    expect(wrapper.text()).not.toContain('Your flight is booked');
  });

  it('copies the private code and link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    saveLastBooking(makeBooking({ lookupToken: 'C'.repeat(43) }));
    const { wrapper } = await visit('/booking/confirmation');

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Copy code'))!
      .trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('C'.repeat(43));
    expect(wrapper.text()).toContain('Copied!');

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Copy private link'))!
      .trigger('click');
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringContaining(`/booking/lookup#code=${'C'.repeat(43)}`),
    );
  });

  it('lookup rejects badly formatted codes without calling the API', async () => {
    const { wrapper } = await visit('/booking/lookup');
    await wrapper.get('#lookup-code').setValue('too-short');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Booking codes are 43 characters long');
    expect(bookings.lookupBooking).not.toHaveBeenCalled();
  });

  it('lookup shows the booking, or the API error', async () => {
    bookings.lookupBooking.mockResolvedValueOnce(makeBooking());
    const { wrapper } = await visit('/booking/lookup');
    await wrapper.get('#lookup-code').setValue('a'.repeat(43));
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('RZPNX8');

    bookings.lookupBooking.mockRejectedValueOnce(
      new ApiError('No booking matches this code.', 'NOT_FOUND', 404),
    );
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('No booking matches this code.');
    expect(wrapper.text()).not.toContain('RZPNX8');
  });

  it('opens a private link (#code=…) automatically', async () => {
    bookings.lookupBooking.mockResolvedValue(makeBooking({ bookingReference: 'LINKED' }));
    window.location.hash = `#code=${'L'.repeat(43)}`;
    const { wrapper } = await visit('/booking/lookup');
    expect(bookings.lookupBooking).toHaveBeenCalledWith('L'.repeat(43));
    expect(wrapper.text()).toContain('LINKED');
  });

  it('unknown pages show a 404 page', async () => {
    const { wrapper } = await visit('/does/not/exist');
    expect(wrapper.text()).toContain('Page not found');
  });
});

describe('App shell', () => {
  async function mountApp() {
    const router = makeRouter();
    router.push('/');
    await router.isReady();
    const wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();
    return wrapper;
  }

  it('shows the test-mode banner', async () => {
    flights.getHealth.mockResolvedValue({
      status: 'ok',
      database: 'ok',
      provider: { name: 'duffel', mode: 'test', configured: true, bookingsEnabled: true },
    });
    const text = (await mountApp()).text();
    expect(text).toContain('Test mode.');
    expect(text).toContain('SkyRoute');
  });

  it('warns when the provider is not configured', async () => {
    flights.getHealth.mockResolvedValue({
      status: 'ok',
      database: 'ok',
      provider: { name: 'duffel', mode: 'test', configured: false, bookingsEnabled: true },
    });
    expect((await mountApp()).text()).toContain('The flight provider is not configured');
  });

  it('still renders when the API is unreachable', async () => {
    flights.getHealth.mockRejectedValue(new Error('offline'));
    const text = (await mountApp()).text();
    expect(text).toContain('Find Your Next Flight');
    expect(text).not.toContain('Test mode.');
  });
});
