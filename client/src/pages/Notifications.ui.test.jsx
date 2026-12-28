import { afterEach, describe, test, expect, vi } from 'vitest';
import { screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, loggedIn, loggedOut, postDetail, postExtras } from '../test/helpers.jsx';

const U = 'GET /api/notifications/unread-count';
const unread = (n) => reply(200, { unreadCount: n });
const note = (over = {}) => ({ id: 'n1', type: 'new_question', message: 'New question on your TCS post', postId: 'p1', commentId: 'c1', roundId: null, company: 'TCS', byPostAuthor: false, read: false, createdAt: '2026-01-12T10:00:00.000Z', ...over });
const feed = (items, over = {}) => reply(200, { items, unreadCount: items.filter((n) => !n.read).length, page: 1, limit: 20, total: items.length, hasNext: false, ...over });
const bell = () => screen.findByRole('link', { name: /^Notifications/ });

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

describe('the bell', () => {
  test('shows how many are unread, and is plain when there are none', async () => {
    mockApi({ ...loggedIn(), [U]: unread(3) });
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Notifications, 3 unread' })).toHaveAttribute('href', '/notifications');
  });
  test('no count when nothing is unread', async () => {
    mockApi({ ...loggedIn() });
    renderApp('/');
    expect(await bell()).toHaveAccessibleName('Notifications');
  });
  test('large numbers are capped for the eye', async () => {
    mockApi({ ...loggedIn(), [U]: unread(250) });
    renderApp('/');
    expect(await screen.findByText('99+')).toBeInTheDocument();
  });
  test('logged-out visitors have no bell and no request is made', async () => {
    const api = mockApi({ ...loggedOut() });
    renderApp('/login');
    await screen.findByRole('heading', { name: /log in/i });
    expect(screen.queryByRole('link', { name: /^Notifications/ })).toBeNull();
    expect(api.count(U)).toBe(0);
  });
  test('looks again about once a minute', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const api = mockApi({ ...loggedIn(), [U]: [unread(2), unread(5)] });
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Notifications, 2 unread' })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(59_000); });
    expect(api.count(U)).toBe(1);
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(await screen.findByRole('link', { name: 'Notifications, 5 unread' })).toBeInTheDocument();
    expect(api.count(U)).toBe(2);
  });
  test('a failed check keeps the old number', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const api = mockApi({ ...loggedIn(), [U]: [unread(2), apiError(500, 'INTERNAL_ERROR', 'x')] });
    renderApp('/');
    await screen.findByRole('link', { name: 'Notifications, 2 unread' });
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await waitFor(() => expect(api.count(U)).toBe(2));
    expect(screen.getByRole('link', { name: 'Notifications, 2 unread' })).toBeInTheDocument();
  });
  test('a hidden tab does not ask', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const api = mockApi({ ...loggedIn(), [U]: unread(1) });
    renderApp('/');
    await screen.findByRole('link', { name: 'Notifications, 1 unread' });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => { vi.advanceTimersByTime(180_000); });
    expect(api.count(U)).toBe(1);
  });
  test('coming back to the tab refreshes at once', async () => {
    const api = mockApi({ ...loggedIn(), [U]: [unread(1), unread(4)] });
    renderApp('/');
    await screen.findByRole('link', { name: 'Notifications, 1 unread' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByRole('link', { name: 'Notifications, 4 unread' })).toBeInTheDocument();
    expect(api.count(U)).toBe(2);
  });
});

