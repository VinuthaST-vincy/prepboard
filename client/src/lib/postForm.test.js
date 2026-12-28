import { describe, test, expect } from 'vitest';
import { emptyPost, emptyRound, emptyQuestion, parseTopics, toPayload, fromPost, validatePost, errorFor, sameForm, LIMITS } from './postForm.js';

const valid = (over = {}) => ({
  ...emptyPost(2026), company: ' TCS Digital ', role: 'Digital Associate', outcome: 'selected', difficulty: 'medium',
  summary: 'A written summary of at least twenty characters.',
  rounds: [{ ...emptyRound(), type: 'technical', description: 'Two technical interviews back to back.' }],
  ...over,
});
const withQuestions = (qs, description = '') => valid({ rounds: [{ ...emptyRound(), description, questions: qs.map((q) => ({ ...emptyQuestion(), ...q })) }] });
const now = new Date('2026-12-06');

describe('parseTopics', () => {
  test('lower-cases, trims, collapses spaces, drops blanks and repeats, keeps order', () => {
    expect(parseTopics(' Linked  List, DSA ,dsa,, \n SQL')).toEqual(['linked list', 'dsa', 'sql']);
    expect(parseTopics('')).toEqual([]);
    expect(parseTopics(undefined)).toEqual([]);
  });
});

describe('toPayload', () => {
  test('a minimal valid form becomes exactly the fields the server accepts', () => {
    expect(toPayload(valid())).toEqual({
      company: 'TCS Digital', role: 'Digital Associate', year: 2026, outcome: 'selected', difficulty: 'medium', isAnonymous: false,
      summary: 'A written summary of at least twenty characters.',
      rounds: [{ type: 'technical', description: 'Two technical interviews back to back.' }],
    });
  });
  test('blank optional fields are left out entirely (no empty strings, no NaN)', () => {
    const body = toPayload(valid({ drive: '', ctcLpa: '  ', overallTips: '' }));
    for (const k of ['drive', 'ctcLpa', 'overallTips']) expect(k in body).toBe(false);
    expect('title' in body.rounds[0] || 'durationMin' in body.rounds[0] || 'tips' in body.rounds[0] || 'difficulty' in body.rounds[0]).toBe(false);
  });
  test('optional fields that are filled are sent with the right types', () => {
    const body = toPayload(valid({ drive: 'on_campus', ctcLpa: '7.5', overallTips: ' Revise SQL ', isAnonymous: true, rounds: [{ ...emptyRound(), title: ' Round 1 ', difficulty: 'hard', durationMin: '45', description: 'Long enough description', tips: 'Be calm' }] }));
    expect(body).toMatchObject({ drive: 'on_campus', ctcLpa: 7.5, overallTips: 'Revise SQL', isAnonymous: true });
    expect(body.rounds[0]).toEqual({ type: 'technical', title: 'Round 1', difficulty: 'hard', durationMin: 45, description: 'Long enough description', tips: 'Be calm' });
  });
  test('blank question rows are dropped; topics become a clean array; no topics means no key', () => {
    const body = toPayload(withQuestions([{ text: 'Reverse a linked list', topics: 'DSA, Linked List' }, { text: '   ', topics: 'x' }, { text: 'What is ACID?', topics: '' }]));
    expect(body.rounds[0].questions).toEqual([{ text: 'Reverse a linked list', topics: ['dsa', 'linked list'] }, { text: 'What is ACID?' }]);
  });
  test('a round with only blank questions and no description sends no questions key', () => {
    expect('questions' in toPayload(withQuestions([{ text: '' }], 'A long enough description')).rounds[0]).toBe(false);
  });
  test('round ids are NEVER sent when creating (the server forbids them) but ARE sent when editing', () => {
    const f = valid();
    f.rounds[0].id = 'abc123';
    expect('id' in toPayload(f).rounds[0]).toBe(false);
    expect(toPayload(f, { editing: true }).rounds[0].id).toBe('abc123');
  });
  test('editing lets an author clear the package and the tips; creating never sends null', () => {
    const edit = toPayload(valid({ ctcLpa: '', overallTips: '' }), { editing: true });
    expect(edit.ctcLpa).toBeNull();
    expect(edit.overallTips).toBe('');
    expect('ctcLpa' in toPayload(valid())).toBe(false);
  });
  test('only known fields are ever produced (no author, status or counters)', () => {
    const keys = Object.keys(toPayload(valid({ drive: 'on_campus', ctcLpa: '5', overallTips: 'x' }), { editing: true }));
    expect(keys.sort()).toEqual(['company', 'ctcLpa', 'difficulty', 'drive', 'isAnonymous', 'outcome', 'overallTips', 'role', 'rounds', 'summary', 'year'].sort());
  });
});

