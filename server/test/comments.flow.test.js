// End-to-end Q&A thread flows against a throwaway in-memory MongoDB (never your Atlas database).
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

const H = { 'X-Requested-With': 'prepboard' };
const PW = 'Passw0rd123';
const YEAR = new Date().getFullYear();
const sent = [];

let mongod;
let app;
let asha; // the post's author
let ravi; // another student
let mod; // moderator
let post; // the post under discussion (public, by asha)
let r1; // id of its first round
let r2; // id of its second round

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

const samplePost = (over = {}) => ({
  company: 'TCS Digital',
  role: 'Digital Associate',
  outcome: 'selected',
  difficulty: 'medium',
  year: YEAR,
  summary: 'Three rounds: an online test, a technical interview and HR.',
  rounds: [
    { type: 'online_assessment', description: 'Aptitude and coding, 90 minutes in total.' },
    { type: 'technical', questions: [{ text: 'Explain ACID properties', topics: ['dbms'] }] },
    { type: 'hr', description: 'Tell me about yourself and relocation.' },
  ],
  ...over,
});

const makePost = (user, over) => user.agent.post('/api/posts').set(H).send(samplePost(over));
const ask = (user, postId, body) => user.agent.post(`/api/posts/${postId}/comments`).set(H).send(body);
const thread = (user, postId, qs = '') => user.agent.get(`/api/posts/${postId}/comments${qs}`);
const postNow = async (user, postId = post.id) => (await user.agent.get(`/api/posts/${postId}`)).body.post;

before(async () => {
  mongod = await startTestMongo();
  await mongoose.connect(mongod.getUri(), { dbName: 'prepboard-test-comments' });
  await Promise.all([User.init(), Otp.init(), RefreshToken.init(), AuditLog.init(), Post.init(), Comment.init()]);
  setTransportForTests({ sendMail: async (mail) => void sent.push(mail) });
  app = createApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});

beforeEach(async () => {
  sent.length = 0;
  await Promise.all([User.deleteMany({}), Otp.deleteMany({}), RefreshToken.deleteMany({}), AuditLog.deleteMany({}), Post.deleteMany({}), Comment.deleteMany({})]);
  asha = await newUser('asha@rvce.edu.in', 'Asha Rao');
  ravi = await newUser('ravi@rvce.edu.in', 'Ravi Kumar');
  mod = await newUser('spc@rvce.edu.in', 'SPC Member');
  const res = await makePost(asha);
  assert.equal(res.status, 201);
  post = res.body.post;
  [r1, r2] = post.rounds.map((r) => r.id);
});

describe('questions and the Verified Author Reply badge', () => {
  test('a student asks on a round; the post author replies with the badge', async () => {
    const q = await ask(ravi, post.id, { body: 'How hard was the coding part?', roundId: r1 });
    assert.equal(q.status, 201);
    assert.equal(q.body.comment.roundId, r1);
    assert.equal(q.body.comment.isPostAuthor, false);
    assert.equal(q.body.comment.isMine, true);
    assert.equal(q.body.comment.author.name, 'Ravi Kumar');
    assert.equal(JSON.stringify(q.body).includes('ravi@rvce.edu.in'), false, 'the writer\'s email must not be exposed');

    const a = await ask(asha, post.id, { body: 'Two medium problems, arrays and strings.', parentId: q.body.comment.id });
    assert.equal(a.status, 201);
    assert.equal(a.body.comment.isPostAuthor, true);
    assert.equal(a.body.comment.roundId, r1); // inherited from the question
    assert.equal(a.body.comment.parentId, q.body.comment.id);

    const list = await thread(ravi, post.id);
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 1);
    assert.equal(list.body.items[0].replies.length, 1);
    assert.equal(list.body.items[0].replies[0].isPostAuthor, true);
    assert.equal(list.body.items[0].replies[0].isMine, false);
  });

  test('another student answering never gets the badge, even by claiming it', async () => {
    const q = await ask(asha, post.id, { body: 'Anyone else face this question?' });
    const claim = await ask(ravi, post.id, { body: 'Yes, I did.', parentId: q.body.comment.id, byPostAuthor: true });
    assert.equal(claim.status, 400); // rejected outright
    const ok = await ask(ravi, post.id, { body: 'Yes, I did.', parentId: q.body.comment.id });
    assert.equal(ok.body.comment.isPostAuthor, false);
    const stored = await Comment.findById(ok.body.comment.id).lean();
    assert.equal(stored.byPostAuthor, false);
  });

  test('replying to a reply is rejected (one level only)', async () => {
    const q = await ask(ravi, post.id, { body: 'A question here' });
    const reply = await ask(asha, post.id, { body: 'A reply here', parentId: q.body.comment.id });
    const deeper = await ask(ravi, post.id, { body: 'A reply to a reply', parentId: reply.body.comment.id });
    assert.equal(deeper.status, 400);
  });

  test('a round from another post, or a parent from another post, is rejected', async () => {
    const other = (await makePost(asha, { company: 'Infosys' })).body.post;
    assert.equal((await ask(ravi, post.id, { body: 'Wrong round', roundId: other.rounds[0].id })).status, 400);
    const q = await ask(ravi, other.id, { body: 'A question on the other post' });
    assert.equal((await ask(asha, post.id, { body: 'Cross-post reply', parentId: q.body.comment.id })).status, 404);
  });
});

