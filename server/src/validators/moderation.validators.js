import { z } from 'zod';
import { text } from './common.js';
import { REPORT_REASONS, REPORT_LIMITS as L } from '../models/Report.js';

// No .default() in body schemas (see post.validators.js). Query defaults are fine: queries are never partial.

const detail = text(L.detailMax, { label: 'Detail' });

// strictObject: reporter, status, resolvedBy and the like can never be sent by a client.
export const createReportSchema = z
  .strictObject({ reason: z.enum(REPORT_REASONS), detail: detail.optional() })
  .refine((r) => r.reason !== 'other' || (r.detail ?? '').length >= L.otherDetailMin, {
    message: `Please say what is wrong (at least ${L.otherDetailMin} characters)`,
    path: ['detail'],
  });

export const resolveReportSchema = z.strictObject({
  action: z.enum(['remove', 'dismiss']),
  note: text(L.noteMax, { label: 'Note' }).optional(),
});

const page = z.coerce.number().int().min(1).max(200).default(1);
const limit = z.coerce.number().int().min(1).max(50).default(20);

export const reportListQuerySchema = z.object({
  status: z.enum(['open', 'resolved', 'dismissed']).default('open'),
  targetType: z.enum(['post', 'comment']).optional(),
  page,
  limit,
});

export const removedListQuerySchema = z.object({ type: z.enum(['posts', 'comments']).default('posts'), page, limit });

export const userListQuerySchema = z.object({
  q: text(60).optional(),
  role: z.enum(['student', 'moderator', 'admin']).optional(),
  suspended: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  page,
  limit,
});

// 'admin' is deliberately not an option: admin rights come only from ADMIN_EMAILS in the server configuration.
export const changeRoleSchema = z.strictObject({ role: z.enum(['student', 'moderator']) });

export const suspendSchema = z.strictObject({ reason: text(200, { label: 'Reason' }).optional() });