describe('fromPost', () => {
  const api = {
    company: 'TCS', role: 'Ninja', year: 2025, outcome: 'selected', difficulty: 'easy', drive: 'on_campus', ctcLpa: 3.36, isAnonymous: true,
    summary: 'A written summary of at least twenty characters.', overallTips: 'Revise C',
    rounds: [{ id: 'r1', type: 'technical', title: null, difficulty: null, durationMin: 30, description: '', tips: '', questions: [{ id: 'q1', text: 'What is a primary key?', topics: ['dbms', 'sql'] }] }],
  };
  test('maps every field, keeps round ids, turns nulls into empty inputs and topics into text', () => {
    const f = fromPost(api);
    expect(f).toMatchObject({ year: '2025', ctcLpa: '3.36', isAnonymous: true, drive: 'on_campus' });
    expect(f.rounds[0]).toMatchObject({ id: 'r1', title: '', difficulty: '', durationMin: '30' });
    expect(f.rounds[0].questions[0].topics).toBe('dbms, sql');
  });
  test('loading a post and saving it unchanged sends the same content back', () => {
    const body = toPayload(fromPost(api), { editing: true });
    expect(body.rounds[0]).toEqual({ id: 'r1', type: 'technical', durationMin: 30, questions: [{ text: 'What is a primary key?', topics: ['dbms', 'sql'] }] });
    expect(body).toMatchObject({ company: 'TCS', ctcLpa: 3.36, drive: 'on_campus', isAnonymous: true });
  });
  test('sameForm ignores React keys but notices real changes', () => {
    const a = fromPost(api);
    const b = fromPost(api);
    expect(sameForm(a, b)).toBe(true);
    b.rounds[0].questions[0].text = 'Changed';
    expect(sameForm(a, b)).toBe(false);
  });
});

