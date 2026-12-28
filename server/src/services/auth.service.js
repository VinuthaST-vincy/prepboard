import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { User } from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { OTP_PURPOSES } from '../models/Otp.js';
import { hashPassword, comparePassword, burnPasswordCheck } from '../utils/password.js';
import { roleForEmail } from '../utils/roles.js';
import { signAccessToken, generateRefreshToken, hashToken } from '../utils/tokens.js';
import { issueOtp, consumeOtp, OtpThrottledError } from './otp.service.js';
import { sendOtpEmail } from './mail.service.js';
import { audit } from './audit.service.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MS = 15 * 60 * 1000;
// Two browser tabs can refresh with the same token at the same instant. A reuse inside this
// window is treated as a harmless race; a reuse after it is treated as a stolen token.
const REUSE_GRACE_MS = 10 * 1000;

const invalidCredentials = () => new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
const invalidCode = () => new AppError(400, 'Invalid or expired code', 'INVALID_CODE');
const sessionExpired = () => new AppError(401, 'Session expired, please log in again', 'SESSION_EXPIRED');

/**
 * Issue a code and email it. Failures that would reveal account state (cooldown, limits, SMTP
 * errors) are swallowed on purpose: every caller answers with the same generic message.
 * The email is sent without awaiting it so response time doesn't reveal whether one was sent.
 */
async function sendCode(email, purpose, log) {
  try {
    const code = await issueOtp(email, purpose);
    sendOtpEmail(email, code, purpose).catch((err) => log?.error({ err }, 'Failed to send OTP email'));
  } catch (err) {
    if (err instanceof OtpThrottledError) return;
    throw err;
  }
}

/** Create a session: a short-lived access token plus a stored, rotatable refresh token. */
async function startSession(user, ctx) {
  const refreshToken = generateRefreshToken();
  await RefreshToken.create({
    user: user._id,
    tokenHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  });
  return { user, accessToken: signAccessToken(user), refreshToken };
}

const revokeAllSessions = (userId) =>
  RefreshToken.updateMany({ user: userId, revokedAt: null }, { $set: { revokedAt: new Date() } });

// ---------------------------------------------------------------- signup

export async function register({ name, email, password, batch }, ctx) {
  const existing = await User.findOne({ email });

  if (existing?.isVerified) {
    // Don't reveal that the account exists: same work, same response, no email.
    await burnPasswordCheck(password);
    await audit(ctx, 'register_existing_email', { email });
    return;
  }

  const passwordHash = await hashPassword(password);
  if (existing) {
    // Unverified signup being retried: take the latest details.
    existing.name = name;
    existing.passwordHash = passwordHash;
    existing.batch = batch;
    await existing.save();
  } else {
    try {
      await User.create({ name, email, passwordHash, batch, role: 'student' });
    } catch (err) {
      if (err?.code !== 11000) throw err; // two simultaneous signups for one email: the other one wins
    }
  }

  await audit(ctx, 'register', { email });
  await sendCode(email, OTP_PURPOSES.VERIFY_EMAIL, ctx.log);
}

export async function resendVerification({ email }, ctx) {
  const user = await User.findOne({ email });
  if (user && !user.isVerified) await sendCode(email, OTP_PURPOSES.VERIFY_EMAIL, ctx.log);
}

export async function verifyEmail({ email, code }, ctx) {
  const ok = await consumeOtp(email, OTP_PURPOSES.VERIFY_EMAIL, code);
  const user = await User.findOne({ email });
  if (!ok || !user) {
    await audit(ctx, 'verify_email_failed', { email });
    throw invalidCode();
  }

  user.isVerified = true;
  if (!user.roleLocked) user.role = roleForEmail(email, user.role); // a role an admin set by hand is left alone
  await user.save();
  await audit(ctx, 'verify_email', { actor: user._id, email, meta: { role: user.role } });
  return startSession(user, ctx);
}

// ---------------------------------------------------------------- login

