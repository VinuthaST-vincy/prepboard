import { describe, test, expect } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, loggedIn } from '../test/helpers.jsx';

const hub = (over = {}) => ({ slug: 'tcs', name: 'TCS', posts: 12, selected: 5, latestYear: 2025, isMerged: false, aliases: [], ...over });
const page = (items, over = {}) => reply(200, { items, page: 1, limit: 20, total: items.length, hasNext: false, ...over });

describe('companies', () => {
  test('lists each company with its counts and a link to its page', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies': page([hub(), hub({ slug: 'infosys', name: 'Infosys', posts: 1, selected: 0, latestYear: null, aliases: ['Infosys Ltd'] })]) });
    renderApp('/companies');
    expect(await screen.findByRole('link', { name: 'TCS' })).toHaveAttribute('href', '/companies/tcs');
    expect(screen.getByText('12 experiences · 5 selected · latest 2025')).toBeInTheDocument();
    expect(screen.getByText('1 experience · 0 selected')).toBeInTheDocument();
    expect(screen.getByText('Also written as: Infosys Ltd')).toBeInTheDocument();
  });
  test('searching and ordering are sent to the server and kept in the address', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/companies': page([hub()]), 'GET /api/companies?q=tcs': page([hub()]), 'GET /api/companies?q=tcs&sort=name': page([hub()]) });
    renderApp('/companies');
    await userEvent.type(await screen.findByLabelText('Search companies'), '  tcs ');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByRole('link', { name: 'TCS' });
    await userEvent.selectOptions(screen.getByLabelText('Order'), 'name');
    await screen.findByRole('link', { name: 'TCS' });
    expect(api.count('GET /api/companies?q=tcs')).toBe(1);
    expect(api.count('GET /api/companies?q=tcs&sort=name')).toBe(1);
  });
  test('searching from page 2 goes back to page 1', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/companies?page=2': page([hub()], { page: 2 }), 'GET /api/companies?q=tcs': page([hub()]) });
    renderApp('/companies?page=2');
    await userEvent.type(await screen.findByLabelText('Search companies'), 'tcs');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByRole('link', { name: 'TCS' });
    expect(api.count('GET /api/companies?q=tcs')).toBe(1);
  });
  test('no match and nothing-yet are worded differently', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies': page([]), 'GET /api/companies?q=zzz': page([]) });
    renderApp('/companies');
    expect(await screen.findByText('No experiences have been shared yet.')).toBeInTheDocument();
  });
  test('a search with no match names what was searched', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies?q=zzz': page([]) });
    renderApp('/companies?q=zzz');
    expect(await screen.findByText('No company matches “zzz”.')).toBeInTheDocument();
  });
  test('Try again after a failure', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies': [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), page([hub()])] });
    renderApp('/companies');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'TCS' })).toBeInTheDocument();
  });
  test('the next page is asked for by number', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/companies': page([hub()], { hasNext: true }), 'GET /api/companies?page=2': page([hub({ slug: 'wipro', name: 'Wipro' })], { page: 2 }) });
    renderApp('/companies');
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('link', { name: 'Wipro' })).toBeInTheDocument();
    expect(api.count('GET /api/companies?page=2')).toBe(1);
  });
});

const stats = (over = {}) => ({
  postCount: 12, outcomes: { selected: 5, rejected: 4, waitlisted: 1, not_disclosed: 0 }, selectionRate: 50, difficulty: { easy: 2, medium: 8, hard: 2 },
  drives: { on_campus: 12, off_campus: 0, pool_campus: 0 }, avgCtcLpa: 3.4, years: [2025, 2024], roundTypes: [{ type: 'technical', count: 11 }, { type: 'hr', count: 9 }],
  topTopics: [{ topic: 'sql', count: 7 }], frequentQuestions: [{ text: 'Explain normalisation', count: 4, lastYear: 2025, companies: [], topics: [], postIds: ['p1'] }], ...over,
});
const hubPage = (over = {}) => reply(200, { company: { slug: 'tcs', name: 'TCS', aliases: [], isMerged: false }, stats: stats(), truncated: false, ...over });

