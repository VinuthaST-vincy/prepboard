import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, loggedIn, user, postDetail, emptyComments, noFolders } from '../test/helpers.jsx';

const comment = (over = {}) => ({
  id: 'c1', postId: 'p1', roundId: null, parentId: null, body: 'How hard was the SQL round?', isAnonymous: false, isPostAuthor: false, isMine: false,
  author: { id: 'u3', name: 'Meera Nair', batch: 2027 }, createdAt: '2026-01-11T10:00:00.000Z', editedAt: null, replies: [], ...over,
});
const page = (items, over = {}) => ({ items, page: 1, limit: 20, total: items.length, hasNext: false, ...over });
const C = 'GET /api/posts/p1/comments';

function open({ post = postDetail(), viewer = user(), comments = reply(200, emptyComments), extra = {} } = {}) {
  return mockApi({ ...loggedIn(viewer), 'GET /api/posts/p1': reply(200, { post }), 'GET /api/folders': reply(200, noFolders), [C]: comments, ...extra });
}
const thread = (text) => screen.getByText(text).closest('li');

describe('reading the discussion', () => {
  test('shows each comment with who wrote it; the author reply carries the badge; anonymous stays anonymous', async () => {
    open({ comments: reply(200, page([
      comment({ replies: [comment({ id: 'c2', parentId: 'c1', body: 'Mostly joins.', isPostAuthor: true, author: null })] }),
      comment({ id: 'c3', body: 'Was there a coding test?', isAnonymous: true, author: null }),
    ])) });
    renderApp('/posts/p1');
    expect(await screen.findByText('How hard was the SQL round?')).toBeInTheDocument();
    expect(within(thread('How hard was the SQL round?')).getByText(/Meera Nair · batch of 2027/)).toBeInTheDocument();
    expect(within(thread('Mostly joins.')).getByText('Verified author reply')).toBeInTheDocument();
    expect(within(thread('Was there a coding test?')).getByText('Anonymous')).toBeInTheDocument();
    expect(screen.getAllByText('Verified author reply')).toHaveLength(1);
  });
  test('says so when there are no questions yet', async () => {
    open();
    renderApp('/posts/p1');
    expect(await screen.findByText(/No questions yet/)).toBeInTheDocument();
  });
  test('a failed load offers Try again, which loads it', async () => {
    const api = open({ comments: [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), reply(200, page([comment()]))] });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('How hard was the SQL round?')).toBeInTheDocument();
    expect(api.count(C)).toBe(2);
  });
  test('choosing a round shows only that round\'s questions', async () => {
    const api = open({ extra: { [`${C}?roundId=r2`]: reply(200, page([comment({ id: 'c9', body: 'About the interview', roundId: 'r2' })])) } });
    renderApp('/posts/p1');
    await screen.findByText(/No questions yet/);
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'r2');
    expect(await screen.findByText('About the interview')).toBeInTheDocument();
    expect(api.count(`${C}?roundId=r2`)).toBe(1);
  });
  test('"Show more" adds the next page without repeating a comment', async () => {
    open({
      comments: reply(200, page([comment()], { hasNext: true })),
      extra: { [`${C}?page=2`]: reply(200, page([comment(), comment({ id: 'c5', body: 'Second page one' })], { page: 2 })) },
    });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Second page one')).toBeInTheDocument();
    expect(screen.getAllByText('How hard was the SQL round?')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
  test('a removed post (moderator view) cannot be commented on', async () => {
    open({ post: postDetail({ status: 'removed', authorForModeration: { id: 'u2', name: 'R', email: 'r@rvce.edu.in', batch: 2026 } }), viewer: user({ role: 'moderator' }) });
    renderApp('/posts/p1');
    await screen.findByText(/No questions yet/);
    expect(screen.queryByLabelText('Ask a question or share an answer')).toBeNull();
  });
});

describe('asking and replying', () => {
  test('a question is sent as exactly its text and then appears', async () => {
    const api = open({
      comments: [reply(200, emptyComments), reply(200, page([comment({ id: 'n1', body: 'Any tips for the HR round?', isMine: true })]))],
      extra: { [`POST /api/posts/p1/comments`]: reply(201, { comment: comment() }) },
    });
    renderApp('/posts/p1');
    await userEvent.type(await screen.findByLabelText('Ask a question or share an answer'), '  Any tips for the HR round?  ');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText('Any tips for the HR round?', { selector: 'p.prose' })).toBeInTheDocument();
    expect(api.last('POST /api/posts/p1/comments').body).toEqual({ body: 'Any tips for the HR round?' });
    expect(screen.getByLabelText('Ask a question or share an answer')).toHaveValue('');
  });
  test('about a round and anonymous are both sent', async () => {
    const api = open({ extra: { 'POST /api/posts/p1/comments': reply(201, { comment: comment() }) } });
    renderApp('/posts/p1');
    await userEvent.type(await screen.findByLabelText('Ask a question or share an answer'), 'Which language?');
    await userEvent.selectOptions(screen.getByLabelText('About'), 'r2');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Post this comment anonymously' }));
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    await screen.findByText(/No questions yet/);
    await new Promise((r) => setTimeout(r, 20));
    expect(api.last('POST /api/posts/p1/comments').body).toEqual({ body: 'Which language?', roundId: 'r2', isAnonymous: true });
  });
  test('a one-letter question is refused on the page and nothing is sent', async () => {
    const api = open();
    renderApp('/posts/p1');
    await userEvent.type(await screen.findByLabelText('Ask a question or share an answer'), 'a');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(screen.getByText('Write at least 2 characters')).toBeInTheDocument();
    expect(api.count('POST /api/posts/p1/comments')).toBe(0);
  });
  test('a server refusal is shown and the typed text is kept', async () => {
    open({ extra: { 'POST /api/posts/p1/comments': apiError(429, 'RATE_LIMITED', 'Slow down a little') } });
    renderApp('/posts/p1');
    await userEvent.type(await screen.findByLabelText('Ask a question or share an answer'), 'Hello there');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Slow down a little');
    expect(screen.getByLabelText('Ask a question or share an answer')).toHaveValue('Hello there');
  });
  test('a reply is attached to its comment; replies themselves cannot be replied to', async () => {
    const api = open({
      comments: reply(200, page([comment({ replies: [comment({ id: 'c2', parentId: 'c1', body: 'A reply' })] })])),
      extra: { 'POST /api/posts/p1/comments': reply(201, { comment: comment() }) },
    });
    renderApp('/posts/p1');
    const top = (await screen.findByText('How hard was the SQL round?')).closest('li');
    expect(within(screen.getByText('A reply').closest('li')).queryByRole('button', { name: 'Reply' })).toBeNull();
    await userEvent.click(within(top).getAllByRole('button', { name: 'Reply' })[0]);
    await userEvent.type(screen.getByLabelText('Your reply'), 'Thanks!');
    await userEvent.click(screen.getByRole('button', { name: 'Post reply' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.last('POST /api/posts/p1/comments').body).toEqual({ body: 'Thanks!', parentId: 'c1' });
  });
});

describe('your own comments and others\'', () => {
  test('you can edit and delete yours, but not report it; others can only be reported', async () => {
    open({ comments: reply(200, page([comment({ id: 'm1', body: 'Mine', isMine: true }), comment({ id: 'o1', body: 'Theirs' })])) });
    renderApp('/posts/p1');
    await screen.findByText('Mine');
    const mine = within(thread('Mine'));
    expect(mine.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(mine.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(mine.queryByRole('button', { name: 'Report' })).toBeNull();
    const theirs = within(thread('Theirs'));
    expect(theirs.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(theirs.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(theirs.getByRole('button', { name: 'Report' })).toBeInTheDocument();
  });
  test('editing sends the new text', async () => {
    const api = open({ comments: reply(200, page([comment({ id: 'm1', body: 'Mine', isMine: true })])), extra: { 'PATCH /api/comments/m1': reply(200, { comment: comment() }) } });
    renderApp('/posts/p1');
    await screen.findByText('Mine');
    await userEvent.click(within(thread('Mine')).getByRole('button', { name: 'Edit' }));
    const box = screen.getByLabelText('Edit your comment');
    expect(box).toHaveValue('Mine');
    await userEvent.clear(box);
    await userEvent.type(box, 'Mine, corrected');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.last('PATCH /api/comments/m1').body).toEqual({ body: 'Mine, corrected' });
  });
  test('an expired edit window shows the server\'s reason and keeps the editor open', async () => {
    open({ comments: reply(200, page([comment({ id: 'm1', body: 'Mine', isMine: true })])), extra: { 'PATCH /api/comments/m1': apiError(403, 'EDIT_WINDOW_CLOSED', 'You can only edit a comment for 15 minutes') } });
    renderApp('/posts/p1');
    await screen.findByText('Mine');
    await userEvent.click(within(thread('Mine')).getByRole('button', { name: 'Edit' }));
    await userEvent.type(screen.getByLabelText('Edit your comment'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('15 minutes');
    expect(screen.getByLabelText('Edit your comment')).toBeInTheDocument();
  });
  test('deleting asks first; Cancel sends nothing, confirming deletes', async () => {
    const api = open({ comments: reply(200, page([comment({ id: 'm1', body: 'Mine', isMine: true })])), extra: { 'DELETE /api/comments/m1': reply(204) } });
    renderApp('/posts/p1');
    await screen.findByText('Mine');
    await userEvent.click(within(thread('Mine')).getByRole('button', { name: 'Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.count('DELETE /api/comments/m1')).toBe(0);
    await userEvent.click(within(thread('Mine')).getByRole('button', { name: 'Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete it' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.count('DELETE /api/comments/m1')).toBe(1);
  });
  test('a moderator can delete anyone\'s comment and sees who wrote it', async () => {
    open({
      post: postDetail({ authorForModeration: { id: 'u2', name: 'R', email: 'r@rvce.edu.in', batch: 2026 } }), viewer: user({ role: 'moderator' }),
      comments: reply(200, page([comment({ body: 'Theirs', authorForModeration: { id: 'u3', name: 'Meera Nair', email: 'meera@rvce.edu.in', batch: 2027 } })])),
    });
    renderApp('/posts/p1');
    await screen.findByText('Theirs');
    expect(within(thread('Theirs')).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.getByText(/meera@rvce.edu.in/)).toBeInTheDocument();
  });
  test('reporting a comment sends the reason and thanks the reader', async () => {
    const api = open({ comments: reply(200, page([comment({ body: 'Theirs' })])), extra: { 'POST /api/comments/c1/report': reply(201, { report: { id: 'r1' } }) } });
    renderApp('/posts/p1');
    await screen.findByText('Theirs');
    await userEvent.click(within(thread('Theirs')).getByRole('button', { name: 'Report' }));
    await userEvent.selectOptions(screen.getByLabelText('What is wrong?'), 'abusive');
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/A moderator will look at it/)).toBeInTheDocument();
    expect(api.last('POST /api/comments/c1/report').body).toEqual({ reason: 'abusive' });
  });
  test('"Something else" needs a few words and sends nothing without them', async () => {
    const api = open({ comments: reply(200, page([comment({ body: 'Theirs' })])) });
    renderApp('/posts/p1');
    await screen.findByText('Theirs');
    await userEvent.click(within(thread('Theirs')).getByRole('button', { name: 'Report' }));
    await userEvent.selectOptions(screen.getByLabelText('What is wrong?'), 'other');
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(screen.getByText(/Please say what is wrong/)).toBeInTheDocument();
    expect(api.count('POST /api/comments/c1/report')).toBe(0);
  });
  test('reporting twice shows the server\'s "already reported" message', async () => {
    open({ comments: reply(200, page([comment({ body: 'Theirs' })])), extra: { 'POST /api/comments/c1/report': apiError(409, 'ALREADY_REPORTED', 'You have already reported this') } });
    renderApp('/posts/p1');
    await screen.findByText('Theirs');
    await userEvent.click(within(thread('Theirs')).getByRole('button', { name: 'Report' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already reported');
  });
});
