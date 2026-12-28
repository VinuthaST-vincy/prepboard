import { describe, test, expect } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, loggedIn, user } from '../test/helpers.jsx';

const mod = () => loggedIn(user({ id: 'm1', name: 'Mod Mira', role: 'moderator' }));
const adm = () => loggedIn(user({ id: 'a1', name: 'Admin Anu', role: 'admin' }));
const person = (over = {}) => ({ id: 'u9', name: 'Ravi K', email: 'ravi@rvce.edu.in' , ...over });
const page = (items, over = {}) => reply(200, { items, page: 1, limit: 20, total: items.length, hasNext: false, ...over });
const report = (over = {}) => ({
  id: 'r1', targetType: 'post', reason: 'spam', detail: 'Looks like an advert', status: 'open', createdAt: '2026-01-12T10:00:00.000Z', reporter: person({ id: 'u5', name: 'Sana', email: 'sana@rvce.edu.in' }),
  openReportsOnTarget: 1, resolution: null, resolvedAt: null, note: '',
  target: { type: 'post', id: 'p1', company: 'TCS', role: 'Digital', summary: 'Buy cheap followers now', status: 'published', isAnonymous: false, author: person() }, ...over,
});
const result = (over = {}) => reply(200, { result: { action: 'remove', resolution: 'removed', resolvedReports: 2, ...over } });

describe('who can open moderation', () => {
  test('a student is told it is not for them, and no admin request is made', async () => {
    const api = mockApi({ ...loggedIn() });
    renderApp('/admin');
    expect(await screen.findByRole('heading', { name: "You don't have access to this page" })).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.includes('/api/admin'))).toBe(false);
  });
  test('the Moderation link appears for staff only', async () => {
    mockApi({ ...mod(), 'GET /api/admin/reports': page([]) });
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Moderation' })).toHaveAttribute('href', '/admin');
  });
  test('students see no Moderation link', async () => {
    mockApi({ ...loggedIn() });
    renderApp('/');
    await screen.findByRole('link', { name: 'Library' });
    expect(screen.queryByRole('link', { name: 'Moderation' })).toBeNull();
  });
  test('a moderator cannot open the People page and sees no link to it', async () => {
    const api = mockApi({ ...mod(), 'GET /api/admin/reports': page([]) });
    renderApp('/admin/people');
    expect(await screen.findByRole('heading', { name: "You don't have access to this page" })).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.includes('/api/admin/users'))).toBe(false);
  });
  test('the People link is shown to admins only', async () => {
    mockApi({ ...mod(), 'GET /api/admin/reports': page([]) });
    renderApp('/admin');
    await screen.findByText(/queue is clear/);
    expect(screen.queryByRole('link', { name: 'People' })).toBeNull();
  });
});

