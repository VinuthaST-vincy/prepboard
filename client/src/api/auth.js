import { get, post } from './http.js';

// Thin, named wrappers over the auth endpoints (see the README, "Auth").
export const register = ({ name, email, password, batch }) => post('/api/auth/register', { name, email, password, ...(batch ? { batch } : {}) });
export const resendVerification = (email) => post('/api/auth/resend-verification', { email });
export const verifyEmail = (email, code) => post('/api/auth/verify-email', { email, code });
export const login = (email, password) => post('/api/auth/login', { email, password });
export const logout = () => post('/api/auth/logout');
export const me = () => get('/api/auth/me');
export const forgotPassword = (email) => post('/api/auth/forgot-password', { email });
export const resetPassword = ({ email, code, newPassword }) => post('/api/auth/reset-password', { email, code, newPassword });
