import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import App from '../App.jsx';
import { AuthProvider } from '../auth/AuthContext.jsx';

export const reply = (status, body) => ({ status, body });
export const user = (over = {}) => ({ id: 'u1', name: 'Asha Rao', email: 'asha@rvce.edu.in', department: 'MCA', batch: 2026, role: 'student', isVerified: true, ...over });
export const apiError = (status, code, message, details) => reply(status, { error: { code, message, ...(details ? { details } : {}) } });

/**
 * A fake API. `routes` maps "METHOD /path" to a response, a list of responses (used in order, the last
 * one repeats) or a function(call) that returns one. A request to an unlisted route throws, so a test
 * can never silently depend on something it did not set up.
 */
export function mockApi(routes = {}) {
  const calls = [];
  const queues = new Map(Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]));
  const fn = vi.fn(async (path, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const key = `${method} ${path}`;
    const call = { key, method, path, headers: init.headers ?? {}, credentials: init.credentials, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    if (!queues.has(key)) throw new Error(`Unmocked request: ${key}`);
    let entry = queues.get(key);
    if (Array.isArray(entry)) entry = entry.length > 1 ? entry.shift() : entry[0];
    const out = typeof entry === 'function' ? await entry(call) : entry;
    if (out instanceof Error) throw out;
    return out.raw ? out.raw : new Response(out.status === 204 ? null : JSON.stringify(out.body), { status: out.status, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  return { calls, count: (key) => calls.filter((c) => c.key === key).length, last: (key) => calls.findLast((c) => c.key === key) };
}

export const emptyFeed = { items: [], page: 1, limit: 20, total: 0, hasNext: false };
export const withFeed = { 'GET /api/posts': reply(200, emptyFeed) };

export const postCard = (over = {}) => ({
  id: 'p1', company: 'TCS', companySlug: 'tcs', role: 'Ninja', outcome: 'selected', difficulty: 'easy', drive: 'on_campus', year: 2025, ctcLpa: 3.36,
  summary: 'Three stages: aptitude, technical and HR.', topics: ['dbms', 'sql'], roundsCount: 2, roundTypes: ['aptitude', 'technical'],
  helpfulCount: 4, commentCount: 2, isAnonymous: false, createdAt: '2026-01-10T10:00:00.000Z', editedAt: null, isMine: false,
  author: { id: 'u2', name: 'Ravi Kumar', batch: 2026, department: 'MCA' }, ...over,
});
export const postDetail = (over = {}) => ({
  ...postCard(), overallTips: 'Revise C and SQL.',
  rounds: [
    { id: 'r1', index: 0, type: 'aptitude', title: null, difficulty: 'easy', durationMin: 60, description: 'Numerical and verbal sections.', tips: '', questions: [] },
    { id: 'r2', index: 1, type: 'technical', title: 'Technical interview', difficulty: null, durationMin: null, description: '', tips: 'Stay calm.', questions: [{ id: 'q1', text: 'Explain primary key vs unique key.', topics: ['dbms'] }] },
  ],
  ...over,
});
export const feedPage = (items, over = {}) => ({ items, page: 1, limit: 20, total: items.length, hasNext: false, ...over });

export const emptyComments = { items: [], page: 1, limit: 20, total: 0, hasNext: false };
export const noFolders = { items: [], unsortedCount: 0 };
/** What a post page asks for besides the post: its discussion and the viewer's folders. */
export const postExtras = (id = 'p1') => ({
  [`GET /api/posts/${id}/comments`]: reply(200, emptyComments),
  'GET /api/folders': reply(200, noFolders),
});

export const loggedOut = () => ({
  ...withFeed, // what the home page asks for once someone logs in
  'GET /api/auth/me': apiError(401, 'UNAUTHORIZED', 'Authentication required'),
  'POST /api/auth/refresh': apiError(401, 'SESSION_EXPIRED', 'Session expired, please log in again'),
});
export const noUnread = { 'GET /api/notifications/unread-count': reply(200, { unreadCount: 0 }) };
export const loggedIn = (u = user()) => ({ ...withFeed, ...noUnread, 'GET /api/auth/me': reply(200, { user: u }) });

export function renderApp(path = '/', { state } = {}) {
  const [pathname, search = ''] = path.split('?'); // "/?a=1" -> pathname "/" and search "?a=1"
  return render(
    <MemoryRouter initialEntries={[{ pathname, search: search ? `?${search}` : '', state }]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

afterEach(() => vi.unstubAllGlobals());
