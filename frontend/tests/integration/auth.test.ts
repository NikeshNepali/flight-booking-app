/**
 * Sign-in on the frontend: auth service and state, the route guard, the login and My bookings
 * pages, the header, and checkout's expired-session handling. HTTP calls are mocked.
 */
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { RouterView, createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AppHeader from '@/components/common/AppHeader.vue';
import { useAuth } from '@/composables/useAuth';
import { useBookingDraft } from '@/composables/useBookingDraft';
import { requireSignIn } from '@/router/guards';
import { codeFromHash, stashLookupCode, takeLookupCode } from '@/composables/usePendingLookupCode';
import { ApiError } from '@/services/api';
import * as authApi from '@/services/auth';
import * as bookingsApi from '@/services/bookings';
import * as flightsApi from '@/services/flights';
import BookingLookupView from '@/views/BookingLookupView.vue';
import CheckoutView from '@/views/CheckoutView.vue';
import LoginView from '@/views/LoginView.vue';
import MyBookingsView from '@/views/MyBookingsView.vue';
import PassengerDetailsView from '@/views/PassengerDetailsView.vue';
import type { CurrentUser } from '@/types';
import { makeBooking, makeOffer } from '../fixtures';

vi.mock('@/services/auth', () => ({
  getAuthProviders: vi.fn(),
  getCurrentUser: vi.fn(),
  signOut: vi.fn(),
  loginUrl: vi.fn(
    (provider: string, returnTo: string) =>
      `/api/auth/login/${provider}?returnTo=${encodeURIComponent(returnTo)}`,
  ),
}));
vi.mock('@/services/bookings', () => ({
  createBooking: vi.fn(),
  lookupBooking: vi.fn(),
  getMyBookings: vi.fn(),
}));
vi.mock('@/services/flights', () => ({
  getOffer: vi.fn(),
  searchAirports: vi.fn(),
  getHealth: vi.fn(),
}));

const auth = vi.mocked(authApi);
const bookings = vi.mocked(bookingsApi);
const flights = vi.mocked(flightsApi);

const signedIn: CurrentUser = {
  user: {
    id: 'u1',
    email: 'ada@example.com',
    emailVerified: true,
    name: 'Ada Lovelace',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1',
  },
  session: {
    provider: 'github',
    createdAt: '2026-12-01T10:00:00Z',
    expiresAt: '2026-12-08T10:00:00Z',
  },
};

async function setUser(user: CurrentUser | null) {
  auth.getCurrentUser.mockResolvedValue(user);
  await useAuth().refresh();
}

function makeRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div>home</div>' } },
      { path: '/login', name: 'login', component: LoginView },
      {
        path: '/account/bookings',
        name: 'my-bookings',
        component: MyBookingsView,
        meta: { requiresAuth: true },
      },
      {
        path: '/book/:offerId/passengers',
        name: 'passengers',
        component: PassengerDetailsView,
        props: true,
        meta: { requiresAuth: true },
      },
      {
        path: '/book/:offerId/checkout',
        name: 'checkout',
        component: CheckoutView,
        props: true,
        meta: { requiresAuth: true },
      },
      {
        path: '/flights/:offerId',
        name: 'flight-details',
        component: { template: '<div>details</div>' },
      },
      {
        path: '/booking/confirmation',
        name: 'confirmation',
        component: { template: '<div>confirmation</div>' },
      },
      {
        path: '/booking/lookup',
        name: 'lookup',
        component: BookingLookupView,
        meta: { requiresAuth: true },
      },
    ],
  });
  router.beforeEach(requireSignIn);
  return router;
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

beforeEach(async () => {
  vi.clearAllMocks();
  useBookingDraft().clear();
  document.body.innerHTML = '';
  await setUser(null);
});

