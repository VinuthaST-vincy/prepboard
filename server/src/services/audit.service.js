import { AuditLog } from '../models/AuditLog.js';
import { logger } from '../utils/logger.js';

/**
 * Record a security-relevant event. Never throws: a failing audit write must not break a login.
 * ctx = { ip, userAgent } from the request.
 */
export async function audit(ctx, action, { actor = null, email, meta } = {}) {
  try {
    await AuditLog.create({ actor, email, action, ip: ctx?.ip, userAgent: ctx?.userAgent, meta });
  } catch (err) {
    logger.error({ err, action }, 'Audit log write failed');
  }
}