export async function login({ email, password }, ctx) {
  const user = await User.findOne({ email }).select('+passwordHash');

  if (!user) {
    await burnPasswordCheck(password);
    await audit(ctx, 'login_failed', { email, meta: { reason: 'unknown_email' } });
    throw invalidCredentials();
  }

  if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
    await audit(ctx, 'login_blocked', { actor: user._id, email, meta: { reason: 'locked' } });
    throw new AppError(429, 'Too many failed attempts. Try again in 15 minutes.', 'ACCOUNT_LOCKED');
  }

  const passwordOk = await comparePassword(password, user.passwordHash);
  if (!passwordOk) {
    const updated = await User.findByIdAndUpdate(user._id, { $inc: { failedLoginAttempts: 1 } }, { returnDocument: 'after' });
    const locked = updated.failedLoginAttempts >= MAX_FAILED_LOGINS;
    if (locked) {
      await User.updateOne(
        { _id: user._id },
        { $set: { lockUntil: new Date(Date.now() + LOCK_MS), failedLoginAttempts: 0 } },
      );
    }
    await audit(ctx, 'login_failed', { actor: user._id, email, meta: { reason: 'bad_password', locked } });
    throw invalidCredentials();
  }

  if (!user.isVerified) {
    throw new AppError(403, 'Please verify your email first', 'EMAIL_NOT_VERIFIED');
  }

  // Checked only AFTER the password is right, so this answer cannot be used to find out who has an account.
  if (user.isSuspended) {
    await audit(ctx, 'login_blocked', { actor: user._id, email, meta: { reason: 'suspended' } });
    throw new AppError(403, 'This account is suspended', 'ACCOUNT_SUSPENDED');
  }

  user.failedLoginAttempts = 0;
  user.lockUntil = undefined;
  user.lastLoginAt = new Date();
  if (!user.roleLocked) user.role = roleForEmail(email, user.role); // a role an admin set by hand is left alone
  await user.save();
  await audit(ctx, 'login', { actor: user._id, email });
  return startSession(user, ctx);
}

// ---------------------------------------------------------------- sessions

/**
 * Exchange a refresh token for a new session. The old token is revoked in the same step
 * (rotation), so each refresh token works exactly once.
 */
export async function refreshSession(rawToken, ctx) {
  if (!rawToken) throw sessionExpired();

  const record = await RefreshToken.findOne({ tokenHash: hashToken(rawToken) });
  if (!record || record.expiresAt.getTime() <= Date.now()) throw sessionExpired();

  if (record.revokedAt) {
    if (Date.now() - record.revokedAt.getTime() > REUSE_GRACE_MS) {
      // An already-used token came back later: assume it was stolen and end every session.
      await revokeAllSessions(record.user);
      await audit(ctx, 'refresh_reuse_detected', { actor: record.user });
    }
    throw sessionExpired();
  }

  const claimed = await RefreshToken.findOneAndUpdate(
    { _id: record._id, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  if (!claimed) throw sessionExpired(); // another request used it a moment ago

  const user = await User.findById(record.user);
  if (!user || !user.isVerified || user.isSuspended) throw sessionExpired();
  return startSession(user, ctx);
}

export async function logout(rawToken) {
  if (!rawToken) return;
  await RefreshToken.updateOne({ tokenHash: hashToken(rawToken), revokedAt: null }, { $set: { revokedAt: new Date() } });
}

export async function logoutAll(userId, ctx) {
  await revokeAllSessions(userId);
  await audit(ctx, 'logout_all', { actor: userId });
}

// ---------------------------------------------------------------- password reset

export async function forgotPassword({ email }, ctx) {
  const user = await User.findOne({ email, isVerified: true });
  if (user) {
    await audit(ctx, 'password_reset_requested', { actor: user._id, email });
    await sendCode(email, OTP_PURPOSES.RESET_PASSWORD, ctx.log);
  }
}

export async function resetPassword({ email, code, newPassword }, ctx) {
  const ok = await consumeOtp(email, OTP_PURPOSES.RESET_PASSWORD, code);
  const user = await User.findOne({ email, isVerified: true });
  if (!ok || !user) {
    await audit(ctx, 'password_reset_failed', { email });
    throw invalidCode();
  }

  user.passwordHash = await hashPassword(newPassword);
  user.failedLoginAttempts = 0;
  user.lockUntil = undefined;
  await user.save();
  await revokeAllSessions(user._id); // anyone logged in with the old password is signed out
  await audit(ctx, 'password_reset', { actor: user._id, email });
}