describe('anonymity', () => {
  test('anonymous question: hidden from the post author and other students, visible to a moderator', async () => {
    const q = await ask(ravi, post.id, { body: 'Was the salary negotiable?', isAnonymous: true });
    assert.equal(q.body.comment.author, null);
    assert.equal(q.body.comment.isMine, true); // the writer still knows it is theirs

    for (const viewer of [asha, ravi]) {
      const items = (await thread(viewer, post.id)).body.items;
      assert.equal(items[0].author, null);
      assert.equal(JSON.stringify(items).includes('Ravi'), false);
      assert.equal(JSON.stringify(items).includes('ravi@rvce.edu.in'), false);
    }
    const asMod = (await thread(mod, post.id)).body.items;
    assert.equal(asMod[0].authorForModeration.email, 'ravi@rvce.edu.in');
  });

  test('anonymous POST: the author\'s replies keep the badge but not the name', async () => {
    const anon = (await makePost(asha, { company: 'Wipro', isAnonymous: true })).body.post;
    const q = await ask(ravi, anon.id, { body: 'Which round was hardest?' });
    const a = await ask(asha, anon.id, { body: 'The technical one.', parentId: q.body.comment.id });
    assert.equal(a.body.comment.isPostAuthor, true);
    assert.equal(a.body.comment.author, null);
    const body = JSON.stringify((await thread(ravi, anon.id)).body);
    assert.equal(body.includes('Asha'), false);
    assert.equal(body.includes('asha@rvce.edu.in'), false);
  });

  test('a student who answers on someone else\'s anonymous post is NOT hidden unless they choose to be', async () => {
    const anon = (await makePost(asha, { company: 'Wipro', isAnonymous: true })).body.post;
    const q = await ask(ravi, anon.id, { body: 'A question about it' });
    assert.equal(q.body.comment.author.name, 'Ravi Kumar');
  });
});

describe('listing', () => {
  test('filters by round, pages the questions, and orders oldest first', async () => {
    for (let i = 1; i <= 5; i++) await ask(ravi, post.id, { body: `Round one question ${i}`, roundId: r1 });
    await ask(ravi, post.id, { body: 'A round two question', roundId: r2 });
    await ask(ravi, post.id, { body: 'A general question' });

    const only1 = await thread(asha, post.id, `?roundId=${r1}`);
    assert.equal(only1.body.total, 5);
    assert.ok(only1.body.items.every((c) => c.roundId === r1));

    const p1 = await thread(asha, post.id, '?limit=2&page=1');
    const p3 = await thread(asha, post.id, '?limit=2&page=3');
    assert.equal(p1.body.items.length, 2);
    assert.equal(p1.body.total, 7);
    assert.equal(p1.body.hasNext, true);
    assert.equal(p3.body.items.length, 2);
    assert.equal(p3.body.hasNext, true); // page 4 holds the 7th
    assert.equal(p1.body.items[0].body, 'Round one question 1');
  });

  test('commentCount on the post tracks questions AND replies', async () => {
    const q = await ask(ravi, post.id, { body: 'A question here' });
    await ask(asha, post.id, { body: 'A reply here', parentId: q.body.comment.id });
    assert.equal((await postNow(asha)).commentCount, 2);
  });
});

