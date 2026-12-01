import { mount } from '@vue/test-utils';
import { CircleHelp } from 'lucide-vue-next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AirlineLogo from '@/components/common/AirlineLogo.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import ErrorState from '@/components/common/ErrorState.vue';
import PassengerSelector from '@/components/common/PassengerSelector.vue';
import BookingStatus from '@/components/booking/BookingStatus.vue';
import BookingSteps from '@/components/booking/BookingSteps.vue';
import BookingDetails from '@/components/booking/BookingDetails.vue';
import FareConditions from '@/components/flights/FareConditions.vue';
import FlightCard from '@/components/flights/FlightCard.vue';
import OfferExpiry from '@/components/flights/OfferExpiry.vue';
import PriceBreakdown from '@/components/flights/PriceBreakdown.vue';
import ResultsFilters from '@/components/flights/ResultsFilters.vue';
import SliceTimeline from '@/components/flights/SliceTimeline.vue';
import { connectingSlice, makeBooking, makeOffer } from '../fixtures';

describe('FlightCard', () => {
  it('shows airline, times, stops, baggage and total price, and emits select', async () => {
    const offer = makeOffer();
    const wrapper = mount(FlightCard, { props: { offer, badge: 'Cheapest' } });
    const text = wrapper.text();
    expect(text).toContain('Duffel Airways');
    expect(text).toContain('Cheapest');
    expect(text).toContain('08:00');
    expect(text).toContain('11:00');
    expect(text).toContain('Nonstop');
    expect(text).toContain('1 checked bag · 1 carry-on');
    expect(text).toMatch(/450\.20/);
    expect(text).toContain('incl. taxes');

    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('select')![0]).toEqual([offer]);
  });

  it('shows connections, overnight arrival and other operating airlines', () => {
    const wrapper = mount(FlightCard, {
      props: {
        offer: makeOffer({
          slices: [connectingSlice],
          passengers: [
            { id: 'a', type: 'adult', age: null },
            { id: 'b', type: 'adult', age: null },
          ],
        }),
      },
    });
    const text = wrapper.text();
    expect(text).toContain('1 stop');
    expect(text).toContain('DUB');
    expect(text).toContain('+1');
    expect(text).toContain('Operated by Partner Air');
    expect(text).toContain('2 passengers');
  });
});

describe('SliceTimeline', () => {
  it('lists each segment and the connection time between them', () => {
    const text = mount(SliceTimeline, {
      props: { slice: connectingSlice, title: 'Outbound' },
    }).text();
    expect(text).toContain('Outbound: London → New York');
    expect(text).toContain('ZZ101');
    expect(text).toContain('ZZ202');
    expect(text).toContain('45m connection in Dublin');
    expect(text).toContain('short connection');
    expect(text).toContain('Operated by Partner Air');
  });
});

describe('FareConditions and PriceBreakdown', () => {
  it('shows refund and change rules', () => {
    const text = mount(FareConditions, { props: { conditions: makeOffer().conditions } }).text();
    expect(text).toContain('Refunds not allowed');
    expect(text).toMatch(/Changes allowed \(fee .*50\.00\)/);
  });

  it('itemises fare and taxes, or says when they are not itemised', () => {
    expect(mount(PriceBreakdown, { props: { offer: makeOffer() } }).text()).toMatch(
      /380\.00[\s\S]*70\.20[\s\S]*450\.20/,
    );
    const text = mount(PriceBreakdown, {
      props: { offer: makeOffer({ baseAmount: null, taxAmount: null }) },
    }).text();
    expect(text).toContain('Not itemised');
  });
});

