import * as authService from '../services/auth.service.js';
import { requestContext } from '../utils/requestContext.js';
import { setAuthCookies, clearAuthCookies, REFRESH_COOKIE } from '../utils/cookies.js';

const GENERIC_CODE_MESSAGE = 'If that email can receive a code, one has been sent. It expires in a few minutes.';

const ctxOf = requestContext;

function sendSession(res, { user, accessToken, refreshToken }, status = 200) {
  setAuthCookies(res, { accessToken, refreshToken });
  res.status(status).json({ user: user.toPublic() });
}

export async function register(req, res) {
  await authService.register(req.body, ctxOf(req));
  res.status(202).json({ message: GENERIC_CODE_MESSAGE });
}

export async function resendVerification(req, res) {
  await authService.resendVerification(req.body, ctxOf(req));
  res.status(202).json({ message: GENERIC_CODE_MESSAGE });
}

export async function verifyEmail(req, res) {
  sendSession(res, await authService.verifyEmail(req.body, ctxOf(req)));
}

export async function login(req, res) {
  sendSession(res, await authService.login(req.body, ctxOf(req)));
}

export async function refresh(req, res) {
  try {
    sendSession(res, await authService.refreshSession(req.cookies?.[REFRESH_COOKIE], ctxOf(req)));
  } catch (err) {
    clearAuthCookies(res); // a dead session should not keep retrying with dead cookies
    throw err;
  }
}

export async function logout(req, res) {
  await authService.logout(req.cookies?.[REFRESH_COOKIE]);
  clearAuthCookies(res);
  res.status(204).end();
}

export async function logoutAll(req, res) {
  await authService.logoutAll(req.user._id, ctxOf(req));
  clearAuthCookies(res);
  res.status(204).end();
}

export function me(req, res) {
  res.json({ user: req.user.toPublic() });
}

export async function forgotPassword(req, res) {
  await authService.forgotPassword(req.body, ctxOf(req));
  res.status(202).json({ message: GENERIC_CODE_MESSAGE });
}

export async function resetPassword(req, res) {
  await authService.resetPassword(req.body, ctxOf(req));
  res.json({ message: 'Password updated. Please log in with your new password.' });
}
