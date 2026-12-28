import { z } from 'zod';
import { env } from '../config/env.js';
import { isAllowedEmail } from '../utils/emailDomain.js';

// Trim + lowercase first so "  Vincy@RVCE.edu.in " and "vincy@rvce.edu.in" are the same account.
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

// Registration is the one place where we say out loud that the domain must be the college's.
const collegeEmail = email.refine((e) => isAllowedEmail(e, env.ALLOWED_EMAIL_DOMAIN), {
  message: `Use your college email address (@${env.ALLOWED_EMAIL_DOMAIN})`,
});

// bcrypt only reads the first 72 BYTES, so the limit is enforced in bytes, not characters.
const newPassword = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(64, 'Use at most 64 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, { message: 'Password is too long' });

const name = z
  .string()
  .trim()
  .min(2, 'Enter your name')
  .max(80)
  .regex(/^[^<>\u0000-\u001f]+$/, 'Name contains invalid characters');

const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');

// strictObject: any field we did not define (e.g. "role": "admin") is rejected, not silently kept.
export const registerSchema = z.strictObject({
  name,
  email: collegeEmail,
  password: newPassword,
  batch: z.coerce.number().int().min(2020).max(2040).optional(),
});

export const emailOnlySchema = z.strictObject({ email });

export const verifyEmailSchema = z.strictObject({ email, code });

export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1, 'Enter your password').max(128),
});

export const resetPasswordSchema = z.strictObject({ email, code, newPassword });
