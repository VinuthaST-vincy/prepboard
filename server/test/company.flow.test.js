// End-to-end company hub and question bank flows against a throwaway in-memory MongoDB (never your Atlas database).
// Run with:  npm run test:flow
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
const { Company } = await import('../src/models/Company.js');

const H = { 'X-Requested-With': 'prepboard' };
const PW = 'Passw0rd123';
const YEAR = new Date().getFullYear();
const sent = [];

let mongod;
let app;
let asha;
let ravi;
let mod;
let p1; // asha, TCS, selected, CTC 7, medium
let p2; // ravi, TCS Digital, rejected, last year
let p3; // asha, Infosys, selected, CTC 5
let p4; // ravi, TCS, ANONYMOUS, waitlisted, hard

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

const makePost = async (user, body) => {
  const res = await user.agent.post('/api/posts').set(H).send({
    role: 'Associate',
    difficulty: 'medium',
    year: YEAR,
    summary: 'A written summary of at least twenty characters.',
    ...body,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.post;
};

const hr = { type: 'hr', description: 'Tell me about yourself and relocation.' };
const tech = (questions) => ({ type: 'technical', questions });

const hubs = (user, qs = '') => user.agent.get(`/api/companies${qs}`);
const hub = (user, slug) => user.agent.get(`/api/companies/${slug}`);
const merge = (user, body) => user.agent.post('/api/companies').set(H).send(body);
const feed = (user, qs) => user.agent.get(`/api/posts?${qs}`);
const bank = (user, qs = '') => user.agent.get(`/api/questions${qs}`);
const frequent = (user, qs = '') => user.agent.get(`/api/questions/frequent${qs}`);

before(async () => {
  mongod = await startTestMongo();
  await mongoose.connect(mongod.getUri(), { dbName: 'prepboard-test-company' });
  await Promise.all([User.init(), Otp.init(), RefreshToken.init(), AuditLog.init(), Post.init(), Company.init()]);
  setTransportForTests({ sendMail: async (mail) => void sent.push(mail) });
  app = createApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});

beforeEach(async () => {
  sent.length = 0;
  await Promise.all([User, Otp, RefreshToken, AuditLog, Post, Company].map((m) => m.deleteMany({})));
  asha = await newUser('asha@rvce.edu.in', 'Asha Rao');
  ravi = await newUser('ravi@rvce.edu.in', 'Ravi Kumar');
  mod = await newUser('spc@rvce.edu.in', 'SPC Member');

  // Created in this order, so p4 is the newest.
  p1 = await makePost(asha, {
    company: 'TCS', outcome: 'selected', ctcLpa: 7, difficulty: 'medium',
    rounds: [tech([{ text: 'Explain ACID properties', topics: ['dbms'] }, { text: 'Reverse a linked list', topics: ['dsa', 'linked list'] }]), hr],
  });
  p2 = await makePost(ravi, {
    company: 'TCS Digital', outcome: 'rejected', year: YEAR - 1,
    rounds: [tech([{ text: 'explain acid properties?', topics: ['dbms'] }, { text: 'What is C++ STL (vector)?', topics: ['c++'] }])],
  });
  p3 = await makePost(asha, {
    company: 'Infosys', outcome: 'selected', ctcLpa: 5,
    rounds: [{ type: 'online_assessment', description: 'Aptitude and coding, 90 minutes in total.' }, hr],
  });
  p4 = await makePost(ravi, {
    company: 'TCS', outcome: 'waitlisted', difficulty: 'hard', isAnonymous: true,
    rounds: [tech([{ text: 'Explain ACID properties', topics: ['dbms'] }])],
  });
});

const TATA = { name: 'Tata Consultancy Services', aliases: ['TCS', 'TCS Digital'] };

describe('hubs before any merge', () => {
  test('one hub per spelling, most posts first, counts from published posts only', async () => {
    const res = await hubs(ravi);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items.map((h) => [h.slug, h.posts, h.selected, h.isMerged]), [
      ['tcs', 2, 1, false],
      ['infosys', 1, 1, false],
      ['tcs-digital', 1, 0, false],
    ]);
    assert.equal(res.body.total, 3);
    assert.deepEqual((await hubs(ravi, '?sort=name')).body.items.map((h) => h.slug), ['infosys', 'tcs', 'tcs-digital']);
    assert.deepEqual((await hubs(ravi, '?q=digit')).body.items.map((h) => h.slug), ['tcs-digital']);
    const page2 = (await hubs(ravi, '?limit=2&page=2')).body;
    assert.deepEqual([page2.items.length, page2.hasNext], [1, false]);
  });

  test('a hub page shows statistics computed from its posts', async () => {
    const res = await hub(ravi, 'tcs');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.company, { slug: 'tcs', name: 'TCS', aliases: [], isMerged: false });
    const s = res.body.stats;
    assert.equal(s.postCount, 2);
    assert.deepEqual(s.outcomes, { selected: 1, rejected: 0, waitlisted: 1, not_disclosed: 0 });
    assert.equal(s.selectionRate, 50);
    assert.equal(s.avgCtcLpa, 7);
    assert.deepEqual(s.difficulty, { easy: 0, medium: 1, hard: 1 });
    assert.deepEqual(s.years, [YEAR]);
    assert.deepEqual(s.roundTypes, [{ type: 'technical', count: 2 }, { type: 'hr', count: 1 }]);
    assert.deepEqual(s.topTopics, [{ topic: 'dbms', count: 2 }, { topic: 'dsa', count: 1 }, { topic: 'linked list', count: 1 }]); // posts per topic
    assert.equal(s.frequentQuestions.length, 1);
    assert.deepEqual([s.frequentQuestions[0].text, s.frequentQuestions[0].count], ['Explain ACID properties', 2]);
    assert.equal(res.body.truncated, false);
  });

  test('an unknown hub, or a malformed slug, is 404', async () => {
    assert.equal((await hub(ravi, 'no-such-company')).status, 404);
    assert.equal((await hub(ravi, 'Bad_Slug')).status, 404);
  });

  test('a removed post disappears from hubs: the hub itself vanishes once it has no posts', async () => {
    const zoho = await makePost(asha, { company: 'Zoho', outcome: 'selected', rounds: [hr] });
    assert.equal((await hub(ravi, 'zoho')).status, 200);
    assert.equal((await asha.agent.delete(`/api/posts/${zoho.id}`).set(H)).status, 204);
    assert.equal((await hub(ravi, 'zoho')).status, 404);
    assert.equal((await hubs(ravi)).body.items.some((h) => h.slug === 'zoho'), false);
  });
});

