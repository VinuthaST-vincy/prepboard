import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, loggedIn, postDetail, postCard, emptyComments } from '../test/helpers.jsx';

const folders = (items = [{ id: 'f1', name: 'Product companies', description: '', bookmarkCount: 1 }], unsortedCount = 1) => reply(200, { items, unsortedCount });
const saved = (over = {}) => ({ id: 'b1', folderId: null, note: '', createdAt: '2026-01-12T10:00:00.000Z', post: postCard(), postRemoved: false, ...over });
const list = (items, over = {}) => reply(200, { items, page: 1, limit: 20, total: items.length, hasNext: false, ...over });

describe('the library', () => {
  test('shows folders with counts and every saved post', async () => {
    mockApi({ ...loggedIn(), 'GET /api/folders': folders(), 'GET /api/bookmarks': list([saved()]) });
    renderApp('/library');
    expect(await screen.findByRole('link', { name: /TCS/ })).toHaveAttribute('href', '/posts/p1');
    expect(screen.getByRole('button', { name: 'Unsorted (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Product companies (1)' })).toBeInTheDocument();
  });
  test('an empty library points to the feed', async () => {
    mockApi({ ...loggedIn(), 'GET /api/folders': folders([], 0), 'GET /api/bookmarks': list([]) });
    renderApp('/library');
    expect(await screen.findByText(/Nothing saved here yet/)).toBeInTheDocument();
  });
  test('choosing a folder asks the server for that folder only', async () => {
    const api = mockApi({
      ...loggedIn(), 'GET /api/folders': folders(), 'GET /api/bookmarks': list([saved()]),
      'GET /api/bookmarks?folderId=f1': list([saved({ id: 'b2', folderId: 'f1', post: postCard({ id: 'p2', company: 'Infosys' }) })]),
      'GET /api/bookmarks?folderId=unsorted': list([]),
    });
    renderApp('/library');
    await userEvent.click(await screen.findByRole('button', { name: 'Product companies (1)' }));
    expect(await screen.findByRole('link', { name: /Infosys/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /TCS/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Unsorted (1)' }));
    expect(await screen.findByText(/Nothing saved here yet/)).toBeInTheDocument();
    expect(api.count('GET /api/bookmarks?folderId=unsorted')).toBe(1);
  });
  test('a post that was removed is explained, and can still be taken out of the library', async () => {
    const api = mockApi({
      ...loggedIn(), 'GET /api/folders': folders([], 1),
      'GET /api/bookmarks': [list([saved({ post: null, postRemoved: true })]), list([])],
      'DELETE /api/bookmarks/b1': reply(204),
    });
    renderApp('/library');
    expect(await screen.findByText(/This post was removed/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove from library' }));
    expect(await screen.findByText(/Nothing saved here yet/)).toBeInTheDocument();
    expect(api.count('DELETE /api/bookmarks/b1')).toBe(1);
  });
  test('moving a post to Unsorted sends folderId null; moving to a folder sends its id', async () => {
    const api = mockApi({
      ...loggedIn(), 'GET /api/folders': folders(), 'GET /api/bookmarks': list([saved({ folderId: 'f1' })]),
      'PATCH /api/bookmarks/b1': reply(200, { bookmark: {} }),
    });
    renderApp('/library');
    const move = await screen.findByLabelText('Move to');
    expect(move).toHaveValue('f1');
    await userEvent.selectOptions(move, '');
    await new Promise((r) => setTimeout(r, 20));
    expect(api.last('PATCH /api/bookmarks/b1').body).toEqual({ folderId: null });
  });
  test('a failed move shows why', async () => {
    mockApi({ ...loggedIn(), 'GET /api/folders': folders(), 'GET /api/bookmarks': list([saved()]), 'PATCH /api/bookmarks/b1': apiError(409, 'BOOKMARK_EXISTS', 'This post is already saved in that folder') });
    renderApp('/library');
    await userEvent.selectOptions(await screen.findByLabelText('Move to'), 'f1');
    expect(await screen.findByRole('alert')).toHaveTextContent('already saved in that folder');
  });
  test('the next page is asked for by number', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/folders': folders(), 'GET /api/bookmarks': list([saved()], { hasNext: true }), 'GET /api/bookmarks?page=2': list([saved({ id: 'b2', post: postCard({ id: 'p2', company: 'Wipro' }) })], { page: 2 }) });
    renderApp('/library');
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('link', { name: /Wipro/ })).toBeInTheDocument();
    expect(api.count('GET /api/bookmarks?page=2')).toBe(1);
  });
  test('a load failure offers Try again', async () => {
    mockApi({ ...loggedIn(), 'GET /api/folders': folders(), 'GET /api/bookmarks': [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), list([saved()])] });
    renderApp('/library');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /TCS/ })).toBeInTheDocument();
  });
});