describe('the notifications page', () => {
  test('lists them; unread ones are marked New and open the post', async () => {
    mockApi({ ...loggedIn(), 'GET /api/notifications': feed([note(), note({ id: 'n2', read: true, message: 'A moderator restored your TCS post' })]) });
    renderApp('/notifications');
    const link = await screen.findByRole('link', { name: 'New question on your TCS post' });
    expect(link).toHaveAttribute('href', '/posts/p1');
    expect(screen.getAllByText('New')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Mark as read' })).toHaveLength(1);
  });
  test('opening one marks it read and tells the bell', async () => {
    const api = mockApi({
      ...loggedIn(), [U]: [unread(1), unread(0)], 'GET /api/notifications': feed([note()]),
      'PATCH /api/notifications/n1/read': reply(200, { notification: note({ read: true }) }),
      'GET /api/posts/p1': reply(200, { post: postDetail() }), ...postExtras(),
    });
    renderApp('/notifications');
    await userEvent.click(await screen.findByRole('link', { name: 'New question on your TCS post' }));
    expect(await screen.findByRole('heading', { name: /TCS/ })).toBeInTheDocument();
    await waitFor(() => expect(api.count('PATCH /api/notifications/n1/read')).toBe(1));
    await waitFor(() => expect(api.count(U)).toBe(2));
  });
  test('an already-read one is not marked again', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/notifications': feed([note({ read: true })]), 'GET /api/posts/p1': reply(200, { post: postDetail() }), ...postExtras() });
    renderApp('/notifications');
    await userEvent.click(await screen.findByRole('link', { name: 'New question on your TCS post' }));
    await screen.findByRole('heading', { name: /TCS/ });
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false);
  });
  test('"Mark all as read" sends one request and refreshes; it is disabled with nothing unread', async () => {
    const api = mockApi({
      ...loggedIn(), 'POST /api/notifications/read-all': reply(200, { updated: 2 }),
      'GET /api/notifications': [feed([note(), note({ id: 'n2' })]), feed([note({ read: true }), note({ id: 'n2', read: true })])],
    });
    renderApp('/notifications');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(screen.queryByText('New')).toBeNull());
    expect(api.count('POST /api/notifications/read-all')).toBe(1);
    await waitFor(() => expect(api.count(U)).toBe(2)); // the bell looks again
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
  });
  test('deleting one removes it', async () => {
    const api = mockApi({
      ...loggedIn(), 'DELETE /api/notifications/n1': reply(204),
      'GET /api/notifications': [feed([note()]), feed([])],
    });
    renderApp('/notifications');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/Nothing yet/)).toBeInTheDocument();
    expect(api.count('DELETE /api/notifications/n1')).toBe(1);
    await waitFor(() => expect(api.count(U)).toBe(2));
  });
  test('"Unread only" asks the server for unread ones and says when you are caught up', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/notifications': feed([note({ read: true })]), 'GET /api/notifications?unread=true': feed([]) });
    renderApp('/notifications');
    await screen.findByRole('link', { name: /New question/ });
    await userEvent.click(screen.getByRole('button', { name: 'Unread only' }));
    expect(await screen.findByText('You are all caught up.')).toBeInTheDocument();
    expect(api.count('GET /api/notifications?unread=true')).toBe(1);
  });
  test('a failed action shows why and keeps the list', async () => {
    mockApi({ ...loggedIn(), 'GET /api/notifications': feed([note()]), 'PATCH /api/notifications/n1/read': apiError(404, 'NOT_FOUND', 'Notification not found') });
    renderApp('/notifications');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as read' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Notification not found');
    expect(screen.getByRole('link', { name: /New question/ })).toBeInTheDocument();
  });
  test('a load failure offers Try again', async () => {
    mockApi({ ...loggedIn(), 'GET /api/notifications': [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), feed([note()])] });
    renderApp('/notifications');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /New question/ })).toBeInTheDocument();
  });
  test('the next page is asked for by number', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/notifications': feed([note()], { hasNext: true }), 'GET /api/notifications?page=2': feed([note({ id: 'n9', message: 'Second page item' })], { page: 2 }) });
    renderApp('/notifications');
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Second page item')).toBeInTheDocument();
    expect(api.count('GET /api/notifications?page=2')).toBe(1);
  });
  test('a notification with no post is shown as plain text', async () => {
    mockApi({ ...loggedIn(), 'GET /api/notifications': feed([note({ postId: null, message: 'You have a new notification' })]) });
    renderApp('/notifications');
    expect(await screen.findByText('You have a new notification')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'You have a new notification' })).toBeNull();
  });
});