describe('useAuth', () => {
  it('loads the current user once and reuses the request', async () => {
    auth.getCurrentUser.mockResolvedValue(signedIn);
    const a = useAuth();
    await a.refresh();
    auth.getCurrentUser.mockClear();
    await Promise.all([a.ensureLoaded(), a.ensureLoaded()]);
    expect(auth.getCurrentUser).not.toHaveBeenCalled();
    expect(a.state.current?.user.name).toBe('Ada Lovelace');
    expect(a.state.loaded).toBe(true);
  });

  it('treats an unreachable API as signed out', async () => {
    auth.getCurrentUser.mockRejectedValue(new Error('offline'));
    await useAuth().refresh();
    expect(useAuth().state.current).toBeNull();
    expect(useAuth().state.loaded).toBe(true);
  });

  it('signs out on the server and clears local state, even if the request fails', async () => {
    await setUser(signedIn);
    auth.signOut.mockRejectedValue(new Error('offline'));
    await expect(useAuth().signOut()).rejects.toThrow('offline');
    expect(useAuth().state.current).toBeNull();
  });

  it('starts sign-in with a full-page navigation to the backend', () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      value: { ...original, assign },
      configurable: true,
    });
    useAuth().signIn('github', '/book/off_1/passengers');
    expect(assign).toHaveBeenCalledWith(
      '/api/auth/login/github?returnTo=%2Fbook%2Foff_1%2Fpassengers',
    );
    Object.defineProperty(window, 'location', { value: original, configurable: true });
  });
});

describe('route guard', () => {
  it('sends signed-out visitors of protected pages to sign in, keeping where they were going', async () => {
    const { router, wrapper } = await visit('/book/off_1/passengers');
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.returnTo).toBe('/book/off_1/passengers');
    expect(wrapper.text()).toContain('Sign in to book');
  });

  it('lets signed-in users through', async () => {
    await setUser(signedIn);
    flights.getOffer.mockResolvedValue(makeOffer());
    const { router } = await visit('/book/off_1/passengers');
    expect(router.currentRoute.value.name).toBe('passengers');
  });

  it('never blocks public pages', async () => {
    expect(await requireSignIn({ meta: {} } as never)).toBe(true);
  });
});

describe('Login page', () => {
  it('offers the configured providers and returns to the original page after sign-in', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      value: { ...original, assign },
      configurable: true,
    });
    auth.getAuthProviders.mockResolvedValue({
      enabled: true,
      providers: [
        { id: 'github', name: 'GitHub' },
        { id: 'google', name: 'Google' },
      ],
    });

    const { wrapper } = await visit('/login?returnTo=/book/off_1/passengers');
    const buttons = wrapper.findAll('button');
    expect(buttons.map((b) => b.text())).toEqual(['Continue with GitHub', 'Continue with Google']);
    await buttons[1]!.trigger('click');
    expect(assign).toHaveBeenCalledWith(
      '/api/auth/login/google?returnTo=%2Fbook%2Foff_1%2Fpassengers',
    );
    expect(wrapper.findAll('button').every((b) => b.attributes('disabled') !== undefined)).toBe(
      true,
    );
    Object.defineProperty(window, 'location', { value: original, configurable: true });
  });

  it('ignores unsafe return paths', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      value: { ...original, assign },
      configurable: true,
    });
    auth.getAuthProviders.mockResolvedValue({
      enabled: true,
      providers: [{ id: 'github', name: 'GitHub' }],
    });
    const { wrapper } = await visit('/login?returnTo=//evil.example.com');
    await wrapper.get('button').trigger('click');
    expect(assign).toHaveBeenCalledWith('/api/auth/login/github?returnTo=%2F');
    Object.defineProperty(window, 'location', { value: original, configurable: true });
  });

  it.each([
    ['denied', 'Sign-in was cancelled'],
    ['expired', 'expired or could not be verified'],
    ['not_configured', 'not configured on the server'],
    ['something-else', 'could not complete sign-in'],
  ])('explains the "%s" error', async (code, message) => {
    auth.getAuthProviders.mockResolvedValue({
      enabled: true,
      providers: [{ id: 'github', name: 'GitHub' }],
    });
    const { wrapper } = await visit(`/login?error=${code}`);
    expect(wrapper.text()).toContain(message);
  });

  it('says when no provider is configured, or when options cannot be loaded', async () => {
    auth.getAuthProviders.mockResolvedValue({ enabled: false, providers: [] });
    let { wrapper } = await visit('/login');
    expect(wrapper.text()).toContain("Sign-in isn't available right now");

    auth.getAuthProviders.mockRejectedValue(
      new ApiError('Cannot reach the server.', 'NETWORK_ERROR', 0),
    );
    ({ wrapper } = await visit('/login'));
    expect(wrapper.text()).toContain('Cannot reach the server.');
  });

  it('skips the page for users who are already signed in', async () => {
    await setUser(signedIn);
    const { router } = await visit('/login?returnTo=/account/bookings');
    expect(router.currentRoute.value.fullPath).toBe('/account/bookings');
    expect(auth.getAuthProviders).not.toHaveBeenCalled();
  });
});

