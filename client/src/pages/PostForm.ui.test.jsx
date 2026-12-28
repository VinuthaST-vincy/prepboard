import { describe, test, expect } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, loggedIn, postDetail, postExtras } from '../test/helpers.jsx';

const heading = (name) => screen.findByRole('heading', { name });
const setValue = (label, value, index = 0) => fireEvent.change(screen.getAllByLabelText(label)[index], { target: { value } });
const submit = (name) => userEvent.click(screen.getByRole('button', { name }));
const created = reply(201, { post: postDetail({ id: 'new1', isMine: true }) });
const base = (extra = {}) => mockApi({ ...loggedIn(), ...postExtras('new1'), 'GET /api/posts/new1': reply(200, { post: postDetail({ id: 'new1', isMine: true }) }), ...extra });

async function fillValid({ description = 'Two technical interviews back to back.' } = {}) {
  await heading('Share your interview experience');
  setValue('Company', ' TCS Digital ');
  setValue('Role', 'Digital Associate');
  setValue('Outcome', 'selected');
  setValue('Overall difficulty', 'medium');
  setValue('Summary', 'A written summary of at least twenty characters.');
  setValue('What happened in this round', description);
}

describe('writing a new post', () => {
  test('a valid form sends exactly the right body and opens the new post', async () => {
    const api = base({ 'POST /api/posts': created });
    renderApp('/posts/new');
    await fillValid();
    await submit('Publish post');
    expect(await screen.findByRole('heading', { name: /TCS/ })).toBeInTheDocument();
    const body = api.last('POST /api/posts').body;
    expect(body).toEqual({
      company: 'TCS Digital', role: 'Digital Associate', year: new Date().getFullYear(), outcome: 'selected', difficulty: 'medium', isAnonymous: false,
      summary: 'A written summary of at least twenty characters.',
      rounds: [{ type: 'technical', description: 'Two technical interviews back to back.' }],
    });
    expect(api.last('POST /api/posts').headers['X-Requested-With']).toBe('prepboard');
  });
  test('an empty form is refused on the page: every problem is named and nothing is sent', async () => {
    const api = base();
    renderApp('/posts/new');
    await heading('Share your interview experience');
    await submit('Publish post');
    for (const msg of ['Enter the company name', 'Enter the role you interviewed for', 'Choose the outcome', 'Choose the overall difficulty', 'Write at least 20 characters', 'Describe the round (10+ characters) or add a question']) {
      expect(screen.getByText(msg), msg).toBeInTheDocument();
    }
    expect(api.count('POST /api/posts')).toBe(0);
  });
  test('the first problem field receives keyboard focus', async () => {
    base();
    renderApp('/posts/new');
    await heading('Share your interview experience');
    await submit('Publish post');
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.getByLabelText('Company')).toHaveFocus();
    expect(screen.getByLabelText('Company')).toHaveAttribute('aria-invalid', 'true');
  });
  test('a question can stand in for a description; blank question rows are ignored; topics become clean tags', async () => {
    const api = base({ 'POST /api/posts': created });
    renderApp('/posts/new');
    await fillValid({ description: '' });
    await userEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    setValue('Question 1', 'Reverse a linked list');
    setValue('Topics for question 1', 'DSA, Linked  List, dsa');
    setValue('Question 3', 'What is ACID?');
    await submit('Publish post');
    await screen.findByRole('heading', { name: /TCS/ });
    expect(api.last('POST /api/posts').body.rounds).toEqual([
      { type: 'technical', questions: [{ text: 'Reverse a linked list', topics: ['dsa', 'linked list'] }, { text: 'What is ACID?' }] },
    ]);
  });
  test('optional fields are sent only when filled, with the right types', async () => {
    const api = base({ 'POST /api/posts': created });
    renderApp('/posts/new');
    await fillValid();
    setValue('Type of drive (optional)', 'on_campus');
    setValue('Package in LPA (optional)', '7.5');
    setValue('Overall tips (optional)', ' Revise SQL ');
    setValue('Duration in minutes (optional)', '45');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Post anonymously' }));
    await submit('Publish post');
    await screen.findByRole('heading', { name: /TCS/ });
    const b = api.last('POST /api/posts').body;
    expect(b).toMatchObject({ drive: 'on_campus', ctcLpa: 7.5, overallTips: 'Revise SQL', isAnonymous: true });
    expect(b.rounds[0].durationMin).toBe(45);
  });
  test('the anonymous option explains that moderators can still see the author', async () => {
    base();
    renderApp('/posts/new');
    await heading('Share your interview experience');
    expect(screen.getByText(/Moderators can still see who wrote it/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Post anonymously' })).not.toBeChecked();
  });
});

describe('rounds', () => {
  test('rounds can be added, reordered and removed; the order sent is the order shown', async () => {
    const api = base({ 'POST /api/posts': created });
    renderApp('/posts/new');
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Add another round' }));
    setValue('What happened in this round', 'The HR conversation about relocation.', 1);
    setValue('Type', 'hr', 1);
    await userEvent.click(screen.getByRole('button', { name: 'Move round 2 up' }));
    await submit('Publish post');
    await screen.findByRole('heading', { name: /TCS/ });
    expect(api.last('POST /api/posts').body.rounds.map((r) => r.type)).toEqual(['hr', 'technical']);
  });
  test('the first round cannot move up, the last cannot move down, a lone round cannot be removed', async () => {
    base();
    renderApp('/posts/new');
    await heading('Share your interview experience');
    expect(screen.getByRole('button', { name: 'Remove round 1' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Add another round' }));
    expect(screen.getByRole('button', { name: 'Move round 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move round 2 down' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Remove round 2' }));
    expect(screen.queryByText('Round 2')).toBeNull();
  });
  test('"Add another round" stops at 10', async () => {
    base();
    renderApp('/posts/new');
    await heading('Share your interview experience');
    for (let i = 0; i < 9; i += 1) await userEvent.click(screen.getByRole('button', { name: 'Add another round' }));
    expect(screen.getAllByText(/^Round \d+$/)).toHaveLength(10);
    expect(screen.getByRole('button', { name: 'Add another round' })).toBeDisabled();
  });
  test('removing a middle question keeps the others and their text', async () => {
    base();
    renderApp('/posts/new');
    await heading('Share your interview experience');
    for (let i = 0; i < 3; i += 1) await userEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    setValue('Question 1', 'first');
    setValue('Question 2', 'second');
    setValue('Question 3', 'third');
    await userEvent.click(screen.getByRole('button', { name: 'Remove question 2' }));
    expect(screen.getByLabelText('Question 1')).toHaveValue('first');
    expect(screen.getByLabelText('Question 2')).toHaveValue('third');
    expect(screen.queryByLabelText('Question 3')).toBeNull();
  });
  test('a round problem is shown on that round, not on the first one', async () => {
    base();
    renderApp('/posts/new');
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Add another round' }));
    setValue('Duration in minutes (optional)', '2', 1);
    await submit('Publish post');
    const second = screen.getByText('Round 2').closest('fieldset');
    expect(within(second).getByText('Enter whole minutes, between 5 and 600')).toBeInTheDocument();
    expect(within(screen.getByText('Round 1').closest('fieldset')).queryByText(/Enter whole minutes/)).toBeNull();
  });
});

describe('what the server says', () => {
  test('a field error from the server appears beside that field, and the typed values are kept', async () => {
    base({ 'POST /api/posts': apiError(400, 'VALIDATION_ERROR', 'Invalid input', [{ path: 'company', message: 'Company name must contain letters or numbers (a-z, 0-9)' }]) });
    renderApp('/posts/new');
    await fillValid();
    await submit('Publish post');
    expect(await screen.findByText('Please fix the highlighted fields.')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Company').closest('.field')).getByText(/must contain letters or numbers/)).toBeInTheDocument();
    expect(screen.getByLabelText('Role')).toHaveValue('Digital Associate');
    expect(screen.getByRole('button', { name: 'Publish post' })).toBeEnabled();
  });
  test('an error on a nested round field lands on that round and field', async () => {
    base({ 'POST /api/posts': apiError(400, 'VALIDATION_ERROR', 'Invalid input', [{ path: 'rounds.0.questions.0.topics.1', message: 'Topics use letters, numbers, spaces and + # . - (max 30 characters)' }]) });
    renderApp('/posts/new');
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    setValue('Question 1', 'A fine question');
    await submit('Publish post');
    const row = (await screen.findByLabelText('Topics for question 1')).closest('.field');
    expect(within(row).getByText(/Topics use letters/)).toBeInTheDocument();
  });
  test('a whole-round error from the server (no content) shows at the top of that round', async () => {
    base({ 'POST /api/posts': apiError(400, 'VALIDATION_ERROR', 'Invalid input', [{ path: 'rounds.0', message: 'Describe this round (10+ characters) or add at least one question' }]) });
    renderApp('/posts/new');
    await fillValid();
    await submit('Publish post');
    const round = (await screen.findByText(/Describe this round/)).closest('fieldset');
    expect(within(round).getByText('Round 1')).toBeInTheDocument();
  });
  test('a general failure (server down) shows its message and keeps the form', async () => {
    base({ 'POST /api/posts': apiError(500, 'INTERNAL_ERROR', 'Something went wrong') });
    renderApp('/posts/new');
    await fillValid();
    await submit('Publish post');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByLabelText('Company')).toHaveValue(' TCS Digital ');
  });
  test('a double click publishes once', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const api = base({ 'POST /api/posts': async () => (await gate, created) });
    renderApp('/posts/new');
    await fillValid();
    await userEvent.dblClick(screen.getByRole('button', { name: 'Publish post' }));
    release();
    await screen.findByRole('heading', { name: /TCS/ });
    expect(api.count('POST /api/posts')).toBe(1);
  });
});

describe('unsaved changes', () => {
  test('closing the tab with unsaved work asks first; an untouched form does not', async () => {
    base();
    renderApp('/posts/new');
    await heading('Share your interview experience');
    const untouched = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(untouched);
    expect(untouched.defaultPrevented).toBe(false);
    setValue('Company', 'TCS');
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });
});

describe('editing your post', () => {
  const mine = (over = {}) => postDetail({ isMine: true, drive: 'on_campus', ...over });
  const edit = (post = mine(), extra = {}) => mockApi({ ...loggedIn(), 'GET /api/posts/p1': reply(200, { post }), ...extra });

  test('the form opens filled with the post', async () => {
    edit();
    renderApp('/posts/p1/edit');
    await heading('Edit your post');
    expect(screen.getByLabelText('Company')).toHaveValue('TCS');
    expect(screen.getByLabelText('Outcome')).toHaveValue('selected');
    expect(screen.getByLabelText('Package in LPA (optional)')).toHaveValue('3.36');
    expect(screen.getAllByLabelText('What happened in this round')[0]).toHaveValue('Numerical and verbal sections.');
    expect(screen.getByLabelText('Topics for question 1')).toHaveValue('dbms');
  });
  test('saving sends the round ids (so each round keeps its Q&A) and only known fields', async () => {
    const api = edit(mine(), { 'PATCH /api/posts/p1': reply(200, { post: mine() }) });
    renderApp('/posts/p1/edit');
    await heading('Edit your post');
    setValue('Summary', 'A rewritten summary that is long enough.');
    await submit('Save changes');
    await screen.findByRole('heading', { name: /TCS/ });
    const body = api.last('PATCH /api/posts/p1').body;
    expect(body.rounds.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(body.summary).toBe('A rewritten summary that is long enough.');
    expect(Object.keys(body).sort()).toEqual(['company', 'ctcLpa', 'difficulty', 'drive', 'isAnonymous', 'outcome', 'overallTips', 'role', 'rounds', 'summary', 'year']);
  });
  test('clearing the package sends null, so an author can remove a figure', async () => {
    const api = edit(mine(), { 'PATCH /api/posts/p1': reply(200, { post: mine() }) });
    renderApp('/posts/p1/edit');
    await heading('Edit your post');
    setValue('Package in LPA (optional)', '');
    await submit('Save changes');
    await screen.findByRole('heading', { name: /TCS/ });
    expect(api.last('PATCH /api/posts/p1').body.ctcLpa).toBeNull();
  });
  test('a drive type that was set can be changed but there is no "not specified" choice', async () => {
    edit();
    renderApp('/posts/p1/edit');
    await heading('Edit your post');
    const drive = screen.getByLabelText('Type of drive (optional)');
    expect(within(drive).queryByRole('option', { name: 'Not specified' })).toBeNull();
    expect(drive).toHaveValue('on_campus');
  });
  test('someone else\'s post cannot be edited: you are sent to read it', async () => {
    edit(postDetail({ isMine: false }));
    renderApp('/posts/p1/edit');
    expect(await screen.findByRole('heading', { name: /TCS/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Edit your post' })).toBeNull();
  });
  test('a removed post cannot be edited either', async () => {
    edit(mine({ status: 'removed' }));
    renderApp('/posts/p1/edit');
    expect(await screen.findByRole('alert')).toHaveTextContent(/has been removed/);
  });
  test('a missing post says so', async () => {
    mockApi({ ...loggedIn(), 'GET /api/posts/p1': apiError(404, 'NOT_FOUND', 'Post not found') });
    renderApp('/posts/p1/edit');
    expect(await heading('Post not found')).toBeInTheDocument();
  });
  test('Cancel returns to the post without saving', async () => {
    const api = edit();
    renderApp('/posts/p1/edit');
    await heading('Edit your post');
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/posts/p1');
    expect(api.count('PATCH /api/posts/p1')).toBe(0);
  });
});
