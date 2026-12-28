import { describe, test, expect, vi, afterEach } from 'vitest';
import { request, get, post, ApiError, onSessionExpired } from './http.js';
import { mockApi, reply, apiError } from '../test/helpers.jsx';

afterEach(() => vi.unstubAllGlobals());

describe('every request', () => {
  test('carries the CSRF header and same-origin credentials; GET has no body or content type', async () => {
    const api = mockApi({ 'GET /api/x': reply(200, { ok: true }) });
    await get('/api/x');
    const c = api.last('GET /api/x');
    expect(c.headers['X-Requested-With']).toBe('prepboard');
    expect(c.credentials).toBe('same-origin');
    expect(c.headers['Content-Type']).toBeUndefined();
    expect(c.body).toBeUndefined();
  });
  test('a POST sends JSON and the same header', async () => {
    const api = mockApi({ 'POST /api/x': reply(201, { id: 1 }) });
    expect(await post('/api/x', { a: 1 })).toEqual({ id: 1 });
    const c = api.last('POST /api/x');
    expect(c.headers['Content-Type']).toBe('application/json');
    expect(c.headers['X-Requested-With']).toBe('prepboard');
    expect(c.body).toEqual({ a: 1 });
  });
  test('a 204 answers null', async () => {
    mockApi({ 'POST /api/x': reply(204) });
    expect(await post('/api/x')).toBeNull();
  });
});

describe('failures become ApiError with a safe message', () => {
  test('the server error shape is kept: status, code, message, details', async () => {
    mockApi({ 'POST /api/x': apiError(400, 'VALIDATION_ERROR', 'Invalid input', [{ path: 'email', message: 'Bad email' }]) });
    const err = await post('/api/x', {}).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.code, err.message]).toEqual([400, 'VALIDATION_ERROR', 'Invalid input']);
    expect(err.details).toEqual([{ path: 'email', message: 'Bad email' }]);
  });
  test('a non-JSON answer (a gateway page) gets a generic message, never the raw body', async () => {
    mockApi({ 'GET /api/x': reply(200) });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })));
    const err = await get('/api/x').catch((e) => e);
    expect(err.status).toBe(502);
    expect(err.code).toBe('BAD_RESPONSE');
    expect(err.message).not.toContain('<html>');
    expect(err.message).toMatch(/unexpected response \(502\)/);
  });
  test('a network failure is status 0 NETWORK_ERROR', async () => {
    mockApi({ 'GET /api/x': new Error('Failed to fetch') });
    const err = await get('/api/x').catch((e) => e);
    expect([err.status, err.code]).toEqual([0, 'NETWORK_ERROR']);
  });
});

describe('session renewal', () => {
  const expired = apiError(401, 'UNAUTHORIZED', 'Session expired');

  test('a 401 refreshes once, then retries the request once', async () => {
    const api = mockApi({
      'GET /api/posts': [expired, reply(200, { items: [] })],
      'POST /api/auth/refresh': reply(200, { user: {} }),
    });
    expect(await get('/api/posts')).toEqual({ items: [] });
    expect(api.calls.map((c) => c.key)).toEqual(['GET /api/posts', 'POST /api/auth/refresh', 'GET /api/posts']);
  });
  test('if the refresh fails, listeners hear about it and the original 401 is thrown', async () => {
    const api = mockApi({ 'GET /api/posts': expired, 'POST /api/auth/refresh': apiError(401, 'SESSION_EXPIRED', 'Session expired') });
    const heard = vi.fn();
    const off = onSessionExpired(heard);
    const err = await get('/api/posts').catch((e) => e);
    off();
    expect(err.status).toBe(401);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(api.count('GET /api/posts')).toBe(1);
  });
  test('it never loops: a second 401 after a good refresh is returned as an error', async () => {
    const api = mockApi({ 'GET /api/posts': expired, 'POST /api/auth/refresh': reply(200, {}) });
    const err = await get('/api/posts').catch((e) => e);
    expect(err.status).toBe(401);
    expect(api.count('POST /api/auth/refresh')).toBe(1);
    expect(api.count('GET /api/posts')).toBe(2);
  });
  test('a wrong password (401 on login) is NOT refreshed or retried', async () => {
    const api = mockApi({ 'POST /api/auth/login': apiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password') });
    const heard = vi.fn();
    const off = onSessionExpired(heard);
    const err = await post('/api/auth/login', { email: 'a', password: 'b' }).catch((e) => e);
    off();
    expect(err.code).toBe('INVALID_CREDENTIALS');
    expect(api.calls).toHaveLength(1);
    expect(heard).not.toHaveBeenCalled();
  });
  test('but /api/auth/me does refresh (it is how a returning visitor is recognised)', async () => {
    const api = mockApi({ 'GET /api/auth/me': [expired, reply(200, { user: { id: 1 } })], 'POST /api/auth/refresh': reply(200, {}) });
    expect(await get('/api/auth/me')).toEqual({ user: { id: 1 } });
    expect(api.count('POST /api/auth/refresh')).toBe(1);
  });
  test('requests that fail together share ONE refresh (the rotating token is never used twice)', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const api = mockApi({
      'GET /api/a': [expired, reply(200, { a: 1 })],
      'GET /api/b': [expired, reply(200, { b: 1 })],
      'POST /api/auth/refresh': async () => (await gate, reply(200, {})),
    });
    const both = Promise.all([get('/api/a'), get('/api/b')]);
    await vi.waitFor(() => expect(api.count('POST /api/auth/refresh')).toBe(1));
    release();
    expect(await both).toEqual([{ a: 1 }, { b: 1 }]);
    expect(api.count('POST /api/auth/refresh')).toBe(1);
  });
  test('after one refresh finishes, a later expiry can refresh again', async () => {
    const api = mockApi({
      'GET /api/a': [expired, reply(200, {}), expired, reply(200, {})],
      'POST /api/auth/refresh': reply(200, {}),
    });
    await get('/api/a');
    await get('/api/a');
    expect(api.count('POST /api/auth/refresh')).toBe(2);
  });
  test('an unsubscribed listener is not called', async () => {
    mockApi({ 'GET /api/posts': expired, 'POST /api/auth/refresh': apiError(401, 'SESSION_EXPIRED', 'x') });
    const heard = vi.fn();
    onSessionExpired(heard)();
    await get('/api/posts').catch(() => {});
    expect(heard).not.toHaveBeenCalled();
  });
});

test('request() is exported for later steps', () => expect(typeof request).toBe('function'));
