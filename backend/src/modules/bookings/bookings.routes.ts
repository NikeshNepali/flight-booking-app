import { Router, type RequestHandler } from 'express';
import { bookingLimiter, lookupLimiter } from '../../middleware/rateLimit.js';
import { requireProvider } from '../../middleware/requireProvider.js';
import { asyncHandler } from '../../utils/http.js';
import { createBookingsController } from './bookings.controller.js';
import type { BookingsService } from './bookings.service.js';

export interface BookingGuards {
  /** Rejects requests without a valid login session. */
  requireAuth: RequestHandler;
  /** Rejects cookie-authenticated requests coming from other sites (CSRF). */
  requireSameOrigin: RequestHandler;
}

export function createBookingsRouter(service: BookingsService, guards: BookingGuards) {
  const controller = createBookingsController(service);
  const router = Router();
  router.post(
    '/bookings',
    bookingLimiter,
    guards.requireAuth,
    guards.requireSameOrigin,
    requireProvider,
    asyncHandler(controller.create),
  );
  router.get('/bookings/mine', guards.requireAuth, asyncHandler(controller.mine));
  // Guest retrieval stays public: the 256-bit lookup token itself is the credential.
  router.post('/bookings/lookup', lookupLimiter, asyncHandler(controller.lookup));
  return router;
}