describe('the report queue', () => {
  test('shows each report with who reported, what it is about and who wrote it', async () => {
    mockApi({ ...mod(), 'GET /api/admin/reports': page([report({ openReportsOnTarget: 3 })]) });
    renderApp('/admin');
    expect(await screen.findByText(/Spam or advertising · reported by Sana \(sana@rvce.edu.in\)/)).toBeInTheDocument();
    expect(screen.getByText('· 3 open reports on this item')).toBeInTheDocument();
    expect(screen.getByText('“Looks like an advert”')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'TCS · Digital' })).toHaveAttribute('href', '/posts/p1');
    expect(screen.getByText('Written by Ravi K (ravi@rvce.edu.in)')).toBeInTheDocument();
  });
  test('a single report does not claim there are several', async () => {
    mockApi({ ...mod(), 'GET /api/admin/reports': page([report({ openReportsOnTarget: 1 })]) });
    renderApp('/admin');
    await screen.findByText(/Spam or advertising/);
    expect(screen.queryByText(/open reports? on this item/)).toBeNull();
  });
  test('an anonymous writer is shown to staff with a reminder that readers cannot see it', async () => {
    mockApi({ ...mod(), 'GET /api/admin/reports': page([report({ target: { ...report().target, isAnonymous: true } })]) });
    renderApp('/admin');
    expect(await screen.findByText(/posted anonymously, readers cannot see this/)).toBeInTheDocument();
  });
  test('a comment report shows the comment and links to its post', async () => {
    mockApi({ ...mod(), 'GET /api/admin/reports': page([report({ targetType: 'comment', target: { type: 'comment', id: 'c1', postId: 'p4', body: 'Rude comment text', status: 'published', isAnonymous: false, author: person() } })]) });
    renderApp('/admin');
    expect(await screen.findByText('Rude comment text')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'this post' })).toHaveAttribute('href', '/posts/p4');
  });
  test('content that no longer exists is said so, and cannot be removed', async () => {
    mockApi({ ...mod(), 'GET /api/admin/reports': page([report({ target: null })]) });
    renderApp('/admin');
    expect(await screen.findByText('The content no longer exists.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove content' })).toBeDisabled();
  });
  test('removing asks first; Cancel sends nothing; confirming sends action and note', async () => {
    const api = mockApi({ ...mod(), 'GET /api/admin/reports': [page([report()]), page([])], 'POST /api/admin/reports/r1/resolve': result() });
    renderApp('/admin');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove content' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.count('POST /api/admin/reports/r1/resolve')).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Remove content' }));
    await userEvent.type(screen.getByLabelText(/Note/), '  clear advert ');
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    expect(await screen.findByText('Content removed. 2 reports closed.')).toBeInTheDocument();
    expect(api.last('POST /api/admin/reports/r1/resolve').body).toEqual({ action: 'remove', note: 'clear advert' });
    expect(await screen.findByText(/queue is clear/)).toBeInTheDocument();
  });
  test('dismissing sends "dismiss" and no empty note', async () => {
    const api = mockApi({ ...mod(), 'GET /api/admin/reports': [page([report()]), page([])], 'POST /api/admin/reports/r1/resolve': result({ action: 'dismiss', resolution: 'dismissed', resolvedReports: 1 }) });
    renderApp('/admin');
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss report' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, dismiss' }));
    expect(await screen.findByText('Dismissed. 1 report closed.')).toBeInTheDocument();
    expect(api.last('POST /api/admin/reports/r1/resolve').body).toEqual({ action: 'dismiss' });
  });
  test('a decision someone else already made shows the server message and keeps the card', async () => {
    mockApi({ ...mod(), 'GET /api/admin/reports': page([report()]), 'POST /api/admin/reports/r1/resolve': apiError(409, 'ALREADY_RESOLVED', 'This report has already been resolved') });
    renderApp('/admin');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove content' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already been resolved');
    expect(screen.getByText('Spam or advertising', { exact: false })).toBeInTheDocument();
  });
  test('a double click on the confirm button decides once', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const api = mockApi({ ...mod(), 'GET /api/admin/reports': [page([report()]), page([])], 'POST /api/admin/reports/r1/resolve': async () => (await gate, result()) });
    renderApp('/admin');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove content' }));
    await userEvent.dblClick(screen.getByRole('button', { name: 'Yes, remove it' }));
    release();
    await screen.findByText(/reports closed/);
    expect(api.count('POST /api/admin/reports/r1/resolve')).toBe(1);
  });
  test('the Status and About filters go to the server and the address', async () => {
    const api = mockApi({
      ...mod(), 'GET /api/admin/reports': page([]),
      'GET /api/admin/reports?status=resolved': page([report({ status: 'resolved', resolution: 'removed', resolvedAt: '2026-01-13T10:00:00.000Z', note: 'spam' })]),
      'GET /api/admin/reports?status=resolved&targetType=comment': page([]),
    });
    renderApp('/admin');
    await userEvent.selectOptions(await screen.findByLabelText('Show'), 'resolved');
    expect(await screen.findByText(/Content removed · .* · Note: spam/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove content' })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('About'), 'comment');
    await waitFor(() => expect(api.count('GET /api/admin/reports?status=resolved&targetType=comment')).toBe(1));
  });
  test('Try again after a failure, and paging by number', async () => {
    const api = mockApi({ ...mod(), 'GET /api/admin/reports': [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), page([report()], { hasNext: true })], 'GET /api/admin/reports?page=2': page([report({ id: 'r2', reason: 'abusive' })], { page: 2 }) });
    renderApp('/admin');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/Abusive or harassing/)).toBeInTheDocument();
    expect(api.count('GET /api/admin/reports?page=2')).toBe(1);
  });
});