describe('merging variants into one hub (staff only)', () => {
  test('students cannot create, change or remove hubs', async () => {
    assert.equal((await merge(ravi, TATA)).status, 403);
    assert.equal((await ravi.agent.patch('/api/companies/tcs').set(H).send({ name: 'X Y' })).status, 403);
    assert.equal((await ravi.agent.delete('/api/companies/tcs').set(H)).status, 403);
    assert.equal(await Company.countDocuments({}), 0);
  });

  test('merging folds the variants into one hub, everywhere at once, and is audited', async () => {
    const feedBefore = await feed(ravi, `company=${encodeURIComponent('TCS')}`);
    assert.equal(feedBefore.body.total, 2); // only the posts spelled "TCS"

    const created = await merge(mod, TATA);
    assert.equal(created.status, 201);
    assert.equal(created.body.company.slug, 'tata-consultancy-services');
    assert.deepEqual(created.body.company.aliases, ['TCS', 'TCS Digital']);
    assert.equal(JSON.stringify(created.body).includes('aliasSlugs'), false);

    // The hub list: one merged hub with all three posts.
    const list = (await hubs(ravi)).body;
    assert.deepEqual(list.items.map((h) => [h.slug, h.name, h.posts, h.selected, h.isMerged]), [
      ['tata-consultancy-services', 'Tata Consultancy Services', 3, 1, true],
      ['infosys', 'Infosys', 1, 1, false],
    ]);
    assert.equal(list.total, 2);

    // The hub page, asked for by ANY of its slugs.
    for (const slug of ['tata-consultancy-services', 'tcs', 'tcs-digital']) {
      const page = await hub(ravi, slug);
      assert.equal(page.status, 200, slug);
      assert.equal(page.body.company.slug, 'tata-consultancy-services');
      assert.equal(page.body.stats.postCount, 3);
    }
    const stats = (await hub(ravi, 'tcs-digital')).body.stats;
    assert.deepEqual(stats.outcomes, { selected: 1, rejected: 1, waitlisted: 1, not_disclosed: 0 });
    assert.equal(stats.selectionRate, 33);
    assert.equal(stats.frequentQuestions[0].count, 3); // "Explain ACID properties" in all three posts

    // The feed's company filter follows the merge, whichever variant is typed.
    for (const name of ['TCS', 'TCS Digital', 'Tata Consultancy Services']) {
      assert.equal((await feed(ravi, `company=${encodeURIComponent(name)}`)).body.total, 3, name);
    }
    assert.equal((await feed(ravi, 'company=Infosys')).body.total, 1);

    const log = await AuditLog.findOne({ action: 'company_created' }).lean();
    assert.equal(String(log.actor), mod.id);
    assert.deepEqual(log.meta.aliases, ['tcs', 'tcs-digital']);
  });

  test('a name that already belongs to a hub cannot be claimed again', async () => {
    await merge(mod, TATA);
    const sameName = await merge(mod, { name: 'Tata Consultancy Services' });
    assert.equal(sameName.status, 409);
    assert.equal(sameName.body.error.code, 'COMPANY_CONFLICT');
    assert.equal((await merge(mod, { name: 'TCS' })).status, 409); // an alias of the first hub
    assert.equal((await merge(mod, { name: 'Another Group', aliases: ['TCS Digital'] })).status, 409);
    assert.equal(await Company.countDocuments({}), 1);
    // Two hubs with NO aliases are fine (an empty alias list must not collide).
    assert.equal((await merge(mod, { name: 'Zoho' })).status, 201);
    assert.equal((await merge(mod, { name: 'Freshworks' })).status, 201);
  });

  test('renaming, changing the variants, and un-merging; posts are never touched', async () => {
    await merge(mod, TATA);

    const renamed = await mod.agent.patch('/api/companies/tata-consultancy-services').set(H).send({ name: 'TCS Group' });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.company.slug, 'tata-consultancy-services'); // the address never changes
    assert.equal((await hubs(ravi)).body.items[0].name, 'TCS Group');

    const narrowed = await mod.agent.patch('/api/companies/tata-consultancy-services').set(H).send({ aliases: ['TCS'] });
    assert.equal(narrowed.status, 200);
    assert.equal((await feed(ravi, 'company=TCS')).body.total, 2); // TCS Digital is no longer part of it
    assert.equal((await hub(ravi, 'tcs-digital')).body.company.isMerged, false);

    const clash = await mod.agent.patch('/api/companies/tata-consultancy-services').set(H).send({ aliases: ['Infosys'] });
    assert.equal(clash.status, 200); // Infosys has no hub record, so nothing owns it: allowed
    await merge(mod, { name: 'Infosys Group', aliases: [] });
    const owned = await mod.agent.patch('/api/companies/tata-consultancy-services').set(H).send({ aliases: ['Infosys Group'] });
    assert.equal(owned.status, 409); // now another hub owns that name

    assert.equal((await mod.agent.delete('/api/companies/tata-consultancy-services').set(H)).status, 204);
    assert.equal((await mod.agent.delete('/api/companies/tata-consultancy-services').set(H)).status, 404);
    assert.equal((await feed(ravi, 'company=TCS')).body.total, 2);
    assert.equal(await Post.countDocuments({ status: 'published' }), 4); // every post is still there
    assert.ok(await AuditLog.findOne({ action: 'company_updated' }));
    assert.ok(await AuditLog.findOne({ action: 'company_deleted' }));
  });

  test('clients can never set the slug or the derived fields', async () => {
    assert.equal((await merge(mod, { name: 'Wipro', slug: 'evil' })).status, 400);
    assert.equal((await merge(mod, { name: 'Wipro', aliasSlugs: ['evil'] })).status, 400);
    const ok = await merge(mod, { name: 'Wipro' });
    assert.equal((await mod.agent.patch('/api/companies/wipro').set(H).send({ slug: 'evil' })).status, 400);
    assert.equal(ok.body.company.slug, 'wipro');
  });
});

