import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { isTest } from '../config/env.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { ACCESS_COOKIE } from '../utils/cookies.js';

const base = {
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later.' } },
};

/**
 * Who a request counts against. A request carrying a VALID access token is counted as that user,
 * everyone else as their IP. The signature is verified (a cheap HMAC, no database), so a forged,
 * expired or tampered token cannot pick someone else's bucket: it simply falls back to the IP.
 * This runs before `authenticate`, which is why it reads the cookie itself.
 */
export function rateKey(req) {
  const token = req.cookies?.[ACCESS_COOKIE];
  if (token) {
    try {
      return `api-user:${verifyAccessToken(token).sub}`;
    } catch {
      /* invalid or expired: counted by IP below */
    }
  }
  return `api-ip:${ipKeyGenerator(req.ip)}`;
}

/**
 * Builds the two general limiters (a factory so tests can use tiny limits and switch the test-mode skip off).
 *  - perUser: 300 requests / 15 min PER LOGGED-IN USER (per IP for anonymous requests). A campus
 *    sharing one public IP no longer shares one budget.
 *  - ipBackstop: 3000 requests / 15 min per IP, whoever they claim to be. High enough for a whole
 *    campus behind one address, low enough to stop one machine from flooding the server with many accounts.
 */
export function createApiLimiters({ skip = base.skip, perUser = 300, perIp = 3000, windowMs = 15 * 60 * 1000 } = {}) {
  return {
    ipBackstop: rateLimit({ ...base, skip, windowMs, limit: perIp, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip)}` }),
    perUser: rateLimit({ ...base, skip, windowMs, limit: perUser, keyGenerator: rateKey }),
  };
}

const defaults = createApiLimiters();
export const apiIpBackstop = defaults.ipBackstop;
/** General API limiter: counts per logged-in user, per IP when anonymous. */
export const apiLimiter = defaults.perUser;

/**
 * Auth routes: 60 requests / 15 min / IP.
 * Deliberately not tiny: a whole campus can share ONE public IP, and a strict per-IP cap would lock
 * students out during signup week. The real brute-force defences are per account (login lockout
 * after 5 failures, OTP attempt and resend limits), which don't depend on the IP.
 */
export const authLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 60 });

/**
 * Create / edit / delete of posts: 30 per hour PER LOGGED-IN USER (not per IP, because a campus can
 * share one IP). Must run after `authenticate`. Falls back to the IP only if no user is attached.
 */
export const writeLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 30,
  keyGenerator: (req) => (req.user ? `user:${req.user.id ?? req.user._id}` : ipKeyGenerator(req.ip)),
});

/** Writing, editing and deleting comments: 60 per hour PER LOGGED-IN USER. Must run after `authenticate`. */
export const commentLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => (req.user ? `comment-user:${req.user.id ?? req.user._id}` : ipKeyGenerator(req.ip)),
});

/** Folders, bookmarks and helpful votes: 120 per hour PER LOGGED-IN USER. Must run after `authenticate`. */
export const libraryLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 120,
  keyGenerator: (req) => (req.user ? `library-user:${req.user.id ?? req.user._id}` : ipKeyGenerator(req.ip)),
});

/** Staff actions (managing company hubs): 60 per hour PER LOGGED-IN USER. Must run after `authenticate`. */
export const staffLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => (req.user ? `staff-user:${req.user.id ?? req.user._id}` : ipKeyGenerator(req.ip)),
});

/** Reporting content: 20 reports per hour PER LOGGED-IN USER, so the moderators' queue cannot be flooded. */
export const reportLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => (req.user ? `report-user:${req.user.id ?? req.user._id}` : ipKeyGenerator(req.ip)),
});