describe('a company page', () => {
  test('shows the numbers, what was asked, and links into the feed and the question bank', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies/tcs': hubPage() });
    renderApp('/companies/tcs');
    expect(await screen.findByRole('heading', { name: 'TCS' })).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('3.4 LPA')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Difficulty')).getByText(/Medium:/)).toBeInTheDocument();
    expect(within(screen.getByLabelText('Rounds seen')).getByText(/Technical interview:/)).toBeInTheDocument();
    expect(within(screen.getByLabelText('Results')).queryByText(/Prefer not to say/)).toBeNull(); // zero rows are not shown
    expect(screen.getByText('Explain normalisation')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Read all experiences' })).toHaveAttribute('href', '/?company=TCS');
    expect(screen.getByRole('link', { name: 'Question bank for TCS' })).toHaveAttribute('href', '/questions?company=TCS');
    expect(screen.getByRole('link', { name: 'sql (7)' })).toHaveAttribute('href', '/?company=TCS&topic=sql');
  });
  test('a name with spaces is encoded in the links', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies/tata-elxsi': hubPage({ company: { slug: 'tata-elxsi', name: 'Tata Elxsi', aliases: ['Tata Elxsi Ltd'], isMerged: true } }) });
    renderApp('/companies/tata-elxsi');
    expect(await screen.findByRole('link', { name: 'Read all experiences' })).toHaveAttribute('href', '/?company=Tata%20Elxsi');
    expect(screen.getByText('Also written as: Tata Elxsi Ltd')).toBeInTheDocument();
  });
  test('without results or packages, no percentage or average is invented', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies/tcs': hubPage({ stats: stats({ selectionRate: null, avgCtcLpa: null, frequentQuestions: [], topTopics: [] }) }) });
    renderApp('/companies/tcs');
    await screen.findByRole('heading', { name: 'TCS' });
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.queryByText(/average package/)).toBeNull();
    expect(screen.getByText(/No question has been reported by two different students yet/)).toBeInTheDocument();
  });
  test('says when only recent posts were counted', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies/tcs': hubPage({ truncated: true }) });
    renderApp('/companies/tcs');
    expect(await screen.findByText('Statistics use the most recent posts only.')).toBeInTheDocument();
  });
  test('an unknown company says so', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies/nope': apiError(404, 'NOT_FOUND', 'Company not found') });
    renderApp('/companies/nope');
    expect(await screen.findByRole('heading', { name: 'Company not found' })).toBeInTheDocument();
  });
  test('a server error offers Try again', async () => {
    mockApi({ ...loggedIn(), 'GET /api/companies/tcs': [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), hubPage()] });
    renderApp('/companies/tcs');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'TCS' })).toBeInTheDocument();
  });
});

const q = (over = {}) => ({ id: 'q1', text: 'What is a primary key?', topics: ['dbms'], roundType: 'technical', roundId: 'r1', postId: 'p1', company: 'TCS', companySlug: 'tcs', year: 2025, outcome: 'selected', difficulty: 'easy', createdAt: '2026-01-10T10:00:00.000Z', ...over });
const qpage = (items, over = {}) => reply(200, { items, page: 1, limit: 20, total: items.length, hasNext: false, ...over });

