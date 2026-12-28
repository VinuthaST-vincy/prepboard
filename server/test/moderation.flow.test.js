// End-to-end moderation flows against a throwaway in-memory MongoDB (never your Atlas database).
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
const { Report } = await import('../src/models/Report.js');

const H = { 'X-Requested-With': 'prepboard' };
const PW = 'Passw0rd123';
const YEAR = new Date().getFullYear();
const sent = [];

let mongod, app, asha, ravi, neha, mod, admin, post;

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
    rounds: [{ type: 'technical', description: 'Two technical interviews back to back.' }],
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
const reportPost = (user, id, body = { reason: 'spam' }) => user.agent.post(`/api/posts/${id}/report`).set(H).send(body);
const reportComment = (user, id, body = { reason: 'abusive' }) => user.agent.post(`/api/comments/${id}/report`).set(H).send(body);
const queue = (user, qs = '') => user.agent.get(`/api/admin/reports${qs}`);
const resolve = (user, id, body) => user.agent.post(`/api/admin/reports/${id}/resolve`).set(H).send(body);
const inbox = async (user) => (await user.agent.get('/api/notifications')).body.items;
const login = (email, password = PW) => request(app).post('/api/auth/login').set(H).send({ email, password });

before(async () => {
  mongod = await startTestMongo();
  await mongoose.connect(mongod.getUri(), { dbName: 'prepboard-test-moderation' });
  await Promise.all([User.init(), Otp.init(), RefreshToken.init(), AuditLog.init(), Post.init(), Comment.init(), Notification.init(), Report.init()]);
  setTransportForTests({ sendMail: async (mail) => void sent.push(mail) });
  app = createApp();
});
after(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});
beforeEach(async () => {
  sent.length = 0;
  await Promise.all([User, Otp, RefreshToken, AuditLog, Post, Comment, Notification, Report].map((m) => m.deleteMany({})));
  asha = await newUser('asha@rvce.edu.in', 'Asha Rao');
  ravi = await newUser('ravi@rvce.edu.in', 'Ravi Kumar');
  neha = await newUser('neha@rvce.edu.in', 'Neha Iyer');
  mod = await newUser('spc@rvce.edu.in', 'SPC Member');
  admin = await newUser('admin@rvce.edu.in', 'Vincy Admin');
  post = await makePost(asha, { isAnonymous: true });
});

describe('reporting', () => {
  test('a student can report a post once; the answer holds only their own report', async () => {
    const res = await reportPost(ravi, post.id, { reason: 'privacy', detail: 'names a person' });
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body.report).sort(), ['createdAt', 'id', 'reason', 'status']);
    assert.equal((await reportPost(ravi, post.id)).status, 409);
    assert.equal((await Report.countDocuments({})), 1);
  });
  test('you cannot report your own post or comment; missing and removed targets are 404', async () => {
    assert.equal((await reportPost(asha, post.id)).status, 403);
    const q = await ask(ravi, post.id, { body: 'How hard was the coding part?' });
    assert.equal((await reportComment(ravi, q.id)).status, 403);
    assert.equal((await reportPost(ravi, '665f1c2e8f1b2a0012345678')).status, 404);
    await asha.agent.delete(`/api/posts/${post.id}`).set(H);
    assert.equal((await reportPost(ravi, post.id)).status, 404);
  });
  test('students cannot see the queue; the author never learns who reported', async () => {
    await reportPost(ravi, post.id);
    assert.equal((await queue(ravi)).status, 403);
    assert.equal((await queue(asha)).status, 403);
    const mine = JSON.stringify((await asha.agent.get(`/api/posts/${post.id}`)).body);
    assert.equal(mine.includes('ravi'), false);
    assert.equal(mine.toLowerCase().includes('report'), false);
    assert.equal((await inbox(asha)).length, 0, 'a report alone notifies nobody');
  });
});