describe('folders', () => {
  test('creating a folder sends its trimmed name and refreshes the list', async () => {
    const api = mockApi({
      ...loggedIn(), 'GET /api/bookmarks': list([]),
      'GET /api/folders': [folders([], 0), folders([{ id: 'f9', name: 'Dream list', description: '', bookmarkCount: 0 }], 0)],
      'POST /api/folders': reply(201, { folder: { id: 'f9' } }),
    });
    renderApp('/library');
    await userEvent.type(await screen.findByLabelText('New folder name'), '  Dream list ');
    await userEvent.click(screen.getByRole('button', { name: 'Create folder' }));
    expect(await screen.findByRole('button', { name: 'Dream list (0)' })).toBeInTheDocument();
    expect(api.last('POST /api/folders').body).toEqual({ name: 'Dream list' });
  });
  test('a blank name is refused without a request', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/bookmarks': list([]), 'GET /api/folders': folders([], 0) });
    renderApp('/library');
    await userEvent.click(await screen.findByRole('button', { name: 'Create folder' }));
    expect(screen.getByText('Give the folder a name')).toBeInTheDocument();
    expect(api.count('POST /api/folders')).toBe(0);
  });
  test('a duplicate name shows the server message', async () => {
    mockApi({ ...loggedIn(), 'GET /api/bookmarks': list([]), 'GET /api/folders': folders([], 0), 'POST /api/folders': apiError(409, 'FOLDER_EXISTS', 'You already have a folder with that name') });
    renderApp('/library');
    await userEvent.type(await screen.findByLabelText('New folder name'), 'Same');
    await userEvent.click(screen.getByRole('button', { name: 'Create folder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already have a folder');
  });
  test('renaming sends the new name', async () => {
    const api = mockApi({
      ...loggedIn(), 'GET /api/folders': folders(), 'GET /api/bookmarks': list([saved()]),
      'GET /api/bookmarks?folderId=f1': list([]), 'PATCH /api/folders/f1': reply(200, { folder: {} }),
    });
    renderApp('/library?folder=f1');
    await userEvent.click(await screen.findByRole('button', { name: 'Rename folder' }));
    const box = screen.getByLabelText('Folder name');
    await userEvent.clear(box);
    await userEvent.type(box, 'Product cos');
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(api.last('PATCH /api/folders/f1').body).toEqual({ name: 'Product cos' });
  });
  test('deleting a folder explains that posts are kept, asks first, then returns to All saved', async () => {
    const api = mockApi({
      ...loggedIn(), 'GET /api/folders': [folders(), folders([], 1)], 'GET /api/bookmarks': list([saved()]),
      'GET /api/bookmarks?folderId=f1': list([]), 'DELETE /api/folders/f1': reply(200, { movedToUnsorted: 1, mergedDuplicates: 0 }),
    });
    renderApp('/library?folder=f1');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete folder' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText(/move to Unsorted/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.count('DELETE /api/folders/f1')).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Delete folder' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete the folder' }));
    expect(await screen.findByRole('heading', { name: 'All saved posts' })).toBeInTheDocument();
    expect(api.count('DELETE /api/folders/f1')).toBe(1);
  });
});

describe('helpful, save and report on a post', () => {
  const open = (post = postDetail(), extra = {}) =>
    mockApi({ ...loggedIn(), 'GET /api/posts/p1': reply(200, { post }), 'GET /api/posts/p1/comments': reply(200, emptyComments), 'GET /api/folders': folders(), ...extra });

  test('helpful toggles on and off with the count from the server', async () => {
    const api = open(postDetail({ helpfulCount: 4 }), {
      'PUT /api/posts/p1/helpful': reply(200, { postId: 'p1', isHelpful: true, helpfulCount: 5 }),
      'DELETE /api/posts/p1/helpful': reply(200, { postId: 'p1', isHelpful: false, helpfulCount: 4 }),
    });
    renderApp('/posts/p1');
    const btn = await screen.findByRole('button', { name: 'Mark as helpful · 4' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(btn);
    expect(await screen.findByRole('button', { name: 'Marked helpful · 5' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Marked helpful · 5' }));
    expect(await screen.findByRole('button', { name: 'Mark as helpful · 4' })).toBeInTheDocument();
    expect(api.count('PUT /api/posts/p1/helpful')).toBe(1);
    expect(api.count('DELETE /api/posts/p1/helpful')).toBe(1);
  });
  test('a post you already marked opens marked', async () => {
    open(postDetail({ isHelpful: true }));
    renderApp('/posts/p1');
    expect(await screen.findByRole('button', { name: 'Marked helpful · 4' })).toHaveAttribute('aria-pressed', 'true');
  });
  test('saving goes to Unsorted by default and shows where it is saved', async () => {
    const api = open(postDetail(), { 'PUT /api/posts/p1/bookmark': reply(201, { bookmark: { id: 'b1', postId: 'p1', folderId: null } }) });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Save post' }));
    expect(await screen.findByText(/Saved in Unsorted/)).toBeInTheDocument();
    expect(api.last('PUT /api/posts/p1/bookmark').body).toEqual({});
  });
  test('saving into a chosen folder sends its id', async () => {
    const api = open(postDetail(), { 'PUT /api/posts/p1/bookmark': reply(201, { bookmark: { id: 'b1', postId: 'p1', folderId: 'f1' } }) });
    renderApp('/posts/p1');
    await screen.findByRole('option', { name: 'Product companies' }); // the folder list arrives after the page
    await userEvent.selectOptions(screen.getByLabelText('Save to'), 'f1');
    await userEvent.click(screen.getByRole('button', { name: 'Save post' }));
    expect(await screen.findByText(/Saved in Product companies/)).toBeInTheDocument();
    expect(api.last('PUT /api/posts/p1/bookmark').body).toEqual({ folderId: 'f1' });
  });
  test('saving the same place twice shows one entry', async () => {
    open(postDetail({ myBookmarks: [{ id: 'b1', folderId: null }] }), { 'PUT /api/posts/p1/bookmark': reply(200, { bookmark: { id: 'b1', postId: 'p1', folderId: null } }) });
    renderApp('/posts/p1');
    await screen.findByText(/Saved in Unsorted/);
    await userEvent.click(screen.getByRole('button', { name: 'Save post' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getAllByText(/Saved in Unsorted/)).toHaveLength(1);
  });
  test('Remove takes it out of the library', async () => {
    const api = open(postDetail({ myBookmarks: [{ id: 'b1', folderId: 'f1' }] }), { 'DELETE /api/bookmarks/b1': reply(204) });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove from Product companies' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/Saved in/)).toBeNull();
    expect(api.count('DELETE /api/bookmarks/b1')).toBe(1);
  });
  test('a failed helpful vote keeps the old state and says why', async () => {
    open(postDetail(), { 'PUT /api/posts/p1/helpful': apiError(403, 'FORBIDDEN', 'You cannot mark your own post helpful') });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as helpful · 4' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('own post');
    expect(screen.getByRole('button', { name: 'Mark as helpful · 4' })).toHaveAttribute('aria-pressed', 'false');
  });
  test('folders failing to load still lets you save to Unsorted', async () => {
    open(postDetail(), { 'GET /api/folders': apiError(500, 'INTERNAL_ERROR', 'x'), 'PUT /api/posts/p1/bookmark': reply(201, { bookmark: { id: 'b1', postId: 'p1', folderId: null } }) });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Save post' }));
    expect(await screen.findByText(/Saved in Unsorted/)).toBeInTheDocument();
  });
  test('reporting a post sends the reason; your own post has no report button', async () => {
    const api = open(postDetail(), { 'POST /api/posts/p1/report': reply(201, { report: { id: 'r1' } }) });
    renderApp('/posts/p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Report this post' }));
    await userEvent.selectOptions(screen.getByLabelText('What is wrong?'), 'misleading');
    await userEvent.type(screen.getByLabelText('Details (optional)'), 'The package looks made up');
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/A moderator will look at it/)).toBeInTheDocument();
    expect(api.last('POST /api/posts/p1/report').body).toEqual({ reason: 'misleading', detail: 'The package looks made up' });
  });
  test('no report button on your own post', async () => {
    open(postDetail({ isMine: true }));
    renderApp('/posts/p1');
    await screen.findByRole('button', { name: /Mark as helpful/ });
    expect(screen.queryByRole('button', { name: 'Report this post' })).toBeNull();
  });
});
