import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { describeTarget, assertSafeToSeed } = await import('../src/seed/safety.js');
const { USERS, POSTS, COMMENTS, HELPFUL, seedEmail } = await import('../src/seed/data.js');
const { validateSeedData } = await import('../src/seed/seeder.js');

describe('seed safety guard', () => {
  test('credentials never appear in the description of the target', () => {
    const d = describeTarget('mongodb+srv://vincy:S3cret%40pw@cluster0.abc.mongodb.net/prepboard?retryWrites=true');
    assert.equal(d, 'cluster0.abc.mongodb.net / prepboard');
    assert.equal(d.includes('S3cret'), false);
    assert.equal(describeTarget('mongodb://127.0.0.1:27017/prepboard-dev'), '127.0.0.1:27017 / prepboard-dev');
    assert.equal(describeTarget('mongodb://127.0.0.1:27017'), '127.0.0.1:27017 / (default db)');
  });
  test('a password containing "@" or "/" still never leaks', () => {
    const d = describeTarget('mongodb+srv://u:p@ss/word@cluster0.abc.mongodb.net/db');
    assert.equal(d.includes('word'), false);
    assert.equal(d.includes('ss'), false);
  });
  test('refuses production, whatever the flags', () => {
    assert.throws(() => assertSafeToSeed({ nodeEnv: 'production', uri: 'mongodb://localhost/dev', confirmed: true }), /production/);
  });
  test('refuses a database that looks like production', () => {
    for (const uri of ['mongodb://localhost/prepboard-prod', 'mongodb+srv://u:p@prod-cluster.mongodb.net/prepboard', 'mongodb://localhost/PRODUCTION']) {
      assert.throws(() => assertSafeToSeed({ nodeEnv: 'development', uri, confirmed: true }), /production database/, uri);
    }
  });
  test('without --yes it stops and names the target', () => {
    assert.throws(() => assertSafeToSeed({ nodeEnv: 'development', uri: 'mongodb://localhost/prepboard', confirmed: false }), /localhost \/ prepboard[\s\S]*--yes/);
  });
  test('a confirmed development database is allowed and returns the target description', () => {
    assert.equal(assertSafeToSeed({ nodeEnv: 'development', uri: 'mongodb://localhost/prepboard', confirmed: true }), 'localhost / prepboard');
  });
});

describe('seed data', () => {
  test('every demo post passes the real post validation', () => {
    assert.doesNotThrow(() => validateSeedData());
  });
  test('validation really rejects a bad post (the check is not vacuous)', () => {
    const bad = { ...POSTS[0], input: { ...POSTS[0].input, outcome: 'maybe' } };
    const original = POSTS[0];
    POSTS[0] = bad;
    try {
      assert.throws(() => validateSeedData(), /invalid/);
    } finally {
      POSTS[0] = original;
    }
  });
  test('every reference points at something that exists', () => {
    const users = new Set(USERS.map((u) => u.key));
    const posts = new Set(POSTS.map((p) => p.key));
    for (const p of POSTS) assert.ok(users.has(p.by), `post ${p.key}`);
    for (const c of COMMENTS) {
      assert.ok(posts.has(c.post) && users.has(c.by), c.body);
      if (c.round !== undefined) assert.ok(c.round < POSTS.find((p) => p.key === c.post).input.rounds.length, `round of "${c.body}"`);
      for (const r of c.replies) assert.ok(users.has(r.by));
    }
    for (const [u, p] of HELPFUL) assert.ok(users.has(u) && posts.has(p));
  });
  test('nobody asks on or votes for their own post, and votes are unique', () => {
    for (const c of COMMENTS) assert.notEqual(c.by, POSTS.find((p) => p.key === c.post).by, 'asker is the author');
    for (const [u, p] of HELPFUL) assert.notEqual(u, POSTS.find((x) => x.key === p).by);
    assert.equal(new Set(HELPFUL.map((h) => h.join('|'))).size, HELPFUL.length);
  });
  test('demo emails are college-domain, unique and clearly marked as seed accounts', () => {
    const emails = USERS.map((u) => seedEmail(u.key));
    assert.equal(new Set(emails).size, emails.length);
    for (const e of emails) assert.match(e, /^seed\.[a-z]+@rvce\.edu\.in$/);
  });
  test('covers every outcome, an anonymous post, and a moderator account', () => {
    assert.deepEqual(new Set(POSTS.map((p) => p.input.outcome)), new Set(['selected', 'rejected', 'waitlisted', 'not_disclosed']));
    assert.ok(POSTS.some((p) => p.input.isAnonymous));
    assert.ok(USERS.some((u) => u.role === 'moderator'));
    assert.ok(POSTS.some((p) => /\bTCS\b/.test(p.input.company)) && POSTS.some((p) => p.input.company === 'TCS Digital'), 'a company hub with name variants');
  });
});
