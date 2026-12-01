# Test report

Generated on **2026-12-01** with Node.js 24.16.0, Vitest 5.1.0 and V8 coverage, against PostgreSQL 17 (Docker).
How to run the tests yourself: [Testing](testing.md).

## Summary

| Suite | Test files | Tests | Result |
|---|---|---|---|
| Backend unit | 16 | 206 | ✅ all passed |
| Backend integration (PostgreSQL) | 4 | 34 | ✅ all passed |
| Frontend unit | 5 | 48 | ✅ all passed |
| Frontend components | 1 | 21 | ✅ all passed |
| Frontend page integration | 3 | 61 | ✅ all passed |
| **Total** | **29** | **370** | ✅ **370 passed, 0 failed** |

## Coverage

| App | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| Backend (unit + integration) | 97.01% (844/870) | 86.02% (554/644) | 96.39% (214/222) | 97.62% (780/799) |
| Frontend | 92.29% (1066/1155) | 84.81% (961/1133) | 84.83% (263/310) | 93.52% (953/1019) |

Both apps meet the minimum thresholds set in their `vitest.config.ts` (see [Testing → Coverage](testing.md#coverage)).

### Backend coverage by file

| File | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| `src/app.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/config/env.ts` | 100.0% | 95.0% | 100.0% | 100.0% |
| `src/db/index.ts` | 75.0% | 50.0% | 0.0% | 75.0% |
| `src/db/schema/auth.ts` | 75.0% | 100.0% | 60.0% | 75.0% |
| `src/db/schema/bookings.ts` | 78.6% | 100.0% | 57.1% | 78.6% |
| `src/db/schema/index.ts` | 0.0% | 0.0% | 0.0% | 0.0% |
| `src/integrations/duffel/duffel.client.ts` | 100.0% | 95.8% | 100.0% | 100.0% |
| `src/integrations/duffel/duffel.mappers.ts` | 100.0% | 67.6% | 100.0% | 100.0% |
| `src/integrations/duffel/duffel.service.ts` | 100.0% | 89.5% | 100.0% | 100.0% |
| `src/integrations/duffel/index.ts` | 0.0% | 100.0% | 100.0% | 0.0% |
| `src/middleware/errorHandler.ts` | 100.0% | 83.3% | 100.0% | 100.0% |
| `src/middleware/rateLimit.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/middleware/requireProvider.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/modules/auth/auth.middleware.ts` | 96.9% | 100.0% | 100.0% | 96.0% |
| `src/modules/auth/auth.module.ts` | 100.0% | 66.7% | 100.0% | 100.0% |
| `src/modules/auth/auth.repository.ts` | 100.0% | 83.3% | 100.0% | 100.0% |
| `src/modules/auth/auth.routes.ts` | 96.4% | 84.8% | 100.0% | 95.9% |
| `src/modules/auth/auth.types.ts` | 0.0% | 0.0% | 0.0% | 0.0% |
| `src/modules/auth/oauth.providers.ts` | 96.2% | 76.2% | 87.5% | 100.0% |
| `src/modules/auth/oauth.service.ts` | 97.7% | 97.1% | 90.0% | 100.0% |
| `src/modules/auth/session.service.ts` | 98.0% | 100.0% | 100.0% | 97.7% |
| `src/modules/bookings/bookings.controller.ts` | 100.0% | 50.0% | 100.0% | 100.0% |
| `src/modules/bookings/bookings.passengers.ts` | 100.0% | 95.0% | 100.0% | 100.0% |
| `src/modules/bookings/bookings.repository.ts` | 100.0% | 87.5% | 100.0% | 100.0% |
| `src/modules/bookings/bookings.routes.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/modules/bookings/bookings.service.ts` | 94.8% | 84.0% | 100.0% | 95.9% |
| `src/modules/bookings/bookings.validation.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/modules/flights/flights.controller.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/modules/flights/flights.routes.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/modules/flights/flights.service.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/modules/flights/flights.validation.ts` | 95.0% | 92.8% | 100.0% | 95.0% |
| `src/modules/webhooks/webhooks.routes.ts` | 100.0% | 50.0% | 100.0% | 100.0% |
| `src/modules/webhooks/webhooks.service.ts` | 84.8% | 86.8% | 100.0% | 90.0% |
| `src/modules/webhooks/webhookSignature.ts` | 92.8% | 87.5% | 100.0% | 91.7% |
| `src/utils/AppError.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/utils/cookies.ts` | 84.6% | 75.0% | 100.0% | 100.0% |
| `src/utils/crypto.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/utils/dates.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/utils/duration.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/utils/http.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/utils/logger.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| **All files** | **97.0%** | **86.0%** | **96.4%** | **97.6%** |
Notes:
- `src/integrations/duffel/index.ts` only creates the real Duffel client from environment variables; tests use fakes so
  no network calls are made.
- `src/db/index.ts`: the uncovered line is the handler that logs a dropped idle database connection. It was verified
  manually by restarting PostgreSQL while the API was running.
- Remaining uncovered branches are mostly optional-field fallbacks in the Duffel mappers (values Duffel may omit).

### Frontend coverage by file

| File | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| `src/App.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/booking/BookingDetails.vue` | 100.0% | 86.2% | 100.0% | 100.0% |
| `src/components/booking/BookingStatus.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/booking/BookingSteps.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/booking/PassengerFields.vue` | 89.7% | 91.4% | 72.7% | 88.5% |
| `src/components/common/AirlineLogo.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/common/AirportAutocomplete.vue` | 83.3% | 82.1% | 73.3% | 84.8% |
| `src/components/common/AppHeader.vue` | 100.0% | 79.2% | 100.0% | 100.0% |
| `src/components/common/EmptyState.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/common/ErrorState.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/common/PassengerSelector.vue` | 78.9% | 73.2% | 77.3% | 82.6% |
| `src/components/flights/FareConditions.vue` | 88.9% | 87.5% | 100.0% | 100.0% |
| `src/components/flights/FlightCard.vue` | 100.0% | 75.0% | 100.0% | 100.0% |
| `src/components/flights/FlightCardSkeleton.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/flights/OfferExpiry.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/flights/PriceBreakdown.vue` | 100.0% | 83.3% | 100.0% | 100.0% |
| `src/components/flights/ResultsFilters.vue` | 96.2% | 84.6% | 92.3% | 95.7% |
| `src/components/flights/SearchForm.vue` | 88.9% | 95.1% | 64.3% | 87.5% |
| `src/components/flights/SliceSummary.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/components/flights/SliceTimeline.vue` | 100.0% | 75.0% | 100.0% | 100.0% |
| `src/composables/useAirportSearch.ts` | 95.7% | 66.7% | 100.0% | 100.0% |
| `src/composables/useAuth.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/composables/useBookingDraft.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/composables/useLastBooking.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/composables/usePendingLookupCode.ts` | 90.0% | 100.0% | 100.0% | 90.0% |
| `src/router/guards.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/router/index.ts` | 100.0% | 75.0% | 100.0% | 100.0% |
| `src/services/api.ts` | 100.0% | 92.8% | 100.0% | 100.0% |
| `src/services/auth.ts` | 0.0% | 0.0% | 0.0% | 0.0% |
| `src/services/bookings.ts` | 71.4% | 100.0% | 75.0% | 71.4% |
| `src/services/flights.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/utils/dates.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/utils/format.ts` | 100.0% | 98.1% | 100.0% | 100.0% |
| `src/utils/offers.ts` | 100.0% | 79.4% | 100.0% | 100.0% |
| `src/utils/passengerValidation.ts` | 100.0% | 95.2% | 100.0% | 100.0% |
| `src/utils/searchQuery.ts` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/views/BookingConfirmationView.vue` | 84.0% | 81.8% | 66.7% | 87.0% |
| `src/views/BookingLookupView.vue` | 100.0% | 96.3% | 100.0% | 100.0% |
| `src/views/CheckoutView.vue` | 87.8% | 79.5% | 70.8% | 90.1% |
| `src/views/FlightDetailsView.vue` | 85.4% | 61.7% | 72.7% | 92.8% |
| `src/views/HomeView.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/views/LoginView.vue` | 100.0% | 97.4% | 100.0% | 100.0% |
| `src/views/MyBookingsView.vue` | 100.0% | 89.1% | 100.0% | 100.0% |
| `src/views/NotFoundView.vue` | 100.0% | 100.0% | 100.0% | 100.0% |
| `src/views/PassengerDetailsView.vue` | 85.0% | 82.0% | 60.0% | 88.6% |
| `src/views/SearchResultsView.vue` | 87.2% | 73.6% | 75.0% | 91.1% |
| **All files** | **92.3%** | **84.8%** | **84.8%** | **93.5%** |
Notes:
- Lower function coverage in `AirportAutocomplete.vue`, `PassengerSelector.vue` and `PassengerFields.vue` comes from
  small inline event handlers (mouse hover, outside clicks) that are not exercised individually.
- `views/*` are covered through page-level tests that drive the real router.

## What the integration tests prove

- Migrations create the expected tables, enums, constraints and indexes.
- A booking is stored as `confirmed` only with a Duffel order id — the database rejects anything else.
- Sessions are stored as SHA-256 hashes with encrypted context; expired sessions and logouts remove the row; bookings are linked to the signed-in user and listed per user.
- Only the SHA-256 hash of a lookup token is stored; the token itself never reaches the database.
- Three simultaneous identical booking requests produce **one** order and one row.
- A timed-out booking stays `pending` and is confirmed later by a signed `order.created` webhook; duplicate deliveries are ignored.
- Cancellations and ticket issuance from `order.updated` webhooks are applied to the stored booking.

## Reproducing this report

```bash
npm run db:up
```

```bash
npm run test:coverage
```

HTML reports: `backend/coverage/index.html` and `frontend/coverage/index.html`.
