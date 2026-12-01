# Testing

The project has **370 automated tests** across the backend and frontend, in three layers:

| Layer | Where | Needs | What it checks |
|---|---|---|---|
| Backend unit | `backend/tests/unit/` | nothing | Business logic, validation, Duffel client/mapping, middleware, config, HTTP routes (in-memory repository, fake provider) |
| Backend integration | `backend/tests/integration/` | PostgreSQL | Real database: migrations, constraints, repository, and full HTTP flows (booking → lookup → webhooks) |
| Frontend unit, component and page tests | `frontend/tests/` | nothing | Utilities, composables, API client, components, and whole pages with a real router |

Latest results and coverage: [Test report](test-report.md).

## Commands

| Command (from the repository root) | Runs |
|---|---|
| `npm test` | Backend unit tests + all frontend tests (no database needed) |
| `npm run test:integration` | Backend integration tests (needs PostgreSQL) |
| `npm run test:all` | Everything |
| `npm run test:coverage` | Everything, with coverage reports and minimum thresholds |

Per app:

| Command | Runs |
|---|---|
| `npm run test -w backend` | Backend unit tests |
| `npm run test:integration -w backend` | Backend integration tests |
| `npm run test:coverage -w backend` | Backend unit + integration with coverage |
| `npm run test:watch -w backend` | Backend unit tests in watch mode |
| `npm run test -w frontend` | Frontend tests |
| `npm run test:coverage -w frontend` | Frontend tests with coverage |
| `npm run test:watch -w frontend` | Frontend tests in watch mode |

### Integration tests and the database

Start PostgreSQL first:

```bash
npm run db:up
```

The integration setup (`backend/tests/integration/globalSetup.ts`) creates a separate database called
`flightbooking_test` if it doesn't exist and applies all migrations. Your development database is never touched. Every
test starts with empty tables. To use another server, set `TEST_DATABASE_URL`.

## Coverage

`npm run test:coverage` writes reports to `backend/coverage/` and `frontend/coverage/` (git-ignored):

| File | Use |
|---|---|
| `coverage/index.html` | Browsable report: open it in a browser to see covered and uncovered lines |
| `coverage/coverage-summary.json` | Totals per file (machine-readable) |
| `coverage/lcov.info` | For editors and coverage services |

Minimum thresholds make the coverage run fail if coverage drops noticeably:

| | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| Backend | 95% | 80% | 95% | 95% |
| Frontend | 90% | 80% | 80% | 90% |

Excluded from backend coverage: `server.ts` and `db/migrate.ts` (process entry points), migration SQL and type-only
files. Excluded from frontend coverage: `main.ts`, `env.d.ts` and type-only files.

## What is covered

### Backend unit (`backend/tests/unit/`)

| File | Covers |
|---|---|
| `duffel.client.test.ts` | Request headers, query strings, `data` body wrapping, error parsing with request ids, non-JSON errors, timeouts vs network errors |
| `duffel.service.test.ts` | Every Duffel error → app error mapping (including "uncertain" errors), offer request body (round trips, ages, cabin), pagination, expiry, live/test mode guard, order body (balance payment, infant linking, passports, metadata) |
| `duffel.mappers.test.ts` | Durations, stops, layovers, baggage, operating carriers, null conditions, e-tickets, offer de-duplication |
| `bookings.service.test.ts` | Confirmed only after order creation; ticketed vs not; idempotent replays; price changes; expired offers; failures vs unknown outcomes; disabled live bookings; webhook reconciliation; cancellations; lookup refresh from the provider |
| `bookings.passengers.test.ts` | Missing/extra/duplicate passengers, future birth dates, adult age, searched age, lap infants on return flights, passport rules and data minimisation |
| `validation.test.ts` | Search, booking and lookup input rules |
| `webhooks.test.ts` | Signature verification, tampering, replay window, payload parsing, de-duplication |
| `routes.test.ts` | Airports, offers and pagination routes; booking 201/202/400; lookup; webhook raw-body signatures; CORS; serving the built web app; CSP |
| `app.test.ts` | Response envelope, validation details, search endpoint, 404s |
| `middleware.test.ts` | Error handler (AppError, bad JSON, oversized body, hidden 500s), provider-configured check, rate limiting (429) |
| `env.test.ts` | Config defaults, CORS origins incl. Render URL, token/mode mismatch refusal, live-booking switch, invalid config |
| `utils.test.ts` | Dates, durations, ages, token generation/hashing, HMAC, `parseOrThrow`, logger |
| `auth.crypto.test.ts` | HKDF key derivation, HMAC signing, AES-256-GCM (tampering, wrong key/context), PKCE, constant-time compare |
| `session.service.test.ts` | Signed random ids, hashed storage, encrypted context, absolute expiry, idle timeout, activity tracking, revocation |
| `oauth.service.test.ts` | Authorization URL (PKCE S256, state), return-path safety, callback checks, token exchange, GitHub/Google profiles |
| `auth.routes.test.ts` | Full sign-in redirect flow with a fake provider, cookie flags, session fixation, logout, CSRF, protected bookings, My bookings, disabled sign-in |

