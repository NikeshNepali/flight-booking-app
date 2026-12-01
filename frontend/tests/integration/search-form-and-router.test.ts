import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it, vi } from 'vitest';
import SearchForm from '@/components/flights/SearchForm.vue';
import type { SearchParams } from '@/types';
import { addDaysLocal, todayLocal } from '@/utils/dates';

vi.mock('@/services/flights', () => ({
  searchAirports: vi.fn().mockResolvedValue([]),
  getHealth: vi.fn(),
}));

const initial: SearchParams = {
  origin: 'LHR',
  originLabel: 'London (LHR)',
  destination: 'JFK',
  destinationLabel: 'New York (JFK)',
  departureDate: addDaysLocal(todayLocal(), 30),
  returnDate: addDaysLocal(todayLocal(), 37),
  adults: 2,
  childAges: [8],
  infantAges: [],
  cabinClass: 'premium_economy',
};

async function mountForm(props: { initial?: SearchParams | null }) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/search', name: 'results', component: { template: '<div />' } },
    ],
  });
  router.push('/');
  await router.isReady();
  const wrapper = mount(SearchForm, {
    props,
    global: { plugins: [router] },
    attachTo: document.body,
  });
  return { wrapper, router };
}

describe('SearchForm', () => {
  it('submits a pre-filled round trip as URL query parameters', async () => {
    const { wrapper, router } = await mountForm({ initial });
    expect((wrapper.get('#origin').element as HTMLInputElement).value).toBe('London (LHR)');
    expect((wrapper.get('#cabin').element as HTMLSelectElement).value).toBe('premium_economy');

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('results');
    expect(router.currentRoute.value.query).toMatchObject({
      from: 'LHR',
      to: 'JFK',
      depart: initial.departureDate,
      return: initial.returnDate,
      adults: '2',
      children: '8',
      cabin: 'premium_economy',
    });
    wrapper.unmount();
  });

  it('drops the return date for one-way trips and disables the field', async () => {
    const { wrapper, router } = await mountForm({ initial });
    await wrapper
      .findAll('[role="radio"]')
      .find((b) => b.text() === 'One way')!
      .trigger('click');
    expect(wrapper.get('#return').attributes()).toHaveProperty('disabled');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(router.currentRoute.value.query).not.toHaveProperty('return');
    wrapper.unmount();
  });

  it('swaps origin and destination', async () => {
    const { wrapper } = await mountForm({ initial });
    await wrapper.get('[aria-label="Swap departure and destination"]').trigger('click');
    await flushPromises();
    expect((wrapper.get('#origin').element as HTMLInputElement).value).toBe('New York (JFK)');
    expect((wrapper.get('#destination').element as HTMLInputElement).value).toBe('London (LHR)');
    wrapper.unmount();
  });

  it('rejects the same airport twice, past dates and returns before departure', async () => {
    const { wrapper, router } = await mountForm({
      initial: {
        ...initial,
        destination: 'LHR',
        destinationLabel: 'London (LHR)',
        departureDate: '2020-01-01',
        returnDate: '2019-12-31',
      },
    });
    await wrapper.get('form').trigger('submit');
    const text = wrapper.text();
    expect(text).toContain('Destination must be different from departure');
    expect(text).toContain('Departure date cannot be in the past');
    expect(text).toContain('Return must be on or after departure');
    expect(router.currentRoute.value.name).toBe('home');
    wrapper.unmount();
  });

  it('rejects dates more than a year ahead and missing dates', async () => {
    const { wrapper } = await mountForm({
      initial: { ...initial, departureDate: addDaysLocal(todayLocal(), 400), returnDate: '' },
    });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Choose a date within the next year');

    await wrapper.get('#depart').setValue('');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Choose a departure date');
    // No return date in the initial search means the form opened as one-way, so none is required.
    expect(wrapper.text()).not.toContain('Choose a return date');

    await wrapper
      .findAll('[role="radio"]')
      .find((b) => b.text() === 'Round trip')!
      .trigger('click');
    await wrapper.get('#return').setValue('');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Choose a return date');
    wrapper.unmount();
  });

  it('clears the chosen airport when the user types again', async () => {
    const { wrapper } = await mountForm({ initial });
    await wrapper.get('#origin').setValue('Par');
    await wrapper.get('#origin').trigger('input');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Choose a departure airport from the list');
    wrapper.unmount();
  });
});

describe('application router', () => {
  it('defines every page and sets the document title on navigation', async () => {
    const { default: router } = await import('@/router');
    expect(
      router
        .getRoutes()
        .map((r) => r.name)
        .sort(),
    ).toEqual(
      [
        'checkout',
        'confirmation',
        'flight-details',
        'home',
        'login',
        'lookup',
        'my-bookings',
        'not-found',
        'passengers',
        'results',
      ].sort(),
    );

    await router.push('/booking/confirmation');
    await router.isReady();
    expect(document.title).toBe('Booking confirmation · SkyRoute');

    // Pages that need sign-in.
    const protectedPages = router
      .getRoutes()
      .filter((r) => r.meta.requiresAuth)
      .map((r) => r.name)
      .sort();
    expect(protectedPages).toEqual(['checkout', 'lookup', 'my-bookings', 'passengers']);

    await router.push('/nowhere');
    expect(router.currentRoute.value.name).toBe('not-found');
    expect(document.title).toBe('Page not found · SkyRoute');
  });

  it('lazy-loads page components', async () => {
    const { default: router } = await import('@/router');
    const lazy = router.getRoutes().filter((r) => r.name !== 'home');
    for (const route of lazy) {
      // Routes visited earlier in this file are already resolved to the component itself.
      const component = route.components!.default as unknown;
      const resolved =
        typeof component === 'function'
          ? (await (component as () => Promise<{ default: unknown }>)()).default
          : component;
      expect(resolved).toBeTruthy();
    }
  });

  it('restores scroll position or scrolls to top', async () => {
    const { default: router } = await import('@/router');
    const scroll = router.options.scrollBehavior!;
    const route = router.currentRoute.value;
    expect(scroll(route, route, { left: 0, top: 120 })).toEqual({ left: 0, top: 120 });
    expect(scroll(route, route, null)).toEqual({ top: 0 });
  });
});
