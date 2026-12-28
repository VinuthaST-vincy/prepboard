import { AppError } from '../utils/AppError.js';

export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'prepboard';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Every state-changing request must carry "X-Requested-With: prepboard".
 * A custom header can't be sent cross-site by a plain HTML form or a no-cors request, and the
 * strict CORS policy blocks it from every origin except our own frontend, so a malicious page
 * can't ride on a student's cookies. The frontend sets this header once, in its API client.
 */
export function csrfGuard(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (req.get(CSRF_HEADER) === CSRF_VALUE) return next();
  next(new AppError(403, `Missing required header: X-Requested-With: ${CSRF_VALUE}`, 'CSRF_BLOCKED'));
}