### Backend integration (`backend/tests/integration/`)

| File | Covers |
|---|---|
| `schema.test.ts` | Tables, enums, unique/check constraints, indexes and `NUMERIC(12,2)` money after running the real migrations |
| `bookings.repository.test.ts` | Transactional create, duplicate idempotency keys (rollback), all finders, JSONB snapshot, `confirmed`-needs-order constraint, currency/amount/unique checks, cascade delete, webhook event de-duplication and `SET NULL` |
| `auth.test.ts` | Users and identities (no linking by email), sessions (touch, expiry, clean-up), cascades, hashed/encrypted session rows, bookings per user, logout and expiry via the API |
| `api.test.ts` | Real app + real database: booking → stored rows (only the token hash) → lookup; three concurrent identical requests create one order; price change stores nothing; failed bookings; pending → confirmed via signed `order.created` webhook; cancellation/ticketing via `order.updated`; mode-mismatch and unknown-order webhooks |

### Frontend (`frontend/tests/`)

| File | Covers |
|---|---|
| `unit/format.test.ts` | Money, durations, local times, time-zone labels, overnight offsets, condition and baggage labels |
| `unit/offers-and-query.test.ts` | Sorting, filtering, airline list, search parameters ↔ URL, date helpers |
| `unit/passengerValidation.test.ts` | Same passenger rules as the backend |
| `unit/services.test.ts` | API client envelope unwrapping and error mapping; every service call's URL and payload |
| `unit/composables.test.ts` | Booking draft (idempotency key rules), last booking (sessionStorage), debounced airport search |
| `components/components.test.ts` | Flight card, timeline, conditions, price, booking status/details, steps, error/empty states, logo fallback, offer countdown, passenger selector, filters |
| `integration/pages.test.ts` | Whole pages with a real router: home validation, autocomplete keyboard selection, results (sort, filter, load more, empty, errors, retry), details (price change, expired), passenger form, checkout (accept conditions, book, re-accept new price, keep key after network error, new key after failure), confirmation, lookup (incl. `#code=` links), 404, app banners |
| `integration/auth.test.ts` | Auth state, route guard, login page (providers, errors, safe return paths), My bookings, header, email pre-fill, expired session at checkout |
| `integration/search-form-and-router.test.ts` | Search form submit/one-way/swap/validation, router pages, titles, lazy loading, scroll behaviour |

Test data: `backend/tests/fixtures/duffelOffer.ts` and `frontend/tests/fixtures.ts` contain mock data in Duffel's and
the app's shapes. The running app never uses them.

## Other checks

| Command | Checks |
|---|---|
| `npm run lint` | ESLint (TypeScript rules; Vue rules for the frontend), including test files |
| `npm run typecheck` | `tsc` for the backend, `vue-tsc` for the frontend, including test files |
| `npm run build` | Production builds of both apps |
| `npm run format` | Prettier formatting |

## Before merging

GitHub Actions runs these checks on every pull request (see [Continuous integration](ci.md)). Running them locally
first is faster than waiting for CI:

```bash
npm run lint && npm run typecheck && npm run test:all && npm run build
```

If you changed Docker files, also build the images:

```bash
docker build . && docker compose build
```

## Manual end-to-end check

With a Duffel test token, follow [Getting started → Try it](getting-started.md#3-try-it): search LHR → JFK, book a
Duffel Airways offer, then retrieve it with the booking code.
