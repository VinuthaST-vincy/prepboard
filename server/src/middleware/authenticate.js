import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { ACCESS_COOKIE } from '../utils/cookies.js';
import { User } from '../models/User.js';

/**
 * Factory so tests can supply a fake user lookup; the app uses the default (MongoDB).
 * Loads the user on every request so deleted accounts and role changes take effect immediately.
 */
export function makeAuthenticate({ findUserById = (id) => User.findById(id) } = {}) {
  return async function authenticate(req, _res, next) {
    try {
      const token = req.cookies?.[ACCESS_COOKIE];
      if (!token) throw AppError.unauthorized();

      let payload;
      try {
        payload = verifyAccessToken(token);
      } catch {
        throw AppError.unauthorized('Session expired');
      }

      const user = await findUserById(payload.sub);
      if (!user || !user.isVerified) throw AppError.unauthorized();
      if (user.isSuspended) throw new AppError(403, 'This account is suspended', 'ACCOUNT_SUSPENDED');

      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const authenticate = makeAuthenticate();

/** Use after authenticate: requireRole('moderator', 'admin') */
export const requireRole =
  (...roles) =>
  (req, _res, next) =>
    req.user && roles.includes(req.user.role) ? next() : next(AppError.forbidden());
