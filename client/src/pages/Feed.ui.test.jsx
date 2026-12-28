import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, loggedIn, postCard, feedPage, emptyFeed } from '../test/helpers.jsx';

const home = (routes = {}) => ({ ...loggedIn(), 'GET /api/posts': reply(200, feedPage([postCard()])), ...routes });
const heading = (name) => screen.findByRole('heading', { name });
const paths = (api) => api.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/api/posts')).map((c) => c.path);

describe('the feed', () => {
  test('asks for the plain list first (no empty parameters) and shows each post as a card', async () => {
    const api = mockApi(home());
    renderApp('/');
    expect(await screen.findByRole('link', { name: /TCS/ })).toHaveAttribute('href', '/posts/p1');
    expect(paths(api)).toEqual(['/api/posts']);
    const card = screen.getByRole('article');
    for (const text of [/Ninja/, 'Selected', /2025 · On campus · Easy difficulty · 3.36 LPA/, 'Three stages: aptitude, technical and HR.', /2 rounds: Aptitude, Technical interview/, /Ravi Kumar · batch of 2026/, /4 found helpful · 2 comments/]) {
      expect(within(card).getByText(text)).toBeInTheDocument();
    }
    expect(screen.getByText('1 post')).toBeInTheDocument();
  });
  test('anonymous posts show no name; your own anonymous post says so', async () => {
    mockApi(home({ 'GET /api/posts': reply(200, feedPage([postCard({ id: 'a', isAnonymous: true, author: null }), postCard({ id: 'b', company: 'Wipro', isAnonymous: true, author: null, isMine: true })])) }));
    renderApp('/');
    await screen.findByRole('link', { name: /Wipro/ });
    expect(screen.getByText(/^Anonymous · /)).toBeInTheDocument();
    expect(screen.getByText(/^You \(posted anonymously\) · /)).toBeInTheDocument();
    expect(screen.queryByText(/Ravi/)).toBeNull();
  });
  test('topics link to a filtered feed', async () => {
    mockApi(home());
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'dbms' })).toHaveAttribute('href', '/?topic=dbms');
  });
  test('text from students is shown as text, not markup', async () => {
    mockApi(home({ 'GET /api/posts': reply(200, feedPage([postCard({ summary: '<img src=x onerror=alert(1)> hello' })])) }));
    const { container } = renderApp('/');
    await screen.findByText(/hello/);
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('searching and filtering', () => {
  test('a search is sent as ?q=..., and the filters add to it', async () => {
    const api = mockApi(home({
      'GET /api/posts?q=linked+list': reply(200, feedPage([postCard({ company: 'Infosys' })])),
      'GET /api/posts?q=linked+list&outcome=selected': reply(200, feedPage([postCard({ company: 'Zoho' })])),
    }));
    renderApp('/');
    await screen.findByRole('link', { name: /TCS/ });
    await userEvent.type(screen.getByLabelText('Search'), '  linked list ');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByRole('link', { name: /Infosys/ })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Outcome'), 'selected');
    expect(await screen.findByRole('link', { name: /Zoho/ })).toBeInTheDocument();
    expect(paths(api)).toEqual(['/api/posts', '/api/posts?q=linked+list', '/api/posts?q=linked+list&outcome=selected']);
    expect(screen.getByText('1 post match your filters')).toBeInTheDocument();
  });
  test('every dropdown filter is sent under the name the server expects', async () => {
    const api = mockApi(home({
      'GET /api/posts?outcome=rejected': reply(200, feedPage([])),
      'GET /api/posts?outcome=rejected&difficulty=hard': reply(200, feedPage([])),
      'GET /api/posts?outcome=rejected&difficulty=hard&drive=off_campus': reply(200, feedPage([])),
      'GET /api/posts?outcome=rejected&difficulty=hard&drive=off_campus&roundType=coding': reply(200, feedPage([])),
      'GET /api/posts?outcome=rejected&difficulty=hard&drive=off_campus&roundType=coding&year=2024': reply(200, feedPage([])),
      'GET /api/posts?outcome=rejected&difficulty=hard&drive=off_campus&roundType=coding&year=2024&sort=helpful': reply(200, feedPage([])),
    }));
    renderApp('/');
    await screen.findByRole('link', { name: /TCS/ });
    for (const [label, value] of [['Outcome', 'rejected'], ['Difficulty', 'hard'], ['Drive', 'off_campus'], ['Round type', 'coding'], ['Year', '2024'], ['Sort by', 'helpful']]) {
      await userEvent.selectOptions(screen.getByLabelText(label), value);
      await screen.findByText(/0 posts match your filters/);
    }
    expect(paths(api).at(-1)).toBe('/api/posts?outcome=rejected&difficulty=hard&drive=off_campus&roundType=coding&year=2024&sort=helpful');
  });
  test('company and topic come from their own boxes', async () => {
    const api = mockApi(home({ 'GET /api/posts?company=TCS+Digital&topic=dbms': reply(200, feedPage([])) }));
    renderApp('/');
    await screen.findByRole('link', { name: /TCS/ });
    await userEvent.type(screen.getByLabelText('Company'), 'TCS Digital');
    await userEvent.type(screen.getByLabelText('Topic'), 'dbms');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText(/0 posts match/);
    expect(paths(api).at(-1)).toBe('/api/posts?company=TCS+Digital&topic=dbms');
  });
  test('a link with filters in it opens already filtered, and the boxes show them', async () => {
    const api = mockApi(home({ 'GET /api/posts?company=TCS&outcome=selected&page=2': reply(200, feedPage([postCard()], { page: 2 })) }));
    renderApp('/?company=TCS&outcome=selected&page=2');
    await screen.findByRole('link', { name: /TCS/ });
    expect(paths(api)).toEqual(['/api/posts?company=TCS&outcome=selected&page=2']);
    expect(screen.getByLabelText('Company')).toHaveValue('TCS');
    expect(screen.getByLabelText('Outcome')).toHaveValue('selected');
  });
  test('a nonsense page number falls back to page 1', async () => {
    const api = mockApi(home());
    renderApp('/?page=abc');
    await screen.findByRole('link', { name: /TCS/ });
    expect(paths(api)).toEqual(['/api/posts']);
  });
  test('"Clear all filters" returns to the plain list; it is hidden when nothing is filtered', async () => {
    const api = mockApi(home({ 'GET /api/posts?outcome=selected': reply(200, feedPage([])) }));
    renderApp('/');
    await screen.findByRole('link', { name: /TCS/ });
    expect(screen.queryByRole('button', { name: 'Clear all filters' })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Outcome'), 'selected');
    await userEvent.click(await screen.findByRole('button', { name: 'Clear all filters' }));
    await screen.findByRole('link', { name: /TCS/ });
    expect(paths(api).at(-1)).toBe('/api/posts');
  });
});

describe('pages', () => {
  const two = { 'GET /api/posts': reply(200, feedPage([postCard()], { total: 30, hasNext: true })) };
  test('Next and Previous move through pages; the buttons stop at the ends', async () => {
    const api = mockApi(home({ ...two, 'GET /api/posts?page=2': reply(200, feedPage([postCard({ company: 'Wipro' })], { page: 2, total: 30, hasNext: false })) }));
    renderApp('/');
    await screen.findByRole('link', { name: /TCS/ });
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('link', { name: /Wipro/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByText('Page 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await screen.findByRole('link', { name: /TCS/ });
    expect(paths(api)).toEqual(['/api/posts', '/api/posts?page=2', '/api/posts']);
  });
  test('changing a filter on page 2 starts again from page 1', async () => {
    const api = mockApi(home({ 'GET /api/posts?page=2': reply(200, feedPage([postCard()], { page: 2, total: 30 })), 'GET /api/posts?outcome=selected': reply(200, feedPage([])) }));
    renderApp('/?page=2');
    await screen.findByRole('link', { name: /TCS/ });
    await userEvent.selectOptions(screen.getByLabelText('Outcome'), 'selected');
    await screen.findByText(/0 posts match/);
    expect(paths(api).at(-1)).toBe('/api/posts?outcome=selected');
  });
  test('a single page shows no pager', async () => {
    mockApi(home());
    renderApp('/');
    await screen.findByRole('link', { name: /TCS/ });
    expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();
  });
});

describe('empty, error and slow responses', () => {
  test('an empty site invites the first post; an empty search says nothing matches; an empty "My posts" says so', async () => {
    mockApi(home({ 'GET /api/posts': reply(200, emptyFeed), 'GET /api/posts?outcome=hard': reply(200, emptyFeed), 'GET /api/posts/mine': reply(200, emptyFeed) }));
    const first = renderApp('/');
    expect(await heading('No experiences yet')).toBeInTheDocument();
    first.unmount();
    mockApi(home({ 'GET /api/posts?outcome=selected': reply(200, emptyFeed) }));
    const second = renderApp('/?outcome=selected');
    expect(await heading('Nothing matches')).toBeInTheDocument();
    second.unmount();
    mockApi(home({ 'GET /api/posts/mine': reply(200, emptyFeed) }));
    renderApp('/my-posts');
    expect(await heading("You haven't written a post yet")).toBeInTheDocument();
  });
  test('"My posts" reads from the personal list', async () => {
    const api = mockApi(home({ 'GET /api/posts/mine': reply(200, feedPage([postCard({ company: 'Mine Co', isMine: true })])) }));
    renderApp('/my-posts');
    expect(await heading('My posts')).toBeInTheDocument();
    await screen.findByRole('link', { name: /Mine Co/ });
    expect(paths(api)).toEqual(['/api/posts/mine']);
  });
  test('a failed load shows the message with Try again, and retrying recovers', async () => {
    const api = mockApi(home({ 'GET /api/posts': [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), reply(200, feedPage([postCard()]))] }));
    renderApp('/');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /TCS/ })).toBeInTheDocument();
    expect(paths(api)).toEqual(['/api/posts', '/api/posts']);
  });
  test('a rejected query shows the server message', async () => {
    mockApi(home({ 'GET /api/posts?year=2099': apiError(400, 'VALIDATION_ERROR', 'Invalid input') }));
    renderApp('/?year=2099');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid input');
  });
  test('an older, slower answer never overwrites a newer one', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    mockApi(home({
      'GET /api/posts': async () => (await gate, reply(200, feedPage([postCard({ company: 'OldCo' })]))),
      'GET /api/posts?outcome=selected': reply(200, feedPage([postCard({ company: 'NewCo' })])),
    }));
    renderApp('/');
    await userEvent.selectOptions(await screen.findByLabelText('Outcome'), 'selected');
    expect(await screen.findByRole('link', { name: /NewCo/ })).toBeInTheDocument();
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('link', { name: /OldCo/ })).toBeNull();
    expect(screen.getByRole('link', { name: /NewCo/ })).toBeInTheDocument();
  });
  test('the old list stays visible (dimmed) while a new filter loads', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    mockApi(home({ 'GET /api/posts?outcome=selected': async () => (await gate, reply(200, feedPage([]))) }));
    const { container } = renderApp('/');
    await screen.findByRole('link', { name: /TCS/ });
    await userEvent.selectOptions(screen.getByLabelText('Outcome'), 'selected');
    expect(screen.getByRole('link', { name: /TCS/ })).toBeInTheDocument();
    expect(container.querySelector('.post-list.stale')).not.toBeNull();
    release();
    await screen.findByText(/0 posts match/);
  });
});

describe('navigation', () => {
  test('the header links and the write button lead to the right pages', async () => {
    mockApi(home());
    renderApp('/');
    await screen.findByRole('link', { name: /TCS/ });
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Experiences' })).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: 'My posts' })).toHaveAttribute('href', '/my-posts');
    expect(screen.getByRole('link', { name: 'Write a post' })).toHaveAttribute('href', '/posts/new');
  });
  test('the notice passed from another page (a deleted post) is shown once', async () => {
    mockApi(home());
    renderApp('/', { state: { notice: 'The post was removed.' } });
    expect(await screen.findByText('The post was removed.')).toBeInTheDocument();
  });
  test('the feed needs a login', async () => {
    mockApi({ 'GET /api/auth/me': apiError(401, 'UNAUTHORIZED', 'x'), 'POST /api/auth/refresh': apiError(401, 'SESSION_EXPIRED', 'x') });
    renderApp('/my-posts');
    expect(await heading('Log in')).toBeInTheDocument();
  });
});
