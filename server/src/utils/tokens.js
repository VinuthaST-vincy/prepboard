import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const ISSUER = 'prepboard';
const AUDIENCE = 'prepboard-web';

/** Short-lived access token. Contains only the user id; role is always read fresh from the database. */
export function signAccessToken(user) {
  return jwt.sign({ sub: String(user.id ?? user._id) }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: `${env.ACCESS_TOKEN_TTL_MIN}m`,
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

/** Throws if the token is expired, tampered with, or signed with another algorithm/secret. */
export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET, {
    algorithms: ['HS256'], // pinned: rejects "alg: none" and algorithm-confusion tricks
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

/** Opaque, random refresh token (the browser gets this; the database stores only its hash). */
export const generateRefreshToken = () => crypto.randomBytes(48).toString('base64url');

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
