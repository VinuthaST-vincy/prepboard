import mongoose from 'mongoose';

export const OTP_PURPOSES = Object.freeze({
  VERIFY_EMAIL: 'verify_email',
  RESET_PASSWORD: 'reset_password',
});

/**
 * One document per (email, purpose). Re-issuing a code updates the same document so that
 * the send counters survive; that is what makes the "max 5 codes per hour" rule enforceable.
 * Only an HMAC of the code is stored, never the code itself.
 */
const otpSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  purpose: { type: String, enum: Object.values(OTP_PURPOSES), required: true },
  codeHash: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true }, // when the code stops working
  lastSentAt: { type: Date, required: true }, // for the resend cooldown
  sendCount: { type: Number, default: 1 }, // sends inside the current window
  windowStart: { type: Date, required: true },
  purgeAt: { type: Date, required: true }, // when MongoDB may delete the document (TTL)
});

otpSchema.index({ email: 1, purpose: 1 }, { unique: true });
otpSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const Otp = mongoose.model('Otp', otpSchema);