describe('editing', () => {
  test('the writer can edit inside 15 minutes; editedAt is set', async () => {
    const q = await ask(ravi, post.id, { body: 'A typo in my questoin' });
    const res = await ravi.agent.patch(`/api/comments/${q.body.comment.id}`).set(H).send({ body: 'A typo in my question' });
    assert.equal(res.status, 200);
    assert.equal(res.body.comment.body, 'A typo in my question');
    assert.ok(res.body.comment.editedAt);
  });

  test('after 15 minutes the edit is refused (createdAt backdated)', async () => {
    const q = await ask(ravi, post.id, { body: 'An old question here' });
    // createdAt is immutable in Mongoose (timestamps), so Comment.updateOne would silently ignore it.
    // The raw collection bypasses that protection, which is exactly what a time-travel test needs.
    const backdated = await Comment.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(q.body.comment.id) },
      { $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } },
    );
    assert.equal(backdated.modifiedCount, 1, 'the backdating itself must work, or this test proves nothing');
    const res = await ravi.agent.patch(`/api/comments/${q.body.comment.id}`).set(H).send({ body: 'Trying to change it' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'EDIT_WINDOW_CLOSED');
  });

  test('nobody else can edit: not the post author, not a moderator', async () => {
    const q = await ask(ravi, post.id, { body: 'My own question here' });
    for (const other of [asha, mod]) {
      const res = await other.agent.patch(`/api/comments/${q.body.comment.id}`).set(H).send({ body: 'Rewritten by someone' });
      assert.equal(res.status, 403);
    }
    assert.equal((await Comment.findById(q.body.comment.id).lean()).body, 'My own question here');
  });
});

describe('deleting', () => {
  test('the writer deletes a question: replies go with it, the count drops, it is audited', async () => {
    const q = await ask(ravi, post.id, { body: 'A question to delete' });
    await ask(asha, post.id, { body: 'First reply here', parentId: q.body.comment.id });
    await ask(asha, post.id, { body: 'Second reply here', parentId: q.body.comment.id });
    await ask(ravi, post.id, { body: 'A different question' });
    assert.equal((await postNow(asha)).commentCount, 4);

    const del = await ravi.agent.delete(`/api/comments/${q.body.comment.id}`).set(H);
    assert.equal(del.status, 204);

    const list = (await thread(asha, post.id)).body;
    assert.equal(list.total, 1);
    assert.equal(list.items[0].body, 'A different question');
    assert.equal((await postNow(asha)).commentCount, 1);

    const log = await AuditLog.findOne({ action: 'comment_deleted' }).lean();
    assert.equal(String(log.actor), ravi.id);
    assert.equal(log.meta.cascaded, 2);

    assert.equal((await ravi.agent.delete(`/api/comments/${q.body.comment.id}`).set(H)).status, 404); // already gone
  });

  test('deleting only a reply leaves the question and its other replies', async () => {
    const q = await ask(ravi, post.id, { body: 'A question stays' });
    const a = await ask(asha, post.id, { body: 'A reply to remove', parentId: q.body.comment.id });
    await ask(asha, post.id, { body: 'A reply that stays', parentId: q.body.comment.id });
    assert.equal((await asha.agent.delete(`/api/comments/${a.body.comment.id}`).set(H)).status, 204);
    const items = (await thread(ravi, post.id)).body.items;
    assert.equal(items.length, 1);
    assert.equal(items[0].replies.length, 1);
    assert.equal((await postNow(asha)).commentCount, 2);
  });

  test('a moderator can remove any comment; it is audited as a staff action', async () => {
    const q = await ask(ravi, post.id, { body: 'A rude question here' });
    assert.equal((await mod.agent.delete(`/api/comments/${q.body.comment.id}`).set(H)).status, 204);
    const log = await AuditLog.findOne({ action: 'comment_removed_by_staff' }).lean();
    assert.equal(String(log.actor), mod.id);
    assert.equal((await thread(ravi, post.id)).body.total, 0);
  });

  test('another student, even the post author, cannot delete someone else\'s comment', async () => {
    const q = await ask(ravi, post.id, { body: 'Not yours to delete' });
    assert.equal((await asha.agent.delete(`/api/comments/${q.body.comment.id}`).set(H)).status, 403);
    assert.equal((await thread(ravi, post.id)).body.total, 1);
  });
});