describe('the question bank', () => {
  test('lists questions with where they came from and a link to the post', async () => {
    mockApi({ ...loggedIn(), 'GET /api/questions': qpage([q()]) });
    renderApp('/questions');
    expect(await screen.findByText('What is a primary key?')).toBeInTheDocument();
    expect(screen.getByText(/TCS · Technical interview · 2025/)).toBeInTheDocument();
    expect(screen.getByText('Topics: dbms')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Read the full experience' })).toHaveAttribute('href', '/posts/p1');
  });
  test('filters in the address are sent to the server', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/questions?company=TCS&roundType=hr': qpage([q()]) });
    renderApp('/questions?company=TCS&roundType=hr');
    await screen.findByText('What is a primary key?');
    expect(screen.getByLabelText('Company')).toHaveValue('TCS');
    expect(screen.getByLabelText('Round')).toHaveValue('hr');
    expect(api.count('GET /api/questions?company=TCS&roundType=hr')).toBe(1);
  });
  test('Apply filters puts them in the address and asks again; blanks are left out', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/questions': qpage([q()]), 'GET /api/questions?q=join&company=Infosys&year=2024': qpage([q({ text: 'Explain joins' })]) });
    renderApp('/questions');
    await userEvent.type(await screen.findByLabelText('Search the questions'), 'join');
    await userEvent.type(screen.getByLabelText('Company'), ' Infosys ');
    await userEvent.type(screen.getByLabelText('Year'), '2024');
    await userEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(await screen.findByText('Explain joins')).toBeInTheDocument();
    expect(api.count('GET /api/questions?q=join&company=Infosys&year=2024')).toBe(1);
  });
  test('"Asked most often" uses the frequent list and drops the text search', async () => {
    const api = mockApi({
      ...loggedIn(), 'GET /api/questions': qpage([q()]),
      'GET /api/questions/frequent': reply(200, { items: [{ text: 'Explain normalisation', count: 4, lastYear: 2025, companies: [{ slug: 'tcs', name: 'TCS', count: 3 }], topics: ['dbms'], postIds: ['p7', 'p8'] }], scanned: 30, truncated: false }),
    });
    renderApp('/questions');
    await userEvent.click(await screen.findByRole('button', { name: 'Asked most often' }));
    expect(await screen.findByText('Explain normalisation')).toBeInTheDocument();
    expect(screen.getByText(/Asked in 4 posts · last in 2025 · TCS/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See one example' })).toHaveAttribute('href', '/posts/p7');
    expect(screen.queryByLabelText('Search the questions')).toBeNull();
    expect(api.count('GET /api/questions/frequent')).toBe(1);
  });
  test('applying filters in the frequent view stays in the frequent view', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/questions/frequent': reply(200, { items: [], scanned: 0, truncated: false }), 'GET /api/questions/frequent?company=TCS': reply(200, { items: [], scanned: 0, truncated: false }) });
    renderApp('/questions?view=frequent');
    await userEvent.type(await screen.findByLabelText('Company'), 'TCS');
    await userEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(api.count('GET /api/questions/frequent?company=TCS')).toBe(1));
    expect(screen.getByRole('button', { name: 'Asked most often' })).toHaveAttribute('aria-pressed', 'true');
  });
  test('switching views keeps the filters except the text search', async () => {
    const api = mockApi({
      ...loggedIn(), 'GET /api/questions?q=join&company=TCS': qpage([q()]),
      'GET /api/questions/frequent?company=TCS': reply(200, { items: [], scanned: 0, truncated: false }), 'GET /api/questions?company=TCS': qpage([q()]),
    });
    renderApp('/questions?q=join&company=TCS');
    await userEvent.click(await screen.findByRole('button', { name: 'Asked most often' }));
    await waitFor(() => expect(api.count('GET /api/questions/frequent?company=TCS')).toBe(1));
    await userEvent.click(screen.getByRole('button', { name: 'All questions' }));
    await waitFor(() => expect(api.count('GET /api/questions?company=TCS')).toBe(1));
  });
  test('the frequent list is asked without a text search or page number', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/questions/frequent': reply(200, { items: [], scanned: 0, truncated: false }) });
    renderApp('/questions?view=frequent&q=join&page=3');
    await screen.findByText(/reported by two different students/);
    expect(api.count('GET /api/questions/frequent')).toBe(1);
  });
  test('an empty frequent list explains why', async () => {
    mockApi({ ...loggedIn(), 'GET /api/questions/frequent': reply(200, { items: [], scanned: 3, truncated: false }) });
    renderApp('/questions?view=frequent');
    expect(await screen.findByText(/reported by two different students/)).toBeInTheDocument();
  });
  test('says when only recent posts were checked', async () => {
    mockApi({ ...loggedIn(), 'GET /api/questions/frequent': reply(200, { items: [{ text: 'X?', count: 2, lastYear: null, companies: [], topics: [], postIds: ['p1'] }], scanned: 5000, truncated: true }) });
    renderApp('/questions?view=frequent');
    expect(await screen.findByText('Only the most recent posts were checked.')).toBeInTheDocument();
  });
  test('no match, error and paging', async () => {
    const api = mockApi({ ...loggedIn(), 'GET /api/questions': [apiError(500, 'INTERNAL_ERROR', 'Something went wrong'), qpage([q()], { hasNext: true })], 'GET /api/questions?page=2': qpage([q({ id: 'q2', text: 'Second page question' })], { page: 2 }) });
    renderApp('/questions');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Second page question')).toBeInTheDocument();
    expect(api.count('GET /api/questions?page=2')).toBe(1);
  });
  test('an empty result says so', async () => {
    mockApi({ ...loggedIn(), 'GET /api/questions': qpage([]) });
    renderApp('/questions');
    expect(await screen.findByText('No questions match these filters.')).toBeInTheDocument();
  });
});