describe('the queue and resolving', () => {
  test('staff see reporter, real author (even when anonymous) and the count of open reports', async () => {
    await reportPost(ravi, post.id, { reason: 'spam' });
    await reportPost(neha, post.id, { reason: 'other', detail: 'looks fake to me' });
    const res = await queue(mod);
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 2);
    const item = res.body.items[0];
    assert.equal(item.reporter.email, 'ravi@rvce.edu.in');
    assert.equal(item.target.author.email, 'asha@rvce.edu.in');
    assert.equal(item.target.isAnonymous, true);
    assert.equal(item.openReportsOnTarget, 2);
  });
  test('removing closes every report on that post, hides the post and tells the author', async () => {
    const r1 = (await reportPost(ravi, post.id)).body.report;
    await reportPost(neha, post.id);
    const res = await resolve(mod, r1.id, { action: 'remove', note: 'spam' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.result, { action: 'remove', resolution: 'removed', resolvedReports: 2 });
    assert.equal((await queue(mod)).body.total, 0);
    assert.equal((await ravi.agent.get(`/api/posts/${post.id}`)).status, 404);
    const msgs = await inbox(asha);
    assert.equal(msgs[0].type, 'post_removed');
    assert.equal((await resolve(mod, r1.id, { action: 'dismiss' })).status, 409);
    assert.ok(await AuditLog.findOne({ action: 'report_resolved' }));
  });
  test('dismissing keeps the post and nobody is notified', async () => {
    const r1 = (await reportPost(ravi, post.id)).body.report;
    assert.equal((await resolve(mod, r1.id, { action: 'dismiss' })).status, 200);
    assert.equal((await ravi.agent.get(`/api/posts/${post.id}`)).status, 200);
    assert.equal((await inbox(asha)).length, 0);
    assert.equal((await queue(mod, '?status=dismissed')).body.total, 1);
  });
  test('a reported question can be removed and its replies go with it', async () => {
    const q = await ask(ravi, post.id, { body: 'Was there negative marking?' });
    await ask(asha, post.id, { body: 'No negative marking.', parentId: q.id });
    const r = (await reportComment(neha, q.id)).body.report;
    assert.equal((await resolve(mod, r.id, { action: 'remove' })).status, 200);
    assert.equal((await Post.findById(post.id)).commentCount, 0);
    assert.equal((await Comment.countDocuments({ status: 'removed' })), 2);
  });
  test('when the writer deleted it already, the report just closes as already_removed', async () => {
    const q = await ask(ravi, post.id, { body: 'Was there negative marking?' });
    const r = (await reportComment(neha, q.id)).body.report;
    await ravi.agent.delete(`/api/comments/${q.id}`).set(H);
    const res = await resolve(mod, r.id, { action: 'remove' });
    assert.equal(res.body.result.resolution, 'already_removed');
  });
});

describe('restoring', () => {
  test('a moderator-removed post can be restored: visible again, author told', async () => {
    const r = (await reportPost(ravi, post.id)).body.report;
    await resolve(mod, r.id, { action: 'remove' });
    const listed = (await mod.agent.get('/api/admin/removed')).body;
    assert.equal(listed.items[0].canRestore, true);
    assert.equal((await mod.agent.post(`/api/admin/posts/${post.id}/restore`).set(H)).status, 200);
    assert.equal((await ravi.agent.get(`/api/posts/${post.id}`)).status, 200);
    assert.ok((await inbox(asha)).some((n) => n.type === 'post_restored'));
    assert.equal((await mod.agent.post(`/api/admin/posts/${post.id}/restore`).set(H)).status, 409);
  });
  test('a post its author deleted can NOT be restored by staff', async () => {
    await asha.agent.delete(`/api/posts/${post.id}`).set(H);
    const listed = (await mod.agent.get('/api/admin/removed')).body;
    assert.equal(listed.items[0].canRestore, false);
    const res = await mod.agent.post(`/api/admin/posts/${post.id}/restore`).set(H);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'NOT_RESTORABLE');
  });
  test('restoring a question brings back its thread and the comment count; earlier self-deleted replies stay gone', async () => {
    const q = await ask(ravi, post.id, { body: 'Was there negative marking?' });
    const keep = await ask(asha, post.id, { body: 'Reply that will be self-deleted.', parentId: q.id });
    await ask(neha, post.id, { body: 'Another reply here.', parentId: q.id });
    await asha.agent.delete(`/api/comments/${keep.id}`).set(H);
    assert.equal((await Post.findById(post.id)).commentCount, 2);

    await mod.agent.delete(`/api/comments/${q.id}`).set(H);
    assert.equal((await Post.findById(post.id)).commentCount, 0);

    const res = await mod.agent.post(`/api/admin/comments/${q.id}/restore`).set(H);
    assert.equal(res.status, 200);
    assert.equal(res.body.comment.restoredReplies, 1);
    assert.equal((await Post.findById(post.id)).commentCount, 2);
    assert.equal((await Comment.findById(keep.id)).status, 'removed');
  });
  test('a comment cannot be restored while its post is removed', async () => {
    const q = await ask(ravi, post.id, { body: 'Was there negative marking?' });
    await mod.agent.delete(`/api/comments/${q.id}`).set(H);
    await mod.agent.delete(`/api/posts/${post.id}`).set(H);
    const res = await mod.agent.post(`/api/admin/comments/${q.id}/restore`).set(H);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'POST_REMOVED');
  });
});