describe('question bank', () => {
  test('lists every question of every published post, newest first, with the total', async () => {
    const res = await bank(ravi);
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 5);
    assert.equal(res.body.items[0].postId, p4.id); // the newest post's question first
    assert.deepEqual(Object.keys(res.body.items[0]).sort(), ['company', 'companySlug', 'createdAt', 'difficulty', 'id', 'outcome', 'postId', 'roundId', 'roundType', 'text', 'topics', 'year']);
    assert.equal(res.body.items[0].roundType, 'technical');
    assert.ok(res.body.items.every((q) => q.id && q.roundId));
  });

  test('filters: company, round type, topic, year, and text search', async () => {
    const total = async (qs) => (await bank(ravi, qs)).body.total;
    assert.equal(await total('?company=TCS'), 3);
    assert.equal(await total('?company=Infosys'), 0); // Infosys asked no written questions
    assert.equal(await total('?roundType=technical'), 5);
    assert.equal(await total('?roundType=hr'), 0);
    assert.equal(await total('?topic=dbms'), 3);
    assert.equal(await total('?topic=linked%20list'), 1);
    assert.equal(await total(`?year=${YEAR - 1}`), 2);
    assert.equal(await total('?q=acid'), 3);
    assert.equal(await total('?company=TCS&topic=dbms&q=acid'), 2);
  });

  test('search text is literal: pattern characters never break it or match everything', async () => {
    assert.equal((await bank(ravi, `?q=${encodeURIComponent('stl (vector')}`)).body.total, 1);
    assert.equal((await bank(ravi, `?q=${encodeURIComponent('c++')}`)).body.total, 1);
    for (const nasty of ['.*', '(', '[', '\\', '$', 'a|b']) {
      const res = await bank(ravi, `?q=${encodeURIComponent(nasty)}`);
      assert.equal(res.status, 200, nasty);
    }
    assert.equal((await bank(ravi, `?q=${encodeURIComponent('.*')}`)).body.total, 0);
  });

  test('paging', async () => {
    const first = (await bank(ravi, '?limit=2&page=1')).body;
    const last = (await bank(ravi, '?limit=2&page=3')).body;
    assert.deepEqual([first.items.length, first.hasNext, first.total], [2, true, 5]);
    assert.deepEqual([last.items.length, last.hasNext], [1, false]);
    const ids = new Set([...first.items, ...(await bank(ravi, '?limit=2&page=2')).body.items, ...last.items].map((q) => q.id));
    assert.equal(ids.size, 5); // no question is repeated or skipped across pages
  });

  test('anonymity: no author information anywhere, even for the anonymous post\'s questions', async () => {
    for (const body of [(await bank(asha)).body, (await frequent(asha)).body, (await hub(asha, 'tcs')).body]) {
      const json = JSON.stringify(body);
      assert.equal(/author/i.test(json), false);
      assert.equal(json.includes('Ravi') || json.includes('ravi@rvce.edu.in') || json.includes(ravi.id), false);
    }
    const anonQuestion = (await bank(asha)).body.items.find((q) => q.postId === p4.id);
    assert.ok(anonQuestion, 'the anonymous post\'s question is in the bank, just without its writer');
  });

  test('removed posts leave the bank', async () => {
    assert.equal((await ravi.agent.delete(`/api/posts/${p4.id}`).set(H)).status, 204);
    assert.equal((await bank(asha)).body.total, 4);
    assert.equal((await bank(asha, '?company=TCS')).body.total, 2);
  });

  test('frequent questions: a repeat across posts, spelling variants and merged companies', async () => {
    const res = await frequent(ravi);
    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 1); // only the ACID question was asked more than once
    const q = res.body.items[0];
    assert.deepEqual([q.text, q.count, q.lastYear], ['Explain ACID properties', 3, YEAR]);
    assert.deepEqual(q.companies, [{ slug: 'tcs', name: 'TCS', count: 2 }, { slug: 'tcs-digital', name: 'TCS Digital', count: 1 }]);
    assert.deepEqual(q.topics, ['dbms']);
    assert.equal(res.body.truncated, false);

    assert.equal((await frequent(ravi, '?minCount=1')).body.items.length, 3);
    assert.equal((await frequent(ravi, '?company=TCS')).body.items[0].count, 2);

    await merge(mod, TATA);
    assert.equal((await frequent(ravi, '?company=TCS')).body.items[0].count, 3); // the merge applies here too
  });
});

describe('login required', () => {
  test('logged-out requests are refused everywhere', async () => {
    const anon = request.agent(app);
    for (const path of ['/api/companies', '/api/companies/tcs', '/api/questions', '/api/questions/frequent']) {
      assert.equal((await anon.get(path).set(H)).status, 401, path);
    }
    assert.equal((await anon.post('/api/companies').set(H).send(TATA)).status, 401);
  });
});