const removedPost = (over = {}) => ({ id: 'p7', removedAt: '2026-01-12T10:00:00.000Z', removedByStaff: true, canRestore: true, isAnonymous: false, author: person(), company: 'Wipro', role: 'Analyst', summary: 'Removed summary', ...over });
const removedComment = (over = {}) => ({ id: 'c7', postId: 'p2', removedAt: '2026-01-12T10:00:00.000Z', removedByStaff: true, canRestore: true, isAnonymous: true, author: person(), body: 'Removed comment text', ...over });

describe('removed content', () => {
  test('lists removed posts; staff removals can be restored, self-deleted ones cannot', async () => {
    mockApi({ ...mod(), 'GET /api/admin/removed': page([removedPost(), removedPost({ id: 'p8', company: 'Infosys', removedByStaff: false, canRestore: false })]) });
    renderApp('/admin/removed');
    expect(await screen.findByRole('link', { name: 'Wipro · Analyst' })).toHaveAttribute('href', '/posts/p7');
    expect(screen.getAllByRole('button', { name: 'Restore' })).toHaveLength(1);
    expect(screen.getByText('The writer deleted this themselves, so it cannot be restored.')).toBeInTheDocument();
  });
  test('restoring a post calls the post endpoint and refreshes', async () => {
    const api = mockApi({ ...mod(), 'GET /api/admin/removed': [page([removedPost()]), page([])], 'POST /api/admin/posts/p7/restore': reply(200, { post: { id: 'p7', status: 'published' } }) });
    renderApp('/admin/removed');
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('Post restored. The writer has been told.')).toBeInTheDocument();
    expect(await screen.findByText('Nothing has been removed.')).toBeInTheDocument();
    expect(api.count('POST /api/admin/posts/p7/restore')).toBe(1);
  });
  test('the Comments view asks for comments and restores with the comment endpoint', async () => {
    const api = mockApi({
      ...mod(), 'GET /api/admin/removed': page([removedPost()]),
      'GET /api/admin/removed?type=comments': [page([removedComment()]), page([])], 'POST /api/admin/comments/c7/restore': reply(200, { comment: { id: 'c7', status: 'published' } }),
    });
    renderApp('/admin/removed');
    await userEvent.click(await screen.findByRole('button', { name: 'Comments' }));
    expect(await screen.findByText('Removed comment text')).toBeInTheDocument();
    expect(screen.queryByText('Removed summary')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('Comment restored.')).toBeInTheDocument();
    expect(api.count('POST /api/admin/comments/c7/restore')).toBe(1);
  });
  test('a restore the server refuses shows why', async () => {
    mockApi({ ...mod(), 'GET /api/admin/removed': page([removedPost()]), 'POST /api/admin/posts/p7/restore': apiError(403, 'NOT_RESTORABLE', 'The writer deleted this post themselves, so it cannot be restored') });
    renderApp('/admin/removed');
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot be restored');
  });
});

const account = (over = {}) => ({ id: 'u9', name: 'Ravi K', email: 'ravi@rvce.edu.in', batch: 2026, department: 'MCA', role: 'student', isVerified: true, isSuspended: false, suspendedAt: null, suspendedReason: '', createdAt: '2026-01-01T10:00:00.000Z', lastLoginAt: null, ...over });

