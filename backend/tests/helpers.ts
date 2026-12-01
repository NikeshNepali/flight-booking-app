import { randomUUID } from 'node:crypto';
import type { BookingRow, PassengerRow } from '../src/db/schema/index.js';
import { mapOffer, mapOrder } from '../src/integrations/duffel/duffel.mappers.js';
import type {
  BookingsRepository,
  BookingWithPassengers,
} from '../src/modules/bookings/bookings.repository.js';
import type { AuthRepository, StoredSession } from '../src/modules/auth/auth.repository.js';
import { createAuthModule } from '../src/modules/auth/auth.module.js';
import type { AuthUser, OAuthProfile } from '../src/modules/auth/auth.types.js';
import type { OAuthProviderConfig } from '../src/modules/auth/oauth.providers.js';
import type { FlightProvider } from '../src/types/provider.js';
import { makeDuffelOffer, makeDuffelOrder } from './fixtures/duffelOffer.js';

/** In-memory stand-in for the PostgreSQL repository. */
export function createMemoryRepository(): BookingsRepository & {
  bookings: BookingRow[];
  passengers: PassengerRow[];
  events: { providerEventId: string; eventType: string; bookingId: string | null }[];
} {
  const bookings: BookingRow[] = [];
  const passengers: PassengerRow[] = [];
  const events: { providerEventId: string; eventType: string; bookingId: string | null }[] = [];
  const withPassengers = (b?: BookingRow): BookingWithPassengers | null =>
    b ? { booking: { ...b }, passengers: passengers.filter((p) => p.bookingId === b.id) } : null;

  return {
    bookings,
    passengers,
    events,
    async findById(id) {
      return withPassengers(bookings.find((b) => b.id === id));
    },
    async findByUserId(userId) {
      return bookings
        .filter((b) => b.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((b) => withPassengers(b)!);
    },
    async findByIdempotencyKey(key) {
      return withPassengers(bookings.find((b) => b.idempotencyKey === key));
    },
    async findByLookupTokenHash(hash) {
      return withPassengers(bookings.find((b) => b.lookupTokenHash === hash));
    },
    async findByProviderOrderId(id) {
      return withPassengers(bookings.find((b) => b.providerOrderId === id));
    },
    async createPending(booking, rows) {
      if (bookings.some((b) => b.idempotencyKey === booking.idempotencyKey)) return null;
      const now = new Date();
      const row: BookingRow = {
        id: randomUUID(),
        provider: 'duffel',
        providerOrderId: null,
        userId: null,
        bookingReference: null,
        status: 'pending',
        paymentStatus: 'pending',
        ticketingStatus: 'not_issued',
        itinerarySnapshot: null,
        failureCode: null,
        failureMessage: null,
        createdAt: now,
        updatedAt: now,
        ...booking,
      } as BookingRow;
      bookings.push(row);
      for (const p of rows) {
        passengers.push({
          id: randomUUID(),
          bookingId: row.id,
          createdAt: now,
          title: null,
          ...p,
        } as PassengerRow);
      }
      return withPassengers(row);
    },
    async update(id, changes) {
      const row = bookings.find((b) => b.id === id);
      if (!row) return null;
      Object.assign(row, changes, { updatedAt: new Date() });
      return withPassengers(row);
    },
    async hasEvent(id) {
      return events.some((e) => e.providerEventId === id);
    },
    async recordEvent(providerEventId, eventType, bookingId) {
      if (events.some((e) => e.providerEventId === providerEventId)) return false;
      events.push({ providerEventId, eventType, bookingId });
      return true;
    },
  };
}

/** A fake provider returning mapped mock Duffel data; override methods per test. */
export function createFakeProvider(overrides: Partial<FlightProvider> = {}) {
  const calls = { createOrder: 0, getOffer: 0, getOrder: 0 };
  const provider: FlightProvider = {
    name: 'duffel',
    async searchPlaces() {
      return [];
    },
    async searchOffers() {
      return { offerRequestId: 'orq_1', offers: [mapOffer(makeDuffelOffer())], nextCursor: null };
    },
    async listOffers() {
      return { offerRequestId: 'orq_1', offers: [], nextCursor: null };
    },
    async getOffer() {
      calls.getOffer += 1;
      return mapOffer(makeDuffelOffer());
    },
    async createOrder() {
      calls.createOrder += 1;
      return mapOrder(makeDuffelOrder());
    },
    async getOrder() {
      calls.getOrder += 1;
      return mapOrder(makeDuffelOrder());
    },
    ...overrides,
  };
  return { provider, calls };
}

export function bookingInput(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    offerId: 'off_0000TestOffer1',
    expectedTotal: { amount: '450.20', currency: 'GBP' },
    acceptedConditions: true as const,
    contact: { email: 'Traveller@Example.com', phone: '+442080160509' },
    passengers: [
      {
        id: 'pas_adult1',
        title: 'ms' as const,
        gender: 'f' as const,
        givenName: 'Amelia',
        familyName: 'Earhart',
        bornOn: '1987-07-24',
      },
      // 8 years old on 2027-03-15 (the fixture's departure date)
      {
        id: 'pas_child1',
        title: 'miss' as const,
        gender: 'f' as const,
        givenName: 'Ada',
        familyName: 'Earhart',
        bornOn: '2018-06-01',
      },
    ],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------------------------

export const TEST_SESSION_SECRET = 'test-session-secret-that-is-long-enough-123';
export const TEST_APP_URL = 'https://app.example.com';

/** In-memory AuthRepository. */
export function createMemoryAuthRepository(): AuthRepository & {
  users: AuthUser[];
  identities: { provider: string; providerUserId: string; userId: string }[];
  sessions: StoredSession[];
} {
  const users: AuthUser[] = [];
  const identities: { provider: string; providerUserId: string; userId: string }[] = [];
  const sessions: StoredSession[] = [];
  return {
    users,
    identities,
    sessions,
    async upsertUserFromProfile(profile) {
      const identity = identities.find(
        (i) => i.provider === profile.provider && i.providerUserId === profile.providerUserId,
      );
      const details = {
        email: profile.email,
        emailVerified: profile.emailVerified,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
      };
      if (identity) {
        const user = users.find((u) => u.id === identity.userId)!;
        Object.assign(user, details);
        return { ...user };
      }
      const user: AuthUser = { id: randomUUID(), ...details };
      users.push(user);
      identities.push({
        provider: profile.provider,
        providerUserId: profile.providerUserId,
        userId: user.id,
      });
      return { ...user };
    },
    async findUserById(id) {
      const user = users.find((u) => u.id === id);
      return user ? { ...user } : null;
    },
    async insertSession(session) {
      sessions.push({ ...session });
    },
    async findSession(idHash) {
      const found = sessions.find((s) => s.idHash === idHash);
      return found ? { ...found } : null;
    },
    async touchSession(idHash, lastSeenAt) {
      const found = sessions.find((s) => s.idHash === idHash);
      if (found) found.lastSeenAt = lastSeenAt;
    },
    async deleteSession(idHash) {
      const index = sessions.findIndex((s) => s.idHash === idHash);
      if (index >= 0) sessions.splice(index, 1);
    },
    async deleteExpiredSessions(now, idleCutoff) {
      const before = sessions.length;
      for (let i = sessions.length - 1; i >= 0; i -= 1) {
        if (sessions[i]!.expiresAt < now || sessions[i]!.lastSeenAt < idleCutoff)
          sessions.splice(i, 1);
      }
      return before - sessions.length;
    },
  };
}

/**
 * An auth module backed by the given repository (in-memory by default), plus loginAs(), which
 * creates a real signed session and returns a Cookie header value for supertest.
 */
export function createTestAuth(
  options: {
    repository?: AuthRepository;
    secret?: string;
    providers?: OAuthProviderConfig[];
    fetchImpl?: typeof fetch;
    allowedOrigins?: string[];
  } = {},
) {
  const repository = options.repository ?? createMemoryAuthRepository();
  const auth = createAuthModule({
    repository,
    secret: options.secret ?? TEST_SESSION_SECRET,
    appUrl: TEST_APP_URL,
    allowedOrigins: options.allowedOrigins ?? [TEST_APP_URL],
    cookieSecure: false,
    ttlHours: 24,
    idleHours: 12,
    providers: options.providers ?? [],
    fetchImpl: options.fetchImpl,
  });

  async function loginAs(
    profile: Partial<OAuthProfile> = {},
  ): Promise<{ cookie: string; user: AuthUser; value: string }> {
    const user = await repository.upsertUserFromProfile({
      provider: 'github',
      providerUserId: profile.providerUserId ?? randomUUID(),
      email: 'traveller@example.com',
      emailVerified: true,
      name: 'Test Traveller',
      avatarUrl: null,
      ...profile,
    });
    const value = await auth.sessions!.create(user.id, {
      provider: 'github',
      userAgent: 'vitest',
      ip: '127.0.0.1',
    });
    return { cookie: `${auth.sessionCookie.name}=${value}`, user, value };
  }

  return { auth, repository, loginAs };
}
