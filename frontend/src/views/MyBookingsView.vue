<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ChevronDown, ChevronUp, Plane, Ticket } from 'lucide-vue-next';
import BookingDetails from '@/components/booking/BookingDetails.vue';
import BookingStatus from '@/components/booking/BookingStatus.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import ErrorState from '@/components/common/ErrorState.vue';
import { ApiError } from '@/services/api';
import { getMyBookings } from '@/services/bookings';
import type { BookingView } from '@/types';
import { formatDateTime, formatLocalDate, formatMoney } from '@/utils/format';

const bookings = ref<BookingView[] | null>(null);
const error = ref<ApiError | null>(null);
const expanded = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    bookings.value = await getMyBookings();
  } catch (e) {
    error.value =
      e instanceof ApiError ? e : new ApiError('Could not load your bookings.', 'UNKNOWN', 0);
  }
}
onMounted(load);

function keyOf(booking: BookingView, index: number) {
  return booking.providerOrderId ?? `${booking.createdAt}-${index}`;
}

function route(booking: BookingView) {
  const slices = booking.itinerary?.slices ?? [];
  if (!slices.length) return 'Itinerary not available yet';
  const first = slices[0]!;
  const last = slices[slices.length - 1]!;
  const trip =
    slices.length === 2 && last.destination.iataCode === first.origin.iataCode ? ' (return)' : '';
  return `${first.origin.cityName ?? first.origin.iataCode} → ${first.destination.cityName ?? first.destination.iataCode}${trip}`;
}
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 py-8">
    <h1 class="text-2xl font-bold">My bookings</h1>
    <p class="mt-1 text-sm text-slate-600">Flights you booked while signed in.</p>

    <div v-if="!bookings && !error" class="mt-6 space-y-3" aria-busy="true">
      <div v-for="n in 3" :key="n" class="card space-y-2 p-5">
        <div class="skeleton h-5 w-48" />
        <div class="skeleton h-4 w-64" />
      </div>
    </div>

    <ErrorState
      v-else-if="error"
      class="mt-6"
      :message="error.message"
      retry-label="Try again"
      @retry="load"
    />

    <EmptyState
      v-else-if="bookings && bookings.length === 0"
      class="mt-6"
      :icon="Plane"
      title="No bookings yet"
      message="When you book a flight while signed in, it shows up here."
    >
      <RouterLink to="/" class="btn-primary">Search flights</RouterLink>
    </EmptyState>

    <ul v-else-if="bookings" class="mt-6 space-y-3">
      <li v-for="(booking, index) in bookings" :key="keyOf(booking, index)" class="card p-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p class="flex items-center gap-2 font-semibold">
              <Ticket class="size-4 text-primary-600" aria-hidden="true" />{{ route(booking) }}
            </p>
            <p class="mt-1 text-sm text-slate-600">
              <template v-if="booking.itinerary?.slices[0]"
                >{{ formatLocalDate(booking.itinerary.slices[0].departingAt) }} ·
              </template>
              Reference
              <span class="font-mono font-semibold">{{ booking.bookingReference ?? '—' }}</span> ·
              booked
              {{ formatDateTime(booking.createdAt) }}
            </p>
          </div>
          <p class="text-lg font-bold">{{ formatMoney(booking.totalAmount, booking.currency) }}</p>
        </div>
        <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
          <BookingStatus :booking="booking" />
          <button
            type="button"
            class="btn-ghost"
            :aria-expanded="expanded === keyOf(booking, index)"
            @click="expanded = expanded === keyOf(booking, index) ? null : keyOf(booking, index)"
          >
            <component
              :is="expanded === keyOf(booking, index) ? ChevronUp : ChevronDown"
              class="size-4"
              aria-hidden="true"
            />
            {{ expanded === keyOf(booking, index) ? 'Hide details' : 'View details' }}
          </button>
        </div>
        <div v-if="expanded === keyOf(booking, index)" class="mt-4 border-t border-slate-100 pt-4">
          <BookingDetails :booking="booking" />
        </div>
      </li>
    </ul>
  </div>
</template>
