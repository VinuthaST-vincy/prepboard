// Post tests that need NO database: text cleaning, validation, query building, the presenter's
// anonymity rules and the Post model's derived fields.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const mongoose = (await import('mongoose')).default;
const { normalizeText, slugify, normalizeTag } = await import('../src/utils/text.js');
const { createPostSchema, updatePostSchema, listQuerySchema, dropEmptyValues } = await import('../src/validators/post.validators.js');
const { buildListQuery } = await import('../src/utils/postQuery.js');
const { presentPostCard, presentPostDetail } = await import('../src/utils/postPresenter.js');
const { Post } = await import('../src/models/Post.js');

const YEAR = new Date().getFullYear();
const samplePost = (over = {}) => ({
  company: 'TCS Digital',
  role: 'Digital Associate',
  outcome: 'selected',
  difficulty: 'medium',
  year: YEAR,
  ctcLpa: 7,
  summary: 'Three rounds: an online test, a technical interview and HR.',
  rounds: [
    {
      type: 'online_assessment',
      description: 'Aptitude and coding, 90 minutes in total.',
      questions: [{ text: 'Reverse a linked list', topics: ['Linked List', 'DSA'] }],
    },
    { type: 'technical', questions: [{ text: 'Explain ACID properties', topics: ['dbms'] }], tips: 'Know SQL joins' },
    { type: 'hr', description: 'Tell me about yourself, relocation.' },
  ],
  ...over,
});

describe('text cleaning', () => {
  test('strips control and spoofing characters, normalises line endings, trims', () => {
    assert.equal(normalizeText('  a\u0000b\u0007c  '), 'abc');
    assert.equal(normalizeText('line1\r\nline2\rline3'), 'line1\nline2\nline3');
    assert.equal(normalizeText('pay‮pal'), 'paypal'); // right-to-left override
    assert.equal(normalizeText('a​b﻿c'), 'abc'); // zero-width space, BOM
    assert.equal(normalizeText('tab\tkept'), 'tab\tkept');
  });
  test('keeps ZWNJ/ZWJ (needed by Indian scripts and emoji) and normalises to NFC', () => {
    assert.equal(normalizeText('a‌b'), 'a‌b');
    assert.equal(normalizeText('a‍b'), 'a‍b');
    assert.equal(normalizeText('é'), 'é');
  });
  test('slugify groups spelling variants of a company', () => {
    assert.equal(slugify('TCS Digital'), 'tcs-digital');
    assert.equal(slugify('  tcs   digital!! '), 'tcs-digital');
    assert.equal(slugify('L&T Infotech'), 'l-and-t-infotech');
    assert.equal(slugify('Zoho Corp.'), 'zoho-corp');
    assert.equal(slugify('Société Générale'), 'societe-generale');
    assert.equal(slugify('!!!'), '');
  });
  test('tags are lowercased with single spaces', () => {
    assert.equal(normalizeTag('  System   Design '), 'system design');
  });
});

