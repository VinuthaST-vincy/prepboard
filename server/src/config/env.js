import 'dotenv/config';
import { z } from 'zod';

// "a@x.edu, B@x.edu" -> ['a@x.edu', 'b@x.edu']
const emailList = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );

// Empty strings in .env ("SMTP_HOST=") count as "not set".
const optionalText = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),
    MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
    CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
    ALLOWED_EMAIL_DOMAIN: z
      .string()
      .min(3)
      .default('rvce.edu.in')
      .transform((d) => d.toLowerCase().replace(/^@/, '')),
    // How many proxies sit in front of the server in production. Render alone is 1. With the Vercel
    // rewrite in front of Render it is usually 2; check with the temporary /api/ip-check (see README).
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
    // Temporary switch for the deployment check above. Leave it off normally.
    EXPOSE_IP_CHECK: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    // --- auth ---
    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    OTP_SECRET: z.string().min(32, 'must be at least 32 characters'),
    ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).max(60).default(15),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(60).default(7),
    OTP_TTL_MIN: z.coerce.number().int().min(1).max(30).default(10),
    BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),

    // Emails that get elevated roles automatically once they verify (elevate only, never demote).
    ADMIN_EMAILS: emailList,
    MODERATOR_EMAILS: emailList,

    // --- email (SMTP) ---
    SMTP_HOST: optionalText,
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
    SMTP_USER: optionalText,
    SMTP_PASS: optionalText,
    MAIL_FROM: optionalText,
  })
  .superRefine((cfg, ctx) => {
    if (cfg.NODE_ENV !== 'production') return;
    if (!cfg.SMTP_HOST || !cfg.SMTP_USER || !cfg.SMTP_PASS) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'SMTP_HOST, SMTP_USER and SMTP_PASS are required in production' });
    }
    if (cfg.BCRYPT_COST < 10) {
      ctx.addIssue({ code: 'custom', path: ['BCRYPT_COST'], message: 'must be at least 10 in production' });
    }
    if (cfg.JWT_ACCESS_SECRET === cfg.OTP_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['OTP_SECRET'], message: 'must differ from JWT_ACCESS_SECRET' });
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // Fail fast: never boot with a bad config.
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

const data = parsed.data;

export const env = Object.freeze({
  ...data,
  MAIL_FROM: data.MAIL_FROM ?? (data.SMTP_USER ? `PrepBoard <${data.SMTP_USER}>` : 'PrepBoard <no-reply@localhost>'),
});
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
