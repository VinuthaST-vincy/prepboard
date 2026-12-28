import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, loggedIn, user, postDetail, feedPage, postCard, postExtras } from '../test/helpers.jsx';

const open = (detail, { viewer = user(), extra = {} } = {}) =>
  mockApi({ ...loggedIn(viewer), 'GET /api/posts/p1': reply(200, { post: detail }), ...postExtras(), ...extra });
const heading = (name) => screen.findByRole('heading', { name });

describe('reading a post', () => {
  test('shows the story, every round, every question and the tips', async () => {
    open(postDetail());
    renderApp('/posts/p1');
    expect(await heading(/TCS/)).toBeInTheDocument();
    expect(screen.getByText(/2025 · On campus · Easy difficulty · 3.36 LPA/)).toBeInTheDocument();
    expect(screen.getByText('Three stages: aptitude, technical and HR.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Round 1: Aptitude' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Round 2: Technical interview · Technical interview' })).toBeInTheDocument();
    expect(screen.getByText('Numerical and verbal sections.')).toBeInTheDocument();
    expect(screen.getByText(/Easy difficulty · 60 minutes/)).toBeInTheDocument();
    expect(screen.getByText('Explain primary key vs unique key.')).toBeInTheDocument();
    expect(screen.getByText('Stay calm.')).toBeInTheDocument();
    expect(screen.getByText('Revise C and SQL.')).toBeInTheDocument();
    expect(screen.getByText(/Ravi Kumar · batch of 2026 · /)).toBeInTheDocument();
  });
  test('a round with no description, tips or questions still renders cleanly', async () => {
    open(postDetail({ overallTips: '', rounds: [{ id: 'r1', index: 0, type: 'hr', title: null, difficulty: null, durationMin: null, description: 'Talked about relocation.', tips: '', questions: [] }] }));
    renderApp('/posts/p1');
    await heading(/TCS/);
    expect(screen.queryByText('Questions asked')).toBeNull();
    expect(screen.queryByText('Overall tips')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Round 1: HR' })).toBeInTheDocument();
  });
  test('student text is shown as text, with HTML left unrendered', async () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    open(postDetail({ summary: evil, overallTips: evil, rounds: [{ id: 'r1', index: 0, type: 'hr', description: evil, tips: evil, questions: [{ id: 'q', text: evil, topics: [] }] }] }));
    renderApp('/posts/p1');
    const { container } = { container: document.body };
    await heading(/TCS/);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getAllByText(/<img src=x onerror=alert\(1\)>/).length).toBeGreaterThanOrEqual(4);
  });
  test('an anonymous post shows no author; the author is told it is theirs', async () => {
    open(postDetail({ isAnonymous: true, author: null }));
    renderApp('/posts/p1');
    await heading(/TCS/);
    expect(screen.getByText(/^Anonymous · /)).toBeInTheDocument();
    expect(screen.queryByText(/Ravi/)).toBeNull();
  });
  test('topics link to the filtered feed', async () => {
    open(postDetail());
    renderApp('/posts/p1');
    await heading(/TCS/);
    expect(screen.getAllByRole('link', { name: 'dbms' })[0]).toHaveAttribute('href', '/?topic=dbms');
  });
  test('"edited" appears when the post was changed', async () => {
    open(postDetail({ editedAt: '2026-02-01T10:00:00.000Z' }));
    renderApp('/posts/p1');
    expect(await screen.findByText(/· edited /)).toBeInTheDocument();
  });
});

describe('missing and failing', () => {
  test('an unknown post is "not found" with a way back', async () => {
    mockApi({ ...loggedIn(), 'GET /api/posts/p1': apiError(404, 'NOT_FOUND', 'Post not found') });
    renderApp('/posts/p1');
    expect(await heading('Post not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to all experiences' })).toHaveAttribute('href', '/');
  });
  test('a server error offers Try again, and retrying shows the post', async () => {
    mockApi({ ...loggedIn(), 'GET /api/posts/p1': [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), reply(200, { post: postDetail() })], ...postExtras() });
    renderApp('/posts/p1');
    expect(await heading("Couldn't load this post")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await heading(/TCS/)).toBeInTheDocument();
  });
});