describe('create validation', () => {
  test('accepts a valid post and cleans it', () => {
    const p = createPostSchema.parse(samplePost({ company: '  TCS Digital  ' }));
    assert.equal(p.company, 'TCS Digital');
    assert.deepEqual(p.rounds[0].questions[0].topics, ['linked list', 'dsa']);
  });
  test('rejects server-controlled and unknown fields (mass assignment)', () => {
    for (const extra of [{ author: 'x' }, { status: 'removed' }, { helpfulCount: 99 }, { companySlug: 'x' }, { topics: ['x'] }, { _id: 'x' }, { commentCount: 5 }]) {
      assert.equal(createPostSchema.safeParse(samplePost(extra)).success, false, JSON.stringify(extra));
    }
    const nested = samplePost();
    nested.rounds[0].questions[0].isAdmin = true;
    assert.equal(createPostSchema.safeParse(nested).success, false);
  });
  test('required fields', () => {
    for (const key of ['company', 'role', 'outcome', 'difficulty', 'year', 'summary', 'rounds']) {
      const p = samplePost();
      delete p[key];
      assert.equal(createPostSchema.safeParse(p).success, false, `missing ${key}`);
    }
  });
  test('enums, year range and types', () => {
    assert.equal(createPostSchema.safeParse(samplePost({ outcome: 'hired' })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ difficulty: 'impossible' })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ year: 2010 })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ year: YEAR + 5 })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ year: String(YEAR) })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ year: 2025.5 })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ isAnonymous: 'yes' })).success, false);
  });
  test('ctcLpa: range, rounding, null allowed', () => {
    assert.equal(createPostSchema.safeParse(samplePost({ ctcLpa: -1 })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ ctcLpa: 501 })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ ctcLpa: '7' })).success, false);
    assert.equal(createPostSchema.parse(samplePost({ ctcLpa: 7.456 })).ctcLpa, 7.46);
    assert.equal(createPostSchema.parse(samplePost({ ctcLpa: null })).ctcLpa, null);
  });
  test('company must contain letters or digits; short or empty text is rejected', () => {
    assert.equal(createPostSchema.safeParse(samplePost({ company: '!!!' })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ company: 'A' })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ company: '   ' })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ summary: 'too short' })).success, false);
  });
  test('length limits count the CLEANED text', () => {
    assert.equal(createPostSchema.safeParse(samplePost({ summary: `${' '.repeat(50)}${'x'.repeat(1000)}${' '.repeat(50)}` })).success, true);
    assert.equal(createPostSchema.safeParse(samplePost({ summary: 'x'.repeat(1001) })).success, false);
  });
  test('rounds: 1 to 10, each needs a description or a question', () => {
    assert.equal(createPostSchema.safeParse(samplePost({ rounds: [] })).success, false);
    const eleven = Array.from({ length: 11 }, () => ({ type: 'hr', description: 'Standard HR conversation.' }));
    assert.equal(createPostSchema.safeParse(samplePost({ rounds: eleven })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ rounds: eleven.slice(0, 10) })).success, true);
    assert.equal(createPostSchema.safeParse(samplePost({ rounds: [{ type: 'hr' }] })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ rounds: [{ type: 'hr', description: 'short' }] })).success, false);
    assert.equal(createPostSchema.safeParse(samplePost({ rounds: [{ type: 'bogus', description: 'Long enough text.' }] })).success, false);
  });
  test('questions and topics: limits, normalisation, de-duplication', () => {
    const q = (n) => Array.from({ length: n }, (_, i) => ({ text: `Question number ${i}` }));
    assert.equal(createPostSchema.safeParse(samplePost({ rounds: [{ type: 'technical', questions: q(20) }] })).success, true);
    assert.equal(createPostSchema.safeParse(samplePost({ rounds: [{ type: 'technical', questions: q(21) }] })).success, false);
    const dedup = createPostSchema.parse(samplePost({ rounds: [{ type: 'technical', questions: [{ text: 'What is a join?', topics: ['SQL', 'sql', ' Sql '] }] }] }));
    assert.deepEqual(dedup.rounds[0].questions[0].topics, ['sql']);
    const badTags = [['<script>'], ['x'.repeat(31)], [''], ['-leading'], Array.from({ length: 9 }, (_, i) => `t${i}`)];
    for (const topics of badTags) {
      assert.equal(createPostSchema.safeParse(samplePost({ rounds: [{ type: 'technical', questions: [{ text: 'Valid question', topics }] }] })).success, false, JSON.stringify(topics));
    }
    for (const ok of ['c++', 'c#', 'node.js', 'system design', 'dp']) {
      assert.equal(createPostSchema.safeParse(samplePost({ rounds: [{ type: 'technical', questions: [{ text: 'Valid question', topics: [ok] }] }] })).success, true, ok);
    }
  });
  test('HTML is stored as plain text, untouched (clients must render text, see README)', () => {
    const payload = '<img src=x onerror=alert(1)> and if (i < n && j > 0)';
    assert.equal(createPostSchema.parse(samplePost({ summary: `${payload} padding text` })).summary.includes(payload), true);
  });
});

describe('update validation', () => {
  test('partial updates work and apply no hidden defaults', () => {
    assert.deepEqual(updatePostSchema.parse({ role: 'SDE' }), { role: 'SDE' });
    assert.deepEqual(updatePostSchema.parse({ isAnonymous: true }), { isAnonymous: true });
    assert.deepEqual(updatePostSchema.parse({ ctcLpa: null }), { ctcLpa: null });
  });
  test('empty body and unknown or server-controlled fields are rejected', () => {
    assert.equal(updatePostSchema.safeParse({}).success, false);
    for (const extra of [{ author: 'x' }, { status: 'removed' }, { helpfulCount: 1 }, { companySlug: 'x' }]) {
      assert.equal(updatePostSchema.safeParse({ role: 'SDE', ...extra }).success, false, JSON.stringify(extra));
    }
  });
  test('replacement rounds are validated like a new post', () => {
    assert.equal(updatePostSchema.safeParse({ rounds: [] }).success, false);
    assert.equal(updatePostSchema.safeParse({ rounds: [{ type: 'hr' }] }).success, false);
    assert.equal(updatePostSchema.safeParse({ rounds: [{ type: 'hr', description: 'A proper description.' }] }).success, true);
  });
});