describe('people (admin)', () => {
  test('lists accounts; admin accounts have no actions', async () => {
    mockApi({ ...adm(), 'GET /api/admin/users': page([account(), account({ id: 'a1', name: 'Admin Anu', role: 'admin' })]) });
    renderApp('/admin/people');
    expect(await screen.findByText('Ravi K')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Make moderator' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Suspend' })).toHaveLength(1);
    expect(screen.getByText('Admin accounts are managed in the server settings.')).toBeInTheDocument();
  });
  test('making a moderator and making a student again send the right role', async () => {
    const api = mockApi({
      ...adm(), 'GET /api/admin/users': [page([account()]), page([account({ role: 'moderator' })])],
      'PATCH /api/admin/users/u9/role': reply(200, { user: account({ role: 'moderator' }) }),
    });
    renderApp('/admin/people');
    await userEvent.click(await screen.findByRole('button', { name: 'Make moderator' }));
    expect(await screen.findByRole('button', { name: 'Make student' })).toBeInTheDocument();
    expect(api.last('PATCH /api/admin/users/u9/role').body).toEqual({ role: 'moderator' });
  });
  test('suspending asks first and sends the reason; leaving it blank sends none', async () => {
    const api = mockApi({
      ...adm(), 'GET /api/admin/users': [page([account()]), page([account({ isSuspended: true, suspendedReason: 'Spamming', suspendedAt: '2026-01-14T10:00:00.000Z' })])],
      'POST /api/admin/users/u9/suspend': reply(200, { user: account({ isSuspended: true }) }),
    });
    renderApp('/admin/people');
    await userEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull(); // the question replaces the button
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.count('POST /api/admin/users/u9/suspend')).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    await userEvent.type(screen.getByLabelText(/Reason/), ' Spamming ');
    await userEvent.click(screen.getByRole('button', { name: 'Yes, suspend' }));
    expect(await screen.findByText(/Spamming/)).toBeInTheDocument();
    expect(api.last('POST /api/admin/users/u9/suspend').body).toEqual({ reason: 'Spamming' });
    expect(screen.getByRole('button', { name: 'Unsuspend' })).toBeInTheDocument();
  });
  test('a blank reason sends an empty body', async () => {
    const api = mockApi({ ...adm(), 'GET /api/admin/users': [page([account()]), page([account({ isSuspended: true })])], 'POST /api/admin/users/u9/suspend': reply(200, { user: account() }) });
    renderApp('/admin/people');
    await userEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, suspend' }));
    await screen.findByRole('button', { name: 'Unsuspend' });
    expect(api.last('POST /api/admin/users/u9/suspend').body).toEqual({});
  });
  test('unsuspending calls the unsuspend endpoint', async () => {
    const api = mockApi({ ...adm(), 'GET /api/admin/users': [page([account({ isSuspended: true })]), page([account()])], 'POST /api/admin/users/u9/unsuspend': reply(200, { user: account() }) });
    renderApp('/admin/people');
    await userEvent.click(await screen.findByRole('button', { name: 'Unsuspend' }));
    expect(await screen.findByRole('button', { name: 'Suspend' })).toBeInTheDocument();
    expect(api.count('POST /api/admin/users/u9/unsuspend')).toBe(1);
  });
  test('a refusal (for example, an admin target) is shown on that person', async () => {
    mockApi({ ...adm(), 'GET /api/admin/users': page([account()]), 'PATCH /api/admin/users/u9/role': apiError(403, 'FORBIDDEN', 'Admin accounts are managed in the server configuration') });
    renderApp('/admin/people');
    await userEvent.click(await screen.findByRole('button', { name: 'Make moderator' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('managed in the server configuration');
  });
  test('search, role and status filters are sent to the server', async () => {
    const api = mockApi({
      ...adm(), 'GET /api/admin/users': page([account()]), 'GET /api/admin/users?q=ravi': page([account()]),
      'GET /api/admin/users?q=ravi&role=moderator': page([]), 'GET /api/admin/users?q=ravi&role=moderator&suspended=true': page([]),
    });
    renderApp('/admin/people');
    await userEvent.type(await screen.findByLabelText('Search by name or email'), ' ravi ');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText('Ravi K');
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'moderator');
    await waitFor(() => expect(api.count('GET /api/admin/users?q=ravi&role=moderator')).toBe(1));
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'true');
    await waitFor(() => expect(api.count('GET /api/admin/users?q=ravi&role=moderator&suspended=true')).toBe(1));
    expect(await screen.findByText('No one matches.')).toBeInTheDocument();
  });
});
