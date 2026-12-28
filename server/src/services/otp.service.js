import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { Otp } from '../models/Otp.js';

const MAX_ATTEMPTS = 5; // wrong guesses allowed per code
const RESEND_COOLDOWN_MS = 60 * 1000;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_SENDS_PER_WINDOW = 5;

/** Thrown when a new code may not be sent yet. Callers swallow it so responses never leak anything. */
export class OtpThrottledError extends Error {
  constructor() {
    super('OTP throttled');
    this.name = 'OtpThrottledError';
  }
}

/** Uniformly random 6-digit code from the OS CSPRNG (not Math.random). */
export const generateCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

/** HMAC binds the code to the email and purpose, so a code can't be replayed elsewhere. */
export const hashCode = (email, purpose, code) =>
  crypto.createHmac('sha256', env.OTP_SECRET).update(`${email}|${purpose}|${code}`).digest('hex');

export function codesMatch(hexA, hexB) {
  const a = Buffer.from(hexA, 'hex');
  const b = Buffer.from(hexB, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Create (or replace) the code for this email+purpose and return the plain code to email.
 * Throws OtpThrottledError during the 60 s cooldown or after 5 sends in an hour.
 */
export async function issueOtp(email, purpose) {
  const now = Date.now();
  const existing = await Otp.findOne({ email, purpose });

  let sendCount = 1;
  let windowStart = new Date(now);

  if (existing) {
    if (now - existing.lastSentAt.getTime() < RESEND_COOLDOWN_MS) throw new OtpThrottledError();
    if (now - existing.windowStart.getTime() < WINDOW_MS) {
      if (existing.sendCount >= MAX_SENDS_PER_WINDOW) throw new OtpThrottledError();
      sendCount = existing.sendCount + 1;
      windowStart = existing.windowStart;
    }
  }

  const code = generateCode();
  try {
    await Otp.findOneAndUpdate(
      { email, purpose },
      {
        $set: {
          codeHash: hashCode(email, purpose, code),
          attempts: 0,
          expiresAt: new Date(now + env.OTP_TTL_MIN * 60 * 1000),
          lastSentAt: new Date(now),
          sendCount,
          windowStart,
          // Keep the document (and its counters) for 2 windows, even after the code itself expires.
          purgeAt: new Date(windowStart.getTime() + 2 * WINDOW_MS),
        },
      },
      { upsert: true },
    );
  } catch (err) {
    if (err?.code === 11000) throw new OtpThrottledError(); // two requests raced to create the same document
    throw err;
  }
  return code;
}

/**
 * Check a submitted code. Returns true exactly once per code; false for wrong, expired,
 * already used, or too many attempts. The attempt is counted atomically BEFORE comparing,
 * so parallel guesses cannot exceed MAX_ATTEMPTS.
 */
export async function consumeOtp(email, purpose, code) {
  const counted = await Otp.findOneAndUpdate(
    { email, purpose, attempts: { $lt: MAX_ATTEMPTS }, expiresAt: { $gt: new Date() } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  );
  if (!counted) return false;
  if (!codesMatch(counted.codeHash, hashCode(email, purpose, code))) return false;

  // Single use: only the request that actually deletes the document wins.
  const removed = await Otp.deleteOne({ _id: counted._id, codeHash: counted.codeHash });
  return removed.deletedCount === 1;
}