describe('admin account tools', () => {
  test('only admins list users; passwords never appear', async () => {
    assert.equal((await mod.agent.get('/api/admin/users')).status, 403);
    const res = await admin.agent.get('/api/admin/users?q=ravi');
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 1);
    assert.equal(JSON.stringify(res.body).toLowerCase().includes('passwordhash'), false);
    assert.equal((await admin.agent.get('/api/admin/users?q=.*')).body.total, 0, 'regex characters are literal');
  });
  test('promoting survives the next login even though the email is not in MODERATOR_EMAILS', async () => {
    const res = await admin.agent.patch(`/api/admin/users/${ravi.id}/role`).set(H).send({ role: 'moderator' });
    assert.equal(res.body.user.role, 'moderator');
    await login('ravi@rvce.edu.in');
    assert.equal((await User.findById(ravi.id)).role, 'moderator');
    assert.equal((await ravi.agent.get('/api/admin/reports')).status, 200);
    // and demoting a staff member from the env list sticks too
    await admin.agent.patch(`/api/admin/users/${mod.id}/role`).set(H).send({ role: 'student' });
    await login('spc@rvce.edu.in');
    assert.equal((await User.findById(mod.id)).role, 'student');
  });
  test('admins cannot be changed or suspended, and nobody changes themselves', async () => {
    assert.equal((await admin.agent.patch(`/api/admin/users/${admin.id}/role`).set(H).send({ role: 'student' })).status, 403);
    assert.equal((await admin.agent.post(`/api/admin/users/${admin.id}/suspend`).set(H).send({})).status, 403);
    assert.equal((await admin.agent.patch(`/api/admin/users/${ravi.id}/role`).set(H).send({ role: 'admin' })).status, 400);
  });
  test('suspending locks the account out at once: session, login and refresh; unsuspending restores it', async () => {
    assert.equal((await ravi.agent.get('/api/posts')).status, 200);
    const res = await admin.agent.post(`/api/admin/users/${ravi.id}/suspend`).set(H).send({ reason: 'abuse' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.isSuspended, true);

    const blocked = await ravi.agent.get('/api/posts');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error.code, 'ACCOUNT_SUSPENDED');
    assert.equal((await ravi.agent.post('/api/auth/refresh').set(H)).status, 401);
    const wrongPw = await login('ravi@rvce.edu.in', 'Wrong-pass-1');
    assert.equal(wrongPw.status, 401, 'a wrong password learns nothing about suspension');
    const right = await login('ravi@rvce.edu.in');
    assert.equal(right.status, 403);
    assert.equal(right.body.error.code, 'ACCOUNT_SUSPENDED');
    assert.equal((await admin.agent.get('/api/admin/users?suspended=true')).body.total, 1);

    assert.equal((await admin.agent.post(`/api/admin/users/${ravi.id}/unsuspend`).set(H)).status, 200);
    assert.equal((await login('ravi@rvce.edu.in')).status, 200);
    for (const a of ['user_suspended', 'user_unsuspended']) assert.ok(await AuditLog.findOne({ action: a }), a);
  });
  test('content of a suspended user stays; their content can still be reported', async () => {
    await admin.agent.post(`/api/admin/users/${asha.id}/suspend`).set(H).send({});
    assert.equal((await neha.agent.get(`/api/posts/${post.id}`)).status, 200);
    assert.equal((await reportPost(neha, post.id)).status, 201);
  });
});
