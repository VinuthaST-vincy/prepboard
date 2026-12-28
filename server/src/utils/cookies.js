import { env, isProd } from '../config/env.js';

export const ACCESS_COOKIE = 'pb_access';
export const REFRESH_COOKIE = 'pb_refresh';

const ACCESS_PATH = '/';
const REFRESH_PATH = '/api/auth'; // the refresh token is only ever sent to auth routes

/**
 * The browser only ever talks to the frontend's own address: in production Vercel forwards /api to the
 * server, so these are first-party cookies and SameSite=Lax is enough (and safer than None: they are
 * never attached to requests started by other sites). CSRF is also covered by the X-Requested-With guard.
 */
export function cookieAttributes(production) {
  return {
    httpOnly: true, // JavaScript in the page can never read these cookies (limits XSS damage)
    secure: production,
    sameSite: 'lax',
  };
}
const baseOptions = () => cookieAttributes(isProd);

export function setAuthCookies(res, { accessToken, refreshToken }) {
  res.cookie(ACCESS_COOKIE, accessToken, {
    ...baseOptions(),
    path: ACCESS_PATH,
    maxAge: env.ACCESS_TOKEN_TTL_MIN * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...baseOptions(),
    path: REFRESH_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res) {
  res.clearCookie(ACCESS_COOKIE, { ...baseOptions(), path: ACCESS_PATH });
  res.clearCookie(REFRESH_COOKIE, { ...baseOptions(), path: REFRESH_PATH });
}
