// End-to-end post flows against a throwaway in-memory MongoDB (never your Atlas database).
// Run with:  npm run test:flow   (the first run downloads a MongoDB binary once)
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const mongoose = (await import('mongoose')).default;
const { startTestMongo } = await import('../testSupport/mongo.js');
const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { setTransportForTests } = await import('../src/services/mail.service.js');
const { User } = await import('../src/models/User.js');
const { Otp } = await import('../src/models/Otp.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const { Post } = await import('../src/models/Post.js');

const H = { 'X-Requested-With': 'prepboard' };
const PW = 'Passw0rd123';
const YEAR = new Date().getFullYear();
const sent = [];

let mongod;
let app;
let asha; // student, the author in most tests
let ravi; // another student
let mod; // moderator (listed in MODERATOR_EMAILS by testSupport/setupEnv.js)

const lastCode = () => {
  const m = sent.at(-1)?.text.match(/\b(\d{6})\b/);
  assert.ok(m, 'expected an email with a 6-digit code');
  return m[1];
};

async function newUser(email, name) {
  const agent = request.agent(app);
  await agent.post('/api/auth/register').set(H).send({ name, email, password: PW });
  const res = await agent.post('/api/auth/verify-email').set(H).send({ email, code: lastCode() });
  assert.equal(res.status, 200, `signup failed for ${email}`);
  return { agent, id: res.body.user.id, email, name };
}

const sample = (over = {}) => ({
  company: 'TCS Digital',
  role: 'Digital Associate',
  outcome: 'selected',
  difficulty: 'medium',
  year: YEAR,
  ctcLpa: 7,
  summary: 'Three rounds: an online test, a technical interview and HR.',
  rounds: [
    { type: 'online_assessment', description: 'Aptitude and coding, 90 minutes in total.', questions: [{ text: 'Reverse a linked list', topics: ['linked list', 'dsa'] }] },
    { type: 'technical', questions: [{ text: 'Explain ACID properties', topics: ['dbms'] }], tips: 'Know SQL joins well' },
    { type: 'hr', description: 'Tell me about yourself and relocation.' },
  ],
  ...over,
});

const make = (user, body) => user.agent.post('/api/posts').set(H).send(body);
const feed = (user, qs = '') => user.agent.get(`/api/posts${qs}`);
const companies = (res) => res.body.items.map((p) => p.company);

before(async () => {
  mongod = await startTestMongo();
  await mongoose.connect(mongod.getUri(), { dbName: 'prepboard-test-posts' });
  await Promise.all([User.init(), Otp.init(), RefreshToken.init(), AuditLog.init(), Post.init()]); // Post.init builds the text index
  setTransportForTests({ sendMail: async (mail) => void sent.push(mail) });
  app = createApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});

beforeEach(async () => {
  sent.length = 0;
  await Promise.all([User.deleteMany({}), Otp.deleteMany({}), RefreshToken.deleteMany({}), AuditLog.deleteMany({}), Post.deleteMany({})]);
  asha = await newUser('asha@rvce.edu.in', 'Asha Rao');
  ravi = await newUser('ravi@rvce.edu.in', 'Ravi Kumar');
  mod = await newUser('spc@rvce.edu.in', 'SPC Member');
});

describe('create and read', () => {
  test('creates a post with derived fields; the author comes from the session', async () => {
    const res = await make(asha, sample());
    assert.equal(res.status, 201);
    const p = res.body.post;
    assert.equal(p.companySlug, 'tcs-digital');
    assert.deepEqual([...p.topics].sort(), ['dbms', 'dsa', 'linked list']);
    assert.equal(p.roundsCount, 3);
    assert.equal(p.rounds.length, 3);
    assert.ok(p.rounds.every((r) => r.id));
    assert.equal(p.author.name, 'Asha Rao');
    assert.equal(p.isMine, true);
    assert.equal(JSON.stringify(p).includes('asha@rvce.edu.in'), false, 'a public post must not expose the author email');

    const stored = await Post.findById(p.id).lean();
    assert.equal(String(stored.author), asha.id);
    assert.equal(stored.status, 'published');
  });

  test('another student reads the full post; isMine is false', async () => {
    const { post } = (await make(asha, sample())).body;
    const res = await ravi.agent.get(`/api/posts/${post.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.post.rounds[1].questions[0].text, 'Explain ACID properties');
    assert.equal(res.body.post.isMine, false);
    assert.equal(res.body.post.status, undefined);
  });

  test('HTML-looking text is stored and returned unchanged as JSON (clients must render it as text)', async () => {
    const payload = '<img src=x onerror=alert(1)> and if (i < n)';
    const res = await make(asha, sample({ summary: `${payload} plus enough padding text` }));
    assert.equal(res.status, 201);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.ok(res.body.post.summary.includes(payload));
  });

  test('unknown valid id -> 404 on read, edit and delete', async () => {
    const ghost = new mongoose.Types.ObjectId().toString();
    assert.equal((await ravi.agent.get(`/api/posts/${ghost}`)).status, 404);
    assert.equal((await ravi.agent.patch(`/api/posts/${ghost}`).set(H).send({ role: 'SDE' })).status, 404);
    assert.equal((await ravi.agent.delete(`/api/posts/${ghost}`).set(H)).status, 404);
  });
});

describe('anonymous posts', () => {
  test('hidden from students everywhere, visible to the author as theirs and to moderators for moderation', async () => {
    const { post } = (await make(asha, sample({ isAnonymous: true }))).body;

    // The real author is still stored.
    assert.equal(String((await Post.findById(post.id).lean()).author), asha.id);

    const secrets = ['Asha', 'asha@rvce.edu.in', asha.id];
    const asStudent = [(await ravi.agent.get(`/api/posts/${post.id}`)).body, (await feed(ravi)).body];
    for (const body of asStudent) {
      const json = JSON.stringify(body);
      for (const s of secrets) assert.equal(json.includes(s), false, `student response leaked ${s}`);
    }

    const own = (await asha.agent.get(`/api/posts/${post.id}`)).body.post;
    assert.equal(own.isMine, true);
    assert.equal(own.author, null);

    const asMod = (await mod.agent.get(`/api/posts/${post.id}`)).body.post;
    assert.equal(asMod.author, null);
    assert.equal(asMod.authorForModeration.email, 'asha@rvce.edu.in');
  });

  test('"my posts" lists only my own, anonymous ones included', async () => {
    await make(asha, sample({ isAnonymous: true, company: 'Infosys' }));
    await make(ravi, sample({ company: 'Zoho' }));
    const mine = await asha.agent.get('/api/posts/mine');
    assert.equal(mine.status, 200);
    assert.deepEqual(companies(mine), ['Infosys']);
    assert.equal(mine.body.items[0].isMine, true);
    assert.deepEqual(companies(await ravi.agent.get('/api/posts/mine')), ['Zoho']);
  });

  test('the author can switch anonymity on and off after posting', async () => {
    const { post } = (await make(asha, sample())).body;
    const hidden = await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({ isAnonymous: true });
    assert.equal(hidden.body.post.author, null);
    assert.equal((await ravi.agent.get(`/api/posts/${post.id}`)).body.post.author, null);
    const shown = await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({ isAnonymous: false });
    assert.equal(shown.body.post.author.name, 'Asha Rao');
  });

  test('the feed cannot be filtered by author', async () => {
    await make(asha, sample({ isAnonymous: true }));
    await make(ravi, sample({ company: 'Zoho' }));
    const res = await feed(ravi, `?author=${asha.id}`);
    assert.equal(res.body.total, 2); // the unknown parameter is ignored, nothing is narrowed
  });
});

describe('feed, filters and paging', () => {
  beforeEach(async () => {
    // Created in this order, so newest-first is: 4, 3, 2, 1.
    await make(asha, sample()); // 1 TCS Digital, selected, medium
    await make(asha, sample({ company: 'Infosys', role: 'Systems Engineer', outcome: 'rejected', difficulty: 'hard', year: YEAR - 1, rounds: [
      { type: 'coding', questions: [{ text: 'Longest increasing subsequence', topics: ['dp', 'dsa'] }] },
      { type: 'technical', description: 'Questions about my final year project.' },
    ] })); // 2
    await make(ravi, sample({ company: 'Zoho', outcome: 'selected', difficulty: 'easy', drive: 'off_campus', rounds: [
      { type: 'aptitude', description: 'Logical reasoning and quant, timed.' },
      { type: 'coding', questions: [{ text: 'Coin change problem', topics: ['dp'] }] },
    ] })); // 3
    await make(ravi, sample({ company: 'TCS', outcome: 'waitlisted', difficulty: 'easy', rounds: [{ type: 'hr', description: 'Only an HR conversation.' }] })); // 4
  });

  test('newest first, as compact cards', async () => {
    const res = await feed(ravi);
    assert.equal(res.status, 200);
    assert.deepEqual(companies(res), ['TCS', 'Zoho', 'Infosys', 'TCS Digital']);
    assert.equal(res.body.total, 4);
    const card = res.body.items[3];
    assert.equal(card.roundsCount, 3);
    assert.deepEqual(card.roundTypes, ['online_assessment', 'technical', 'hr']);
    assert.equal(card.rounds, undefined);
    assert.equal(card.overallTips, undefined);
  });

  test('each filter', async () => {
    const count = async (qs) => (await feed(ravi, qs)).body.total;
    assert.equal(await count('?company=tcs-digital'), 1);
    assert.equal(await count('?company=TCS%20Digital'), 1); // a typed name works as well as a slug
    assert.equal(await count('?company=tcs'), 1);
    assert.equal(await count('?outcome=selected'), 2);
    assert.equal(await count('?difficulty=hard'), 1);
    assert.equal(await count(`?year=${YEAR - 1}`), 1);
    assert.equal(await count('?drive=off_campus'), 1);
    assert.equal(await count('?topic=dp'), 2);
    assert.equal(await count('?topic=DP'), 2);
    assert.equal(await count('?roundType=coding'), 2);
  });

  test('filters combine with AND; empty values and unknown parameters are ignored', async () => {
    assert.deepEqual(companies(await feed(ravi, '?outcome=selected&topic=dp')), ['Zoho']);
    assert.equal((await feed(ravi, '?outcome=&utm_source=x')).body.total, 4);
  });

  test('paging', async () => {
    const p1 = (await feed(ravi, '?limit=3&page=1')).body;
    assert.equal(p1.items.length, 3);
    assert.equal(p1.total, 4);
    assert.equal(p1.hasNext, true);
    const p2 = (await feed(ravi, '?limit=3&page=2')).body;
    assert.deepEqual(companies({ body: p2 }), ['TCS Digital']);
    assert.equal(p2.hasNext, false);
    assert.deepEqual((await feed(ravi, '?limit=3&page=5')).body.items, []);
  });

  test('sorting', async () => {
    assert.equal(companies(await feed(ravi, '?sort=oldest')).at(0), 'TCS Digital');
    const infosys = (await feed(ravi, '?company=infosys')).body.items[0];
    await Post.updateOne({ _id: infosys.id }, { $set: { helpfulCount: 5 } });
    assert.equal(companies(await feed(ravi, '?sort=helpful')).at(0), 'Infosys');
  });
});

describe('search', () => {
  beforeEach(async () => {
    await make(asha, sample()); // TCS Digital: question "Reverse a linked list", topics dbms/dsa
    await make(asha, sample({ company: 'Infosys', outcome: 'rejected', rounds: [{ type: 'hr', description: 'Standard HR round with a panel.' }] }));
  });

  test('matches company, question text and topics', async () => {
    assert.deepEqual(companies(await feed(ravi, '?q=infosys')), ['Infosys']);
    assert.deepEqual(companies(await feed(ravi, '?q=linked%20list')), ['TCS Digital']);
    assert.deepEqual(companies(await feed(ravi, '?q=dbms')), ['TCS Digital']);
    assert.equal((await feed(ravi, '?q=zzzzqqqq')).body.total, 0);
  });

  test('search combines with filters and with paging totals', async () => {
    assert.equal((await feed(ravi, '?q=infosys&outcome=rejected')).body.total, 1);
    assert.equal((await feed(ravi, '?q=infosys&outcome=selected')).body.total, 0);
  });

  test('relevance: a company-name match outranks a mention inside a question', async () => {
    await make(asha, sample({ company: 'Mention Labs', rounds: [{ type: 'technical', questions: [{ text: 'Write a python script to merge files', topics: ['python'] }] }] }));
    await make(asha, sample({ company: 'Python Corp', rounds: [{ type: 'hr', description: 'Standard HR round with a panel.' }] }));
    const res = await feed(ravi, '?q=python');
    assert.equal(res.body.total, 2);
    assert.equal(res.body.items[0].company, 'Python Corp');
  });

  test('operator-looking search text is just text', async () => {
    const res = await feed(ravi, `?q=${encodeURIComponent('{"$ne":null}')}`);
    assert.equal(res.status, 200);
  });
});

describe('editing', () => {
  test('the author edits; editedAt is set; derived topics follow the rounds', async () => {
    const { post } = (await make(asha, sample())).body;
    const res = await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({
      role: 'Senior Associate',
      rounds: [{ type: 'hr', description: 'Only an HR round, in the end.' }],
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.post.role, 'Senior Associate');
    assert.deepEqual(res.body.post.topics, []);
    assert.ok(res.body.post.editedAt);
    assert.equal(res.body.post.company, 'TCS Digital'); // untouched fields stay
    assert.equal(res.body.post.drive, 'on_campus');
  });

  test('ctcLpa can be cleared with null', async () => {
    const { post } = (await make(asha, sample())).body;
    const res = await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({ ctcLpa: null });
    assert.equal(res.body.post.ctcLpa, null);
  });

  test('changing the company re-derives the slug', async () => {
    const { post } = (await make(asha, sample())).body;
    const res = await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({ company: 'L&T Infotech' });
    assert.equal(res.body.post.companySlug, 'l-and-t-infotech');
  });

  test('nobody else can edit: not another student, not even a moderator', async () => {
    const { post } = (await make(asha, sample())).body;
    assert.equal((await ravi.agent.patch(`/api/posts/${post.id}`).set(H).send({ role: 'Hacked' })).status, 403);
    assert.equal((await mod.agent.patch(`/api/posts/${post.id}`).set(H).send({ role: 'Hacked' })).status, 403);
    assert.equal((await ravi.agent.get(`/api/posts/${post.id}`)).body.post.role, 'Digital Associate');
  });

  test('server-controlled fields cannot be set through an edit', async () => {
    const { post } = (await make(asha, sample())).body;
    for (const extra of [{ author: ravi.id }, { helpfulCount: 999 }, { status: 'removed' }]) {
      assert.equal((await asha.agent.patch(`/api/posts/${post.id}`).set(H).send(extra)).status, 400);
    }
    const stored = await Post.findById(post.id).lean();
    assert.equal(String(stored.author), asha.id);
    assert.equal(stored.helpfulCount, 0);
  });
});

describe('deleting and moderation', () => {
  test('the author deletes: gone for everyone, kept (soft delete) in the database, audited', async () => {
    const { post } = (await make(asha, sample())).body;
    assert.equal((await asha.agent.delete(`/api/posts/${post.id}`).set(H)).status, 204);

    assert.equal((await asha.agent.get(`/api/posts/${post.id}`)).status, 404);
    assert.equal((await ravi.agent.get(`/api/posts/${post.id}`)).status, 404);
    assert.equal((await feed(ravi)).body.total, 0);
    assert.equal((await asha.agent.get('/api/posts/mine')).body.total, 0);
    assert.equal((await asha.agent.delete(`/api/posts/${post.id}`).set(H)).status, 404); // second delete

    const stored = await Post.findById(post.id).lean();
    assert.equal(stored.status, 'removed');
    assert.equal(String(stored.removedBy), asha.id);
    assert.ok(await AuditLog.findOne({ action: 'post_deleted', 'meta.postId': post.id }));
  });

  test('another student cannot delete; the post stays', async () => {
    const { post } = (await make(asha, sample())).body;
    assert.equal((await ravi.agent.delete(`/api/posts/${post.id}`).set(H)).status, 403);
    assert.equal((await ravi.agent.get(`/api/posts/${post.id}`)).status, 200);
  });

  test('a moderator can remove any post; it is audited; only staff can still see it', async () => {
    const { post } = (await make(asha, sample({ isAnonymous: true }))).body;
    assert.equal((await mod.agent.delete(`/api/posts/${post.id}`).set(H)).status, 204);

    assert.equal((await ravi.agent.get(`/api/posts/${post.id}`)).status, 404);
    assert.equal((await feed(ravi)).body.total, 0);
    const seenByMod = await mod.agent.get(`/api/posts/${post.id}`);
    assert.equal(seenByMod.status, 200);
    assert.equal(seenByMod.body.post.status, 'removed');

    const log = await AuditLog.findOne({ action: 'post_removed_by_staff' }).lean();
    assert.ok(log);
    assert.equal(log.meta.postId, post.id);
    assert.equal(String(log.actor), mod.id);
  });

  test('a removed post cannot be edited', async () => {
    const { post } = (await make(asha, sample())).body;
    await asha.agent.delete(`/api/posts/${post.id}`).set(H);
    assert.equal((await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({ role: 'Zombie' })).status, 404);
  });
});