describe('BookingStatus', () => {
  it('distinguishes a confirmed reservation from a ticketed one', () => {
    expect(mount(BookingStatus, { props: { booking: makeBooking() } }).text()).toContain(
      'Tickets not yet issued',
    );
    const ticketed = mount(BookingStatus, {
      props: { booking: makeBooking({ ticketingStatus: 'issued', liveMode: true }) },
    }).text();
    expect(ticketed).toContain('Reservation confirmed');
    expect(ticketed).toContain('Ticketed');
    expect(ticketed).not.toContain('Test booking');
  });

  it('labels pending, failed, cancelled, awaiting-payment and test bookings', () => {
    expect(
      mount(BookingStatus, { props: { booking: makeBooking({ status: 'pending' }) } }).text(),
    ).toContain('Pending confirmation');
    expect(
      mount(BookingStatus, { props: { booking: makeBooking({ status: 'failed' }) } }).text(),
    ).toContain('Booking failed');
    expect(
      mount(BookingStatus, { props: { booking: makeBooking({ status: 'cancelled' }) } }).text(),
    ).toContain('Cancelled');
    const awaiting = mount(BookingStatus, {
      props: { booking: makeBooking({ paymentStatus: 'awaiting_payment' }) },
    }).text();
    expect(awaiting).toContain('Awaiting payment');
    expect(awaiting).toContain('Test booking');
  });
});

describe('BookingDetails', () => {
  it('shows reference, order id, passengers and ticket numbers when issued', () => {
    const booking = makeBooking({
      ticketingStatus: 'issued',
      passengers: [{ ...makeBooking().passengers[0]!, ticketNumbers: ['1252212250'] }],
    });
    const text = mount(BookingDetails, { props: { booking } }).text();
    expect(text).toContain('RZPNX8');
    expect(text).toContain('ord_1');
    expect(text).toContain('Ms Amelia Earhart');
    expect(text).toContain('1252212250');
    expect(text).not.toContain('Ticket numbers will appear here');
  });

  it('explains that tickets are pending for confirmed but unticketed bookings', () => {
    expect(mount(BookingDetails, { props: { booking: makeBooking() } }).text()).toContain(
      'Ticket numbers will appear here',
    );
  });

  it('copes with a booking that has no itinerary yet', () => {
    const text = mount(BookingDetails, {
      props: {
        booking: makeBooking({
          status: 'pending',
          itinerary: null,
          providerOrderId: null,
          bookingReference: null,
        }),
      },
    }).text();
    expect(text).toContain('Not yet assigned');
  });
});

describe('BookingSteps', () => {
  it('marks the current step', () => {
    const wrapper = mount(BookingSteps, { props: { current: 2 } });
    expect(wrapper.get('[aria-current="step"]').text()).toContain('Passengers');
  });
});

describe('ErrorState, EmptyState and AirlineLogo', () => {
  it('ErrorState shows the message and emits retry', async () => {
    const wrapper = mount(ErrorState, {
      props: { message: 'Provider down', retryLabel: 'Try again' },
    });
    expect(wrapper.text()).toContain('Something went wrong');
    expect(wrapper.text()).toContain('Provider down');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('ErrorState hides the retry button without a label', () => {
    expect(
      mount(ErrorState, { props: { message: 'x' } })
        .find('button')
        .exists(),
    ).toBe(false);
  });

  it('EmptyState renders title, message and slot content', () => {
    const wrapper = mount(EmptyState, {
      props: { icon: CircleHelp, title: 'No flights found', message: 'Try other dates' },
      slots: { default: '<a href="/">New search</a>' },
    });
    expect(wrapper.text()).toContain('No flights found');
    expect(wrapper.text()).toContain('New search');
  });

  it('AirlineLogo falls back to an icon when the image fails', async () => {
    const wrapper = mount(AirlineLogo, {
      props: { carrier: { name: 'Duffel Airways', iataCode: 'ZZ', logoUrl: 'https://x/zz.svg' } },
    });
    expect(wrapper.find('img').attributes('alt')).toBe('Duffel Airways logo');
    await wrapper.get('img').trigger('error');
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.find('svg').exists()).toBe(true);
  });
});

describe('OfferExpiry', () => {
  afterEach(() => vi.useRealTimers());

  it('counts down and emits expired at zero', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    const wrapper = mount(OfferExpiry, { props: { expiresAt: '2027-01-01T10:00:03Z' } });
    expect(wrapper.text()).toContain('Offer valid for 0:03');
    await vi.advanceTimersByTimeAsync(3000);
    expect(wrapper.emitted('expired')).toHaveLength(1);
    expect(wrapper.text()).toContain('Offer expired');
  });

  it('shows hours or days for long-lived offers', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    expect(mount(OfferExpiry, { props: { expiresAt: '2027-01-01T12:30:00Z' } }).text()).toContain(
      '2h 30m',
    );
    expect(mount(OfferExpiry, { props: { expiresAt: '2027-01-05T10:00:00Z' } }).text()).toContain(
      '4 days',
    );
  });
});