describe('My bookings page', () => {
  it('lists bookings and expands details', async () => {
    await setUser(signedIn);
    bookings.getMyBookings.mockResolvedValue([
      makeBooking(),
      makeBooking({ providerOrderId: 'ord_2', bookingReference: 'SECOND', status: 'cancelled' }),
    ]);
    const { wrapper } = await visit('/account/bookings');

    const items = wrapper.findAll('li.card');
    expect(items).toHaveLength(2);
    expect(items[0]!.text()).toContain('London → New York');
    expect(items[0]!.text()).toContain('RZPNX8');
    expect(items[1]!.text()).toContain('Cancelled');

    await items[0]!.get('button').trigger('click');
    expect(wrapper.text()).toContain('Airline booking reference');
    await items[0]!.get('button').trigger('click');
    expect(wrapper.text()).not.toContain('Airline booking reference');
  });

  it('shows an empty state and errors with retry', async () => {
    await setUser(signedIn);
    bookings.getMyBookings.mockResolvedValue([]);
    let { wrapper } = await visit('/account/bookings');
    expect(wrapper.text()).toContain('No bookings yet');

    bookings.getMyBookings.mockRejectedValueOnce(
      new ApiError('Server error', 'INTERNAL_ERROR', 500),
    );
    ({ wrapper } = await visit('/account/bookings'));
    expect(wrapper.text()).toContain('Server error');
    bookings.getMyBookings.mockResolvedValue([makeBooking()]);
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Try again'))!
      .trigger('click');
    await flushPromises();
    expect(wrapper.findAll('li.card')).toHaveLength(1);
  });

  it('copes with bookings that have no itinerary yet', async () => {
    await setUser(signedIn);
    bookings.getMyBookings.mockResolvedValue([
      makeBooking({
        itinerary: null,
        providerOrderId: null,
        bookingReference: null,
        status: 'pending',
      }),
    ]);
    const { wrapper } = await visit('/account/bookings');
    expect(wrapper.text()).toContain('Itinerary not available yet');
  });
});

describe('header', () => {
  async function mountHeader(path = '/') {
    const router = makeRouter();
    router.push(path);
    await router.isReady();
    const wrapper = mount(AppHeader, { global: { plugins: [router] } });
    await flushPromises();
    return { wrapper, router };
  }

  it('shows "Sign in" with a return path for signed-out visitors', async () => {
    const { wrapper } = await mountHeader('/flights/off_1');
    const link = wrapper.get('a[aria-label="Sign in"]');
    expect(link.attributes('href')).toBe('/login?returnTo=/flights/off_1');
  });

  it('shows the user and signs out, leaving protected pages', async () => {
    await setUser(signedIn);
    auth.signOut.mockResolvedValue(undefined);
    bookings.getMyBookings.mockResolvedValue([]);
    const { wrapper, router } = await mountHeader('/account/bookings');
    expect(wrapper.text()).toContain('Ada Lovelace');
    expect(wrapper.get('a[aria-label="My bookings"] img').attributes('src')).toBe(
      'https://avatars.githubusercontent.com/u/1',
    );

    await wrapper.get('button[aria-label="Sign out"]').trigger('click');
    await flushPromises();
    expect(auth.signOut).toHaveBeenCalled();
    expect(router.currentRoute.value.name).toBe('home');
    expect(wrapper.find('a[aria-label="Sign in"]').exists()).toBe(true);
  });
});