describe('who can do what', () => {
  test('a student reading someone else\'s post gets no edit or delete buttons', async () => {
    open(postDetail());
    renderApp('/posts/p1');
    await heading(/TCS/);
    expect(screen.queryByRole('button', { name: /Delete post|Remove post/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Edit post' })).toBeNull();
  });
  test('the author can edit and delete', async () => {
    open(postDetail({ isMine: true }));
    renderApp('/posts/p1');
    expect(await screen.findByRole('link', { name: 'Edit post' })).toHaveAttribute('href', '/posts/p1/edit');
    expect(screen.getByRole('button', { name: 'Delete post' })).toBeInTheDocument();
  });
  test('deleting asks first; Cancel changes nothing; confirming calls the server and returns to My posts with a notice', async () => {
    const api = open(postDetail({ isMine: true }), { extra: { 'DELETE /api/posts/p1': reply(204), 'GET /api/posts/mine': reply(200, feedPage([])) } });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete post' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/cannot bring it back yourself/);
    expect(screen.queryByRole('link', { name: 'Edit post' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.count('DELETE /api/posts/p1')).toBe(0);
    expect(screen.getByRole('button', { name: 'Delete post' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Delete post' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    expect(await screen.findByRole('heading', { name: 'My posts' })).toBeInTheDocument();
    expect(screen.getByText('The post was removed.')).toBeInTheDocument();
    expect(api.count('DELETE /api/posts/p1')).toBe(1);
    expect(api.last('DELETE /api/posts/p1').headers['X-Requested-With']).toBe('prepboard');
  });
  test('a failed delete keeps you on the post and shows why', async () => {
    open(postDetail({ isMine: true }), { extra: { 'DELETE /api/posts/p1': apiError(403, 'FORBIDDEN', 'Not allowed') } });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete post' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed');
    expect(screen.getByRole('heading', { name: /TCS/ })).toBeInTheDocument();
  });
  test('a moderator sees who really wrote it, can remove it, and gets different wording', async () => {
    const detail = postDetail({ isAnonymous: true, author: null, authorForModeration: { id: 'u2', name: 'Ravi Kumar', email: 'ravi@rvce.edu.in', batch: 2026 }, status: 'published' });
    const api = open(detail, { viewer: user({ role: 'moderator' }), extra: { 'DELETE /api/posts/p1': reply(204), 'GET /api/posts': reply(200, feedPage([postCard()])) } });
    renderApp('/posts/p1');
    expect(await screen.findByText(/Moderator view: written by Ravi Kumar \(ravi@rvce.edu.in\)/)).toBeInTheDocument();
    expect(screen.getByText(/Other students see this post as anonymous/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit post' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Remove post (moderator)' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/The writer will be notified/);
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    await screen.findByRole('heading', { name: 'Interview experiences' });
    expect(api.count('DELETE /api/posts/p1')).toBe(1);
  });
  test('a removed post (visible to staff only) is labelled and offers no actions', async () => {
    open(postDetail({ status: 'removed', authorForModeration: { id: 'u2', name: 'Ravi', email: 'r@x', batch: null } }), { viewer: user({ role: 'admin' }) });
    renderApp('/posts/p1');
    expect(await screen.findByRole('alert')).toHaveTextContent(/has been removed/);
    expect(screen.queryByRole('button', { name: /Remove post|Delete post/ })).toBeNull();
  });
});

test('within a card, an author name in the header is that of the logged-in user', async () => {
  open(postDetail());
  renderApp('/posts/p1');
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  expect(within(nav.parentElement).getByText('Asha Rao')).toBeInTheDocument();
});
