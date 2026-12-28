import nodemailer from 'nodemailer';
import { env, isProd } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { OTP_PURPOSES } from '../models/Otp.js';

let transport;

/** Tests inject a fake transport so no real email is ever sent. */
export function setTransportForTests(fake) {
  transport = fake;
}

function getTransport() {
  if (transport) return transport;
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465, // 465 = implicit TLS; 587 = STARTTLS (handled by nodemailer)
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
  }
  return transport;
}

export async function sendMail({ to, subject, text }) {
  const t = getTransport();
  if (!t) {
    if (isProd) throw new Error('SMTP is not configured');
    // Local development without SMTP: print the email so you can still sign up.
    logger.warn({ to, subject, text }, 'SMTP not configured, email printed instead (development only)');
    return;
  }
  await t.sendMail({ from: env.MAIL_FROM, to, subject, text });
}

const COPY = {
  [OTP_PURPOSES.VERIFY_EMAIL]: { subject: 'Your PrepBoard verification code', what: 'verify your email' },
  [OTP_PURPOSES.RESET_PASSWORD]: { subject: 'Your PrepBoard password reset code', what: 'reset your password' },
};

export function sendOtpEmail(to, code, purpose) {
  const { subject, what } = COPY[purpose];
  const text =
    `Your PrepBoard code to ${what} is ${code}\n\n` +
    `It expires in ${env.OTP_TTL_MIN} minutes and can be used once.\n` +
    `If you did not request this, you can ignore this email.`;
  return sendMail({ to, subject, text });
}
