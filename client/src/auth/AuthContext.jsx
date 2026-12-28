import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as authApi from '../api/auth.js';
import { ApiError, onSessionExpired } from '../api/http.js';

// status: 'loading' (asking the server who we are) | 'authed' | 'anon' | 'unavailable' (server unreachable)
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', user: null, expired: false });

  const check = useCallback(async () => {
    setState((s) => ({ ...s, status: 'loading' }));
    try {
      const { user } = await authApi.me();
      setState({ status: 'authed', user, expired: false });
    } catch (err) {
      // 401 just means "not logged in". Anything else (offline, server error) is NOT the same thing,
      // and must not look like being logged out.
      const loggedOut = err instanceof ApiError && err.status === 401;
      setState({ status: loggedOut ? 'anon' : 'unavailable', user: null, expired: false });
    }
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  // A request somewhere failed to renew the session: sign out here too, and say why on the login page.
  useEffect(
    () =>
      onSessionExpired(() =>
        setState((s) => (s.status === 'authed' ? { status: 'anon', user: null, expired: true } : s)),
      ),
    [],
  );

  const login = useCallback(async (email, password) => {
    const { user } = await authApi.login(email, password);
    setState({ status: 'authed', user, expired: false });
    return user;
  }, []);

  const verifyEmail = useCallback(async (email, code) => {
    const { user } = await authApi.verifyEmail(email, code);
    setState({ status: 'authed', user, expired: false });
    return user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      /* the server may be unreachable; the local state is cleared either way */
    }
    setState({ status: 'anon', user: null, expired: false });
  }, []);

  const value = useMemo(() => ({ ...state, login, verifyEmail, logout, retry: check }), [state, login, verifyEmail, logout, check]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
