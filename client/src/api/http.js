// The one place the browser talks to the API.
//  - always relative /api paths (same site as the page, see vite.config.js)
//  - always sends the X-Requested-With header the server requires on every request (CSRF guard)
//  - turns every failure into an ApiError with a message that is safe to show
//  - when the short-lived login expires (401), refreshes it ONCE and retries ONCE; if that fails the
//    person is signed out. Concurrent requests share a single refresh, so the rotating refresh
//    token is never used twice (which the server would treat as theft).

export class ApiError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const CSRF_HEADER = { 'X-Requested-With': 'prepboard' };

// Auth routes never trigger a refresh (a wrong password is a 401 that must not be retried), except
// these two, which need a live session like any other protected route.
const REFRESHABLE_AUTH_PATHS = new Set(['/api/auth/me', '/api/auth/logout-all']);
const canRefresh = (path) => !path.startsWith('/api/auth/') || REFRESHABLE_AUTH_PATHS.has(path);

const listeners = new Set();
/** Called when a session could not be refreshed. Returns an unsubscribe function. */
export function onSessionExpired(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function send(method, path, body) {
  const headers = { ...CSRF_HEADER, Accept: 'application/json' };
  const init = { method, headers, credentials: 'same-origin' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return fetch(path, init);
}

let refreshing = null;
function refreshOnce() {
  refreshing ??= (async () => {
    try {
      return (await send('POST', '/api/auth/refresh')).ok;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function readJson(res) {
  if (res.status === 204) return null;
  try {
    return await res.json();
  } catch {
    return undefined; // not JSON (for example a gateway error page)
  }
}

function toApiError(res, data) {
  const e = data?.error;
  if (e && typeof e.message === 'string') return new ApiError(res.status, e.code ?? 'ERROR', e.message, Array.isArray(e.details) ? e.details : []);
  return new ApiError(res.status, 'BAD_RESPONSE', `The server returned an unexpected response (${res.status}). Please try again in a moment.`);
}

export async function request(method, path, body, { retried = false } = {}) {
  let res;
  try {
    res = await send(method, path, body);
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }

  if (res.status === 401 && !retried && canRefresh(path)) {
    if (await refreshOnce()) return request(method, path, body, { retried: true });
    for (const listener of [...listeners]) listener();
  }

  const data = await readJson(res);
  if (!res.ok) throw toApiError(res, data);
  return data ?? null;
}

export const get = (path) => request('GET', path);
export const post = (path, body) => request('POST', path, body ?? {});