describe('PassengerSelector', () => {
  function mountSelector(props: { adults: number; childAges: number[]; infantAges: number[] }) {
    const wrapper = mount(PassengerSelector, {
      props: {
        ...props,
        'onUpdate:adults': (v: number) => wrapper.setProps({ adults: v }),
        'onUpdate:childAges': (v: number[]) => wrapper.setProps({ childAges: v }),
        'onUpdate:infantAges': (v: number[]) => wrapper.setProps({ infantAges: v }),
      },
      attachTo: document.body,
    });
    return wrapper;
  }

  it('summarises the passengers and opens the panel', async () => {
    const wrapper = mountSelector({ adults: 2, childAges: [8], infantAges: [] });
    expect(wrapper.text()).toContain('2 adults, 1 child');
    await wrapper.get('button[aria-controls="passenger-panel"]').trigger('click');
    expect(wrapper.find('#passenger-panel').exists()).toBe(true);
    wrapper.unmount();
  });

  it('adds children with an age, limits infants to the number of adults and never goes below 1 adult', async () => {
    const wrapper = mountSelector({ adults: 1, childAges: [], infantAges: [] });
    await wrapper.get('button[aria-controls="passenger-panel"]').trigger('click');

    await wrapper.get('[aria-label="Add one children"]').trigger('click');
    expect(wrapper.props('childAges')).toEqual([8]);

    await wrapper.get('[aria-label="Add one infants"]').trigger('click');
    expect(wrapper.props('infantAges')).toEqual([0]);
    expect(wrapper.get('[aria-label="Add one infants"]').attributes()).toHaveProperty('disabled');
    expect(wrapper.get('[aria-label="Remove one adults"]').attributes()).toHaveProperty('disabled');

    const ageSelect = wrapper.findAll('select')[0]!;
    await ageSelect.setValue('12');
    expect(wrapper.props('childAges')).toEqual([12]);
    wrapper.unmount();
  });

  it('caps the total at 9 passengers', async () => {
    const wrapper = mountSelector({ adults: 9, childAges: [], infantAges: [] });
    await wrapper.get('button[aria-controls="passenger-panel"]').trigger('click');
    expect(wrapper.get('[aria-label="Add one adults"]').attributes()).toHaveProperty('disabled');
    expect(wrapper.get('[aria-label="Add one children"]').attributes()).toHaveProperty('disabled');
    wrapper.unmount();
  });
});

describe('ResultsFilters', () => {
  it('updates filters for stops and airlines, and resets them', async () => {
    const offers = [
      makeOffer(),
      makeOffer({
        id: 'off_2',
        totalAmount: '600.00',
        owner: { name: 'Other Air', iataCode: 'OA', logoUrl: null },
      }),
    ];
    const wrapper = mount(ResultsFilters, {
      props: {
        offers,
        modelValue: { airlines: [], maxStops: null, maxPrice: null },
        'onUpdate:modelValue': (v: unknown) => wrapper.setProps({ modelValue: v as never }),
      },
    });
    expect(wrapper.text()).toContain('Other Air');

    await wrapper.findAll('input[type="radio"]')[1]!.trigger('change'); // Nonstop only
    expect(wrapper.props('modelValue')).toMatchObject({ maxStops: 0 });

    await wrapper.findAll('input[type="checkbox"]')[1]!.trigger('change');
    expect(wrapper.props('modelValue')).toMatchObject({ airlines: ['Other Air'] });

    await wrapper.get('input[type="range"]').setValue('500');
    expect(wrapper.props('modelValue')).toMatchObject({ maxPrice: 500 });

    await wrapper.get('button').trigger('click'); // Reset
    expect(wrapper.props('modelValue')).toEqual({ airlines: [], maxStops: null, maxPrice: null });
  });
});