describe('feed query validation', () => {
  test('defaults and coercion', () => {
    assert.deepEqual(listQuerySchema.parse({}), { page: 1, limit: 20 });
    const q = listQuerySchema.parse({ page: '3', limit: '10', year: '2026', topic: 'DP', outcome: 'selected' });
    assert.deepEqual(q, { page: 3, limit: 10, year: 2026, topic: 'dp', outcome: 'selected' });
  });
  test('limits and bad values are rejected', () => {
    for (const bad of [{ limit: '51' }, { limit: '0' }, { page: '0' }, { page: '201' }, { page: 'abc' }, { outcome: 'x' }, { sort: 'random' }, { year: '1990' }, { q: 'x'.repeat(101) }, { topic: '<b>' }, { roundType: 'x' }]) {
      assert.equal(listQuerySchema.safeParse(bad).success, false, JSON.stringify(bad));
    }
  });
  test('repeated query keys (arrays) are rejected', () => {
    assert.equal(listQuerySchema.safeParse({ outcome: ['selected', 'rejected'] }).success, false);
  });
  test('empty values are treated as not set; unknown keys are ignored', () => {
    const cleaned = dropEmptyValues({ outcome: '', q: 'tcs', utm: 'x' });
    assert.deepEqual(cleaned, { q: 'tcs', utm: 'x' });
    assert.deepEqual(listQuerySchema.parse(cleaned), { q: 'tcs', page: 1, limit: 20 });
    assert.equal(listQuerySchema.parse({ q: '   ' }).q, undefined);
  });
});

describe('filter and sort builder', () => {
  const build = (q = {}, opts) => buildListQuery(listQuerySchema.parse(q), opts);

  test('always restricts to published posts', () => {
    assert.deepEqual(build().filter, { status: 'published' });
  });
  test('maps every filter', () => {
    const { filter } = build({ company: 'TCS  Digital', outcome: 'selected', difficulty: 'hard', drive: 'on_campus', year: '2026', topic: 'DP', roundType: 'coding' });
    assert.deepEqual(filter, { status: 'published', companySlug: 'tcs-digital', outcome: 'selected', difficulty: 'hard', drive: 'on_campus', year: 2026, topics: 'dp', 'rounds.type': 'coding' });
  });
  test('search uses $text and ranks by relevance; explicit sort wins', () => {
    const rel = build({ q: 'linked list' });
    assert.deepEqual(rel.filter.$text, { $search: 'linked list' });
    assert.deepEqual(rel.sort, { score: { $meta: 'textScore' }, createdAt: -1, _id: -1 });
    assert.deepEqual(build({ q: 'x', sort: 'latest' }).sort, { createdAt: -1, _id: -1 });
    assert.deepEqual(build({ sort: 'relevance' }).sort, { createdAt: -1, _id: -1 }); // no text -> safe fallback
  });
  test('sorts', () => {
    assert.deepEqual(build().sort, { createdAt: -1, _id: -1 });
    assert.deepEqual(build({ sort: 'oldest' }).sort, { createdAt: 1, _id: 1 });
    assert.deepEqual(build({ sort: 'helpful' }).sort, { helpfulCount: -1, createdAt: -1, _id: -1 });
  });
  test('paging', () => {
    const r = build({ page: '3', limit: '10' });
    assert.deepEqual([r.skip, r.limit, r.page], [20, 10, 3]);
  });
  test('an author filter cannot come from the client; only the server passes one', () => {
    assert.equal(build({ author: 'someone' }).filter.author, undefined);
    assert.equal(build({}, { author: 'me' }).filter.author, 'me');
  });
  test('operator-looking search text stays inside $search', () => {
    const { filter } = build({ q: '{"$ne":1}' });
    assert.deepEqual(Object.keys(filter).sort(), ['$text', 'status']);
    assert.equal(filter.$text.$search, '{"$ne":1}');
  });
});