describe('booking pages when signed in', () => {
  it("pre-fills the contact email with the user's email", async () => {
    await setUser(signedIn);
    useBookingDraft().setOffer(makeOffer());
    const { wrapper } = await visit('/book/off_1/passengers');
    expect((wrapper.get('#contact-email').element as HTMLInputElement).value).toBe(
      'ada@example.com',
    );
  });

  it('asks to sign in again when the session ended during checkout', async () => {
    await setUser(signedIn);
    const { draft, setOffer } = useBookingDraft();
    setOffer(makeOffer());
    Object.assign(draft.passengers[0]!, {
      title: 'ms',
      gender: 'f',
      givenName: 'Ada',
      familyName: 'Lovelace',
      bornOn: '1987-07-24',
    });
    draft.contact = { email: 'ada@example.com', phone: '+442080160509' };
    flights.getOffer.mockResolvedValue(makeOffer());
    bookings.createBooking.mockRejectedValue(
      new ApiError('Please sign in to continue.', 'AUTH_REQUIRED', 401),
    );

    const { wrapper } = await visit('/book/off_1/checkout');
    await wrapper.get('input[type="checkbox"]').setValue(true);
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Book now'))!
      .trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Your session has ended');
    const link = wrapper.findAll('a').find((a) => a.text().includes('Sign in again'))!;
    expect(link.attributes('href')).toBe('/login?returnTo=/book/off_1/passengers');
  });
});

describe('Find my booking (requires sign-in)', () => {
  const CODE = 'C'.repeat(43);

  beforeEach(() => {
    sessionStorage.clear();
    window.location.hash = '';
  });

  it('sends signed-out visitors to sign in', async () => {
    const { router } = await visit('/booking/lookup');
    expect(router.currentRoute.value.name).toBe('login');
    expect(router.currentRoute.value.query.returnTo).toBe('/booking/lookup');
    expect(bookings.lookupBooking).not.toHaveBeenCalled();
  });

  it("keeps a private link's code out of the sign-in URL and looks it up after sign-in", async () => {
    const first = await visit(`/booking/lookup#code=${CODE}`);
    expect(first.router.currentRoute.value.name).toBe('login');
    expect(first.router.currentRoute.value.query.returnTo).toBe('/booking/lookup'); // no code in the URL
    expect(first.router.currentRoute.value.fullPath).not.toContain(CODE); // the address bar never shows it

    // Back from the provider, signed in: the page picks up the code kept in this tab.
    await setUser(signedIn);
    bookings.lookupBooking.mockResolvedValue(makeBooking({ bookingReference: 'LINKED' }));
    const { wrapper } = await visit('/booking/lookup');
    expect(bookings.lookupBooking).toHaveBeenCalledWith(CODE);
    expect(wrapper.text()).toContain('LINKED');
    expect(takeLookupCode()).toBeNull(); // used once
  });

  it('shows the lookup form to signed-in users with a pointer to My bookings', async () => {
    await setUser(signedIn);
    const { wrapper, router } = await visit('/booking/lookup');
    expect(router.currentRoute.value.name).toBe('lookup');
    expect(wrapper.text()).toContain('You can only open bookings made with your account');
    expect(wrapper.find('a[href="/account/bookings"]').exists()).toBe(true);
  });

  it('pending-code helpers validate and clear the stored code', () => {
    expect(codeFromHash(`#code=${CODE}`)).toBe(CODE);
    expect(codeFromHash('#code=short')).toBeNull();
    stashLookupCode(CODE);
    expect(takeLookupCode()).toBe(CODE);
    expect(takeLookupCode()).toBeNull();
    sessionStorage.setItem('skyroute:pending-lookup-code', 'not-a-code');
    expect(takeLookupCode()).toBeNull();
  });
});