describe('validatePost', () => {
  test('a valid form has no problems', () => expect(validatePost(valid(), now)).toEqual({}));
  test('required fields are named', () => {
    const e = validatePost({ ...emptyPost(2026), summary: '', rounds: [emptyRound()] }, now);
    for (const k of ['company', 'role', 'outcome', 'difficulty', 'summary', 'rounds.0.description']) expect(e[k], k).toBeTruthy();
  });
  test('company needs letters or numbers; limits are enforced at the edge', () => {
    expect(validatePost(valid({ company: '!!' }), now).company).toMatch(/letters or numbers/);
    expect(validatePost(valid({ company: 'x'.repeat(LIMITS.company) }), now).company).toBeUndefined();
    expect(validatePost(valid({ company: 'x'.repeat(LIMITS.company + 1) }), now).company).toBeTruthy();
    expect(validatePost(valid({ summary: 'x'.repeat(19) }), now).summary).toBeTruthy();
    expect(validatePost(valid({ summary: 'x'.repeat(20) }), now).summary).toBeUndefined();
    expect(validatePost(valid({ summary: 'x'.repeat(LIMITS.summary + 1) }), now).summary).toBeTruthy();
  });
  test('year must be a whole number from 2015 to next year', () => {
    for (const y of ['2014', '2028', 'abc', '2025.5', '']) expect(validatePost(valid({ year: y }), now).year, y).toBeTruthy();
    for (const y of ['2015', '2027']) expect(validatePost(valid({ year: y }), now).year, y).toBeUndefined();
  });
  test('the package is optional but must be a sensible number', () => {
    expect(validatePost(valid({ ctcLpa: '' }), now).ctcLpa).toBeUndefined();
    for (const c of ['-1', '501', 'abc']) expect(validatePost(valid({ ctcLpa: c }), now).ctcLpa, c).toBeTruthy();
    for (const c of ['0', '7.25', '500']) expect(validatePost(valid({ ctcLpa: c }), now).ctcLpa, c).toBeUndefined();
  });
  test('a round needs a description of 10+ characters OR at least one question', () => {
    expect(validatePost(valid({ rounds: [{ ...emptyRound(), description: 'short' }] }), now)['rounds.0.description']).toBeTruthy();
    expect(validatePost(withQuestions([{ text: 'What is ACID?' }]), now)).toEqual({});
    expect(validatePost(withQuestions([{ text: ' ' }]), now)['rounds.0.description']).toBeTruthy();
  });
  test('duration is whole minutes from 5 to 600', () => {
    for (const d of ['4', '601', '30.5', 'abc']) expect(validatePost(valid({ rounds: [{ ...emptyRound(), description: 'A long enough description', durationMin: d }] }), now)['rounds.0.durationMin'], d).toBeTruthy();
    expect(validatePost(valid({ rounds: [{ ...emptyRound(), description: 'A long enough description', durationMin: '5' }] }), now)).toEqual({});
  });
  test('rounds: at least one, at most ten', () => {
    expect(validatePost(valid({ rounds: [] }), now).rounds).toBeTruthy();
    const eleven = Array.from({ length: 11 }, () => ({ ...emptyRound(), description: 'A long enough description' }));
    expect(validatePost(valid({ rounds: eleven }), now).rounds).toMatch(/At most 10/);
    expect(validatePost(valid({ rounds: eleven.slice(0, 10) }), now).rounds).toBeUndefined();
  });
  test('questions: 3+ characters, at most 500, at most 8 topics, topics must be valid tags', () => {
    expect(validatePost(withQuestions([{ text: 'ab' }]), now)['rounds.0.questions.0.text']).toBeTruthy();
    expect(validatePost(withQuestions([{ text: 'x'.repeat(501) }]), now)['rounds.0.questions.0.text']).toBeTruthy();
    expect(validatePost(withQuestions([{ text: 'Fine question', topics: 'a,b,c,d,e,f,g,h,i' }]), now)['rounds.0.questions.0.topics']).toMatch(/At most 8/);
    for (const bad of ['-leading', '<script>', 'x'.repeat(31)]) expect(validatePost(withQuestions([{ text: 'Fine question', topics: bad }]), now)['rounds.0.questions.0.topics'], bad).toBeTruthy();
    expect(validatePost(withQuestions([{ text: 'Fine question', topics: 'c++, c#, node.js, big-o' }]), now)).toEqual({});
  });
  test('more than 20 questions in a round is refused', () => {
    const qs = Array.from({ length: 21 }, (_, i) => ({ text: `Question ${i}` }));
    expect(validatePost(withQuestions(qs), now)['rounds.0.questions']).toMatch(/At most 20/);
  });
  test('errors point at the right round', () => {
    const f = valid({ rounds: [{ ...emptyRound(), description: 'A long enough description' }, { ...emptyRound(), description: 'no' }] });
    const e = validatePost(f, now);
    expect(Object.keys(e)).toEqual(['rounds.1.description']);
  });
});

describe('errorFor', () => {
  test('finds an exact key or anything beneath it', () => {
    const e = { 'rounds.1.questions.0.text': 'bad', company: 'x' };
    expect(errorFor(e, 'company')).toBe('x');
    expect(errorFor(e, 'rounds.1')).toBe('bad');
    expect(errorFor(e, 'rounds.1.questions.0')).toBe('bad');
    expect(errorFor(e, 'rounds.10')).toBeUndefined();
    expect(errorFor(e, 'rounds.1.q')).toBeUndefined();
  });
});