describe('presenter: anonymity', () => {
  const ids = { author: '665f1c2e8f1b2a0012345001', other: '665f1c2e8f1b2a0012345002', mod: '665f1c2e8f1b2a0012345003' };
  const author = { _id: ids.author, name: 'Asha Rao', email: 'asha@rvce.edu.in', batch: 2027, department: 'MCA' };
  const post = (over = {}) => ({
    _id: '665f1c2e8f1b2a00123450aa', company: 'TCS', companySlug: 'tcs', role: 'SDE', outcome: 'selected', difficulty: 'easy', drive: 'on_campus',
    year: 2026, summary: 'summary text', overallTips: 'tips', topics: ['dbms'], helpfulCount: 2, commentCount: 1, isAnonymous: false, status: 'published',
    createdAt: new Date(), author, rounds: [{ _id: 'r1', type: 'technical', questions: [{ _id: 'q1', text: 'ACID?', topics: ['dbms'] }] }, { _id: 'r2', type: 'technical' }], ...over,
  });
  const student = { _id: ids.other, role: 'student' };
  const owner = { _id: ids.author, role: 'student' };
  const moderator = { _id: ids.mod, role: 'moderator' };
  const admin = { _id: ids.mod, role: 'admin' };

  test('public post: name shown, no email, isMine false', () => {
    const out = presentPostCard(post(), student);
    assert.equal(out.author.name, 'Asha Rao');
    assert.equal(out.isMine, false);
    assert.equal(JSON.stringify(out).includes('asha@rvce.edu.in'), false);
    assert.equal(out.authorForModeration, undefined);
  });
  test('anonymous post: other students see nothing about the author, anywhere', () => {
    const outCard = presentPostCard(post({ isAnonymous: true }), student);
    const outDetail = presentPostDetail(post({ isAnonymous: true }), student);
    for (const out of [outCard, outDetail]) {
      assert.equal(out.author, null);
      assert.equal(out.isAnonymous, true);
      assert.equal(out.isMine, false);
      const json = JSON.stringify(out);
      for (const secret of ['Asha', 'asha@rvce', ids.author, '2027']) assert.equal(json.includes(secret), false, `leaked ${secret}`);
    }
  });
  test('the author of an anonymous post gets isMine, still no public author block', () => {
    const out = presentPostDetail(post({ isAnonymous: true }), owner);
    assert.equal(out.isMine, true);
    assert.equal(out.author, null);
  });
  test('moderators and admins can see the real author of an anonymous post', () => {
    for (const staff of [moderator, admin]) {
      const out = presentPostCard(post({ isAnonymous: true }), staff);
      assert.equal(out.author, null);
      assert.equal(out.authorForModeration.email, 'asha@rvce.edu.in');
    }
  });
  test('an unpopulated or deleted author never leaks and never crashes', () => {
    const out = presentPostCard(post({ author: ids.author }), student);
    assert.equal(out.author, null);
    assert.equal(presentPostCard(post({ author: null }), student).author, null);
  });
  test('card is compact; detail has rounds; status only for staff', () => {
    const card = presentPostCard(post(), student);
    assert.equal(card.roundsCount, 2);
    assert.deepEqual(card.roundTypes, ['technical']);
    assert.equal(card.rounds, undefined);
    assert.equal(card.overallTips, undefined);
    const detail = presentPostDetail(post(), student);
    assert.equal(detail.rounds.length, 2);
    assert.equal(detail.rounds[0].questions[0].text, 'ACID?');
    assert.equal(detail.status, undefined);
    assert.equal(presentPostDetail(post({ status: 'removed' }), moderator).status, 'removed');
  });
  test('internal fields never appear', () => {
    const json = JSON.stringify(presentPostDetail(post({ removedBy: 'x', __v: 3 }), student));
    for (const key of ['removedBy', '__v', 'removedAt', '"_id"']) assert.equal(json.includes(key), false, key);
  });
});

describe('Post model (no database)', () => {
  const base = () => ({ ...createPostSchema.parse(samplePost({ company: 'L&T Infotech' })), author: new mongoose.Types.ObjectId() });

  test('derives companySlug and topics and applies defaults', async () => {
    const doc = new Post(base());
    await doc.validate();
    assert.equal(doc.companySlug, 'l-and-t-infotech');
    assert.deepEqual([...doc.topics].sort(), ['dbms', 'dsa', 'linked list']);
    assert.equal(doc.drive, 'on_campus');
    assert.equal(doc.status, 'published');
    assert.equal(doc.helpfulCount, 0);
    assert.equal(doc.isAnonymous, false);
  });
  test('topics are re-derived when rounds change', async () => {
    const doc = new Post(base());
    await doc.validate();
    doc.rounds = [{ type: 'hr', description: 'Only an HR round now.' }];
    await doc.validate();
    assert.deepEqual([...doc.topics], []);
  });
  test('model rejects an author-less post and a post with no rounds', async () => {
    await assert.rejects(new Post({ ...base(), author: undefined }).validate());
    await assert.rejects(new Post({ ...base(), rounds: [] }).validate());
  });
  test('registers the search index with relevance weights', () => {
    const text = Post.schema.indexes().find(([, opts]) => opts?.name === 'post_text');
    assert.ok(text, 'text index missing');
    assert.equal(text[1].default_language, 'none');
    assert.equal(text[1].weights.company, 10);
  });
});
