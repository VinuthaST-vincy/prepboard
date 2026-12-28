// End-to-end notification flows against a throwaway in-memory MongoDB (never your Atlas database).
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
const { Comment } = await import('../src/models/Comment.js');
const { Notification } = await import('../src/models/Notification.js');

const H = { 'X-Requested-With': 'prepboard' };
const PW = 'Passw0rd123';
const YEAR = new Date().getFullYear();
const sent = [];

let mongod;
let app;
let asha; // the post author
let ravi; // asks questions
let neha; // a third student
let mod; // moderator
let post; // asha's public TCS post
let round; // its first round id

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

const makePost = async (user, over = {}) => {
  const res = await user.agent.post('/api/posts').set(H).send({
    company: 'TCS', role: 'Associate', outcome: 'selected', difficulty: 'medium', year: YEAR,
    summary: 'A written summary of at least twenty characters.',
    rounds: [{ type: 'technical', description: 'Two technical interviews back to back.' }, { type: 'hr', description: 'Tell me about yourself and relocation.' }],
    ...over,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.post;
};

const ask = async (user, postId, body) => {
  const res = await user.agent.post(`/api/posts/${postId}/comments`).set(H).send(body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.comment;
};
const inbox = (user, qs = '') => user.agent.get(`/api/notifications${qs}`);
const count = async (user) => (await user.agent.get('/api/notifications/unread-count')).body.unreadCount;

before(async () => {
  mongod = await startTestMongo();
  await mongoose.connect(mongod.getUri(), { dbName: 'prepboard-test-notifications' });
  await Promise.all([User.init(), Otp.init(), RefreshToken.init(), AuditLog.init(), Post.init(), Comment.init(), Notification.init()]);
  setTransportForTests({ sendMail: async (mail) => void sent.push(mail) });
  app = createApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});

beforeEach(async () => {
  sent.length = 0;
  await Promise.all([User, Otp, RefreshToken, AuditLog, Post, Comment, Notification].map((m) => m.deleteMany({})));
  asha = await newUser('asha@rvce.edu.in', 'Asha Rao');
  ravi = await newUser('ravi@rvce.edu.in', 'Ravi Kumar');
  neha = await newUser('neha@rvce.edu.in', 'Neha Iyer');
  mod = await newUser('spc@rvce.edu.in', 'SPC Member');
  post = await makePost(asha);
  round = post.rounds[0].id;
});

describe('questions and replies', () => {
  test('a question tells the post author; the asker is told nothing', async () => {
    const q = await ask(ravi, post.id, { body: 'How hard was the coding part?', roundId: round });
    assert.equal(await count(asha), 1);
    assert.equal(await count(ravi), 0);

    const { items, unreadCount, total } = (await inbox(asha)).body;
    assert.deepEqual([unreadCount, total, items.length], [1, 1, 1]);
    assert.deepEqual(
      { type: items[0].type, postId: items[0].postId, commentId: items[0].commentId, roundId: items[0].roundId, company: items[0].company, byPostAuthor: items[0].byPostAuthor, read: items[0].read },
      { type: 'new_question', postId: post.id, commentId: q.id, roundId: round, company: 'TCS', byPostAuthor: false, read: false },
    );
    assert.equal(items[0].message, 'New question on your TCS post');
    assert.equal((await inbox(ravi)).body.total, 0);
  });

  test('the author\'s reply tells the asker and says it came from the author', async () => {
    const q = await ask(ravi, post.id, { body: 'How hard was the coding part?', roundId: round });
    const reply = await ask(asha, post.id, { body: 'Two medium problems.', parentId: q.id });

    const { items } = (await inbox(ravi)).body;
    assert.equal(items.length, 1);
    assert.deepEqual([items[0].type, items[0].byPostAuthor, items[0].commentId, items[0].roundId], ['reply_to_you', true, reply.id, round]);
    assert.equal(items[0].message, 'The author replied to your question on the TCS post');
    assert.equal(await count(asha), 1); // only the original question; her own reply told her nothing
  });

  test('another student replying: the asker is told, without the author wording; the post author is not', async () => {
    const q = await ask(ravi, post.id, { body: 'Did anyone else get this?' });
    await Notification.deleteMany({}); // forget the "new question" one so only the reply is judged
    await ask(neha, post.id, { body: 'Yes, I got it too.', parentId: q.id });

    const mine = (await inbox(ravi)).body.items;
    assert.equal(mine.length, 1);
    assert.deepEqual([mine[0].type, mine[0].byPostAuthor], ['reply_to_you', false]);
    assert.equal(mine[0].message, 'Someone replied to your comment on the TCS post');
    assert.equal((await inbox(asha)).body.total, 0); // replies by others do not ping the author again
    assert.equal((await inbox(neha)).body.total, 0);
  });

  test('nobody is notified about their own actions', async () => {
    await ask(asha, post.id, { body: 'A question on my own post' });
    const q = await ask(ravi, post.id, { body: 'My own question here' });
    await Notification.deleteMany({});
    await ask(ravi, post.id, { body: 'Replying to myself here', parentId: q.id });
    assert.equal(await Notification.countDocuments({}), 0);
  });
});

describe('anonymity is never broken by a notification', () => {
  test('an anonymous question and an anonymous post: nobody learns a name from any inbox', async () => {
    const anonPost = await makePost(asha, { company: 'Wipro', isAnonymous: true });
    const q = await ask(ravi, anonPost.id, { body: 'Was the salary negotiable?', isAnonymous: true });
    await ask(asha, anonPost.id, { body: 'A little, yes.', parentId: q.id });

    const ashaInbox = JSON.stringify((await inbox(asha)).body);
    const raviInbox = JSON.stringify((await inbox(ravi)).body);

    assert.equal(/Ravi|ravi@rvce/.test(ashaInbox) || ashaInbox.includes(ravi.id), false, 'the anonymous asker leaked to the post author');
    assert.equal(/Asha|asha@rvce/.test(raviInbox) || raviInbox.includes(asha.id), false, 'the anonymous author leaked to the asker');

    const reply = JSON.parse(raviInbox).items[0];
    assert.equal(reply.byPostAuthor, true); // the badge fact still travels, the person does not
    assert.equal(reply.message, 'The author replied to your question on the Wipro post');
  });

  test('a notification record has no actor in the database either', async () => {
    await ask(ravi, post.id, { body: 'Stored without a trace of me' });
    const stored = await Notification.findOne({}).lean();
    assert.equal(JSON.stringify(stored).includes(ravi.id), false);
    assert.deepEqual(Object.keys(stored).sort(), ['__v', '_id', 'byPostAuthor', 'comment', 'company', 'createdAt', 'post', 'readAt', 'recipient', 'roundId', 'type']);
  });
});

describe('managing my notifications', () => {
  test('unread filter, mark one read (idempotent), mark all read, counts always agree', async () => {
    for (let i = 1; i <= 3; i++) await ask(ravi, post.id, { body: `Question number ${i}` });
    assert.equal(await count(asha), 3);

    const first = (await inbox(asha)).body.items[0];
    const read = await asha.agent.patch(`/api/notifications/${first.id}/read`).set(H);
    assert.equal(read.status, 200);
    assert.equal(read.body.notification.read, true);
    assert.equal(await count(asha), 2);

    const stamp = (await Notification.findById(first.id).lean()).readAt.getTime();
    await new Promise((r) => setTimeout(r, 15));
    await asha.agent.patch(`/api/notifications/${first.id}/read`).set(H);
    assert.equal((await Notification.findById(first.id).lean()).readAt.getTime(), stamp); // the original read time stays

    const unread = (await inbox(asha, '?unread=true')).body;
    assert.deepEqual([unread.total, unread.items.length, unread.unreadCount], [2, 2, 2]);
    assert.ok(unread.items.every((n) => !n.read));
    assert.equal((await inbox(asha)).body.total, 3); // the full list still has all three

    const all = await asha.agent.post('/api/notifications/read-all').set(H);
    assert.deepEqual(all.body, { updated: 2 });
    assert.equal(await count(asha), 0);
    assert.equal((await inbox(asha, '?unread=true')).body.total, 0);
    assert.deepEqual((await asha.agent.post('/api/notifications/read-all').set(H)).body, { updated: 0 });
  });

  test('paging, newest first', async () => {
    for (let i = 1; i <= 5; i++) await ask(ravi, post.id, { body: `Question number ${i}` });
    const p1 = (await inbox(asha, '?limit=2&page=1')).body;
    const p3 = (await inbox(asha, '?limit=2&page=3')).body;
    assert.deepEqual([p1.items.length, p1.hasNext, p1.total], [2, true, 5]);
    assert.deepEqual([p3.items.length, p3.hasNext], [1, false]);
    const comments = await Comment.find({}).sort({ createdAt: -1, _id: -1 }).lean();
    assert.equal(p1.items[0].commentId, String(comments[0]._id)); // the newest comment first
  });

  test('delete my own; others cannot read, change or delete mine', async () => {
    await ask(ravi, post.id, { body: 'A question for asha' });
    const n = (await inbox(asha)).body.items[0];

    for (const other of [ravi, neha, mod]) {
      assert.equal((await other.agent.patch(`/api/notifications/${n.id}/read`).set(H)).status, 404);
      assert.equal((await other.agent.delete(`/api/notifications/${n.id}`).set(H)).status, 404);
      assert.equal((await inbox(other)).body.total, 0);
    }
    assert.equal((await Notification.findById(n.id).lean()).readAt, null); // untouched
    assert.equal(await Notification.countDocuments({ _id: n.id }), 1);

    assert.equal((await asha.agent.delete(`/api/notifications/${n.id}`).set(H)).status, 204);
    assert.equal((await asha.agent.delete(`/api/notifications/${n.id}`).set(H)).status, 404);
    assert.equal((await inbox(asha)).body.total, 0);
  });

  test('read-all only touches my own', async () => {
    await ask(ravi, post.id, { body: 'A question for asha' });
    const q = await ask(neha, post.id, { body: 'A question from neha' });
    await ask(asha, post.id, { body: 'Answering neha here', parentId: q.id }); // neha now has one too
    await asha.agent.post('/api/notifications/read-all').set(H);
    assert.equal(await count(asha), 0);
    assert.equal(await count(neha), 1);
  });
});

describe('moderator removals', () => {
  test('removing someone\'s comment tells its writer, without naming the moderator; own deletion tells nobody', async () => {
    const q = await ask(ravi, post.id, { body: 'A question that gets removed' });
    await Notification.deleteMany({});
    assert.equal((await mod.agent.delete(`/api/comments/${q.id}`).set(H)).status, 204);

    const { items } = (await inbox(ravi)).body;
    assert.equal(items.length, 1);
    assert.deepEqual([items[0].type, items[0].commentId, items[0].postId], ['comment_removed', q.id, post.id]);
    assert.equal(items[0].message, 'A moderator removed your comment on the TCS post');
    assert.equal(JSON.stringify(items).includes(mod.id) || /SPC|spc@/.test(JSON.stringify(items)), false);

    const own = await ask(ravi, post.id, { body: 'A question I delete myself' });
    await Notification.deleteMany({});
    assert.equal((await ravi.agent.delete(`/api/comments/${own.id}`).set(H)).status, 204);
    assert.equal(await Notification.countDocuments({}), 0);
  });

  test('removing someone\'s post tells its author; deleting your own post tells nobody', async () => {
    assert.equal((await mod.agent.delete(`/api/posts/${post.id}`).set(H)).status, 204);
    const { items } = (await inbox(asha)).body;
    assert.equal(items.length, 1);
    assert.deepEqual([items[0].type, items[0].postId, items[0].message], ['post_removed', post.id, 'A moderator removed your TCS post']);
    assert.equal(/SPC|spc@/.test(JSON.stringify(items)), false);

    const mine = await makePost(asha, { company: 'Zoho' });
    await Notification.deleteMany({});
    assert.equal((await asha.agent.delete(`/api/posts/${mine.id}`).set(H)).status, 204);
    assert.equal(await Notification.countDocuments({}), 0);
  });
});

describe('housekeeping', () => {
  test('notifications expire on their own after 90 days (a real expiry index exists)', async () => {
    const indexes = await Notification.collection.indexes();
    const ttl = indexes.find((i) => i.expireAfterSeconds !== undefined);
    assert.ok(ttl, 'no expiry index found');
    assert.equal(ttl.expireAfterSeconds, 90 * 24 * 60 * 60);
    assert.deepEqual(ttl.key, { createdAt: 1 });
  });

  test('logged-out requests are refused everywhere', async () => {
    const anon = request.agent(app);
    assert.equal((await anon.get('/api/notifications').set(H)).status, 401);
    assert.equal((await anon.get('/api/notifications/unread-count').set(H)).status, 401);
    assert.equal((await anon.post('/api/notifications/read-all').set(H)).status, 401);
  });
});