describe('questions stay attached when the post is edited', () => {
  test('a round sent back with its id keeps its comments', async () => {
    await ask(ravi, post.id, { body: 'A question on round one', roundId: r1 });
    const edit = await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({
      rounds: [
        { id: r1, type: 'online_assessment', description: 'Aptitude and coding, reworded after the edit.' },
        { type: 'hr', description: 'A brand new HR round description.' },
      ],
    });
    assert.equal(edit.status, 200);
    assert.equal(edit.body.post.rounds[0].id, r1);
    assert.notEqual(edit.body.post.rounds[1].id, r2);

    const list = (await thread(asha, post.id, `?roundId=${r1}`)).body;
    assert.equal(list.total, 1);
    assert.equal(list.items[0].roundMissing, false);
  });

  test('a round dropped by the edit leaves its comments visible, flagged roundMissing', async () => {
    await ask(ravi, post.id, { body: 'A question on round two', roundId: r2 });
    await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({
      rounds: [{ id: r1, type: 'online_assessment', description: 'Only one round remains after this.' }],
    });
    const items = (await thread(ravi, post.id)).body.items;
    assert.equal(items.length, 1);
    assert.equal(items[0].roundMissing, true);
  });

  test('an unknown id is treated as a new round, never as someone else\'s', async () => {
    const edit = await asha.agent.patch(`/api/posts/${post.id}`).set(H).send({
      rounds: [{ id: 'f'.repeat(24), type: 'hr', description: 'Pretending to reuse an id.' }],
    });
    assert.equal(edit.status, 200);
    assert.notEqual(edit.body.post.rounds[0].id, 'f'.repeat(24));
  });
});

describe('removed posts', () => {
  test('once the post is deleted, students get 404 on its thread and cannot add to it; a moderator can still read', async () => {
    await ask(ravi, post.id, { body: 'A question before deletion' });
    assert.equal((await asha.agent.delete(`/api/posts/${post.id}`).set(H)).status, 204);
    assert.equal((await thread(ravi, post.id)).status, 404);
    assert.equal((await ask(ravi, post.id, { body: 'Too late to ask' })).status, 404);
    assert.equal((await ask(mod, post.id, { body: 'Moderators cannot add either' })).status, 404);
    assert.equal((await thread(mod, post.id)).status, 200);
  });

  test('a missing post is a clean 404', async () => {
    const ghost = new mongoose.Types.ObjectId().toString();
    assert.equal((await thread(ravi, ghost)).status, 404);
    assert.equal((await ask(ravi, ghost, { body: 'Nobody home here' })).status, 404);
  });
});

describe('login required', () => {
  test('logged-out requests are refused', async () => {
    const q = await ask(ravi, post.id, { body: 'A question to find' });
    const anon = request.agent(app);
    assert.equal((await anon.get(`/api/posts/${post.id}/comments`).set(H)).status, 401);
    assert.equal((await anon.post(`/api/posts/${post.id}/comments`).set(H).send({ body: 'Sneaky anonymous' })).status, 401);
    assert.equal((await anon.delete(`/api/comments/${q.body.comment.id}`).set(H)).status, 401);
  });
});
