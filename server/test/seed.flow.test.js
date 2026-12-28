// The seeder against a throwaway in-memory MongoDB (never your Atlas database).
// Run with:  npm run test:flow
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const mongoose = (await import('mongoose')).default;
const { startTestMongo } = await import('../testSupport/mongo.js');
const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const models = await Promise.all(
  ['User', 'Post', 'Comment', 'HelpfulVote', 'Bookmark', 'Folder', 'Notification', 'Report', 'RefreshToken'].map(async (n) => (await import(`../src/models/${n}.js`))[n]),
);
const [User, Post, Comment, HelpfulVote, Bookmark, Folder, Notification, Report, RefreshToken] = models;
const { runSeed, clearSeed } = await import('../src/seed/seeder.js');
const { USERS, POSTS, COMMENTS, HELPFUL, SEED_PASSWORD, seedEmail } = await import('../src/seed/data.js');

const H = { 'X-Requested-With': 'prepboard' };
let mongod;
let app;

before(async () => {
  mongod = await startTestMongo();
  await mongoose.connect(mongod.getUri(), { dbName: 'prepboard-test-seed' });
  await Promise.all(models.map((m) => m.init()));
  app = createApp();
});
after(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});
beforeEach(async () => {
  await Promise.all(models.map((m) => m.deleteMany({})));
});

const loginAs = async (key) => {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').set(H).send({ email: seedEmail(key), password: SEED_PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return agent;
};

describe('seeding', () => {
  test('creates the accounts, posts, comments and votes described in the data', async () => {
    const r = await runSeed();
    assert.deepEqual(r, {
      removedPreviousUsers: 0,
      users: USERS.length,
      posts: POSTS.length,
      comments: COMMENTS.reduce((n, c) => n + 1 + c.replies.length, 0),
      helpfulVotes: HELPFUL.length,
    });
    assert.equal(await User.countDocuments({}), USERS.length);
    assert.equal(await Post.countDocuments({}), POSTS.length);
    assert.equal(await Comment.countDocuments({}), r.comments);
    assert.equal(await HelpfulVote.countDocuments({}), HELPFUL.length);
  });
  test('counters agree with the stored rows (it went through the real services)', async () => {
    await runSeed();
    for (const post of await Post.find({}).lean()) {
      assert.equal(post.commentCount, await Comment.countDocuments({ post: post._id, status: 'published' }), post.company);
      assert.equal(post.helpfulCount, await HelpfulVote.countDocuments({ post: post._id }), post.company);
    }
  });
  test('running it twice leaves exactly one copy', async () => {
    await runSeed();
    const second = await runSeed();
    assert.equal(second.removedPreviousUsers, USERS.length);
    assert.equal(await User.countDocuments({}), USERS.length);
    assert.equal(await Post.countDocuments({}), POSTS.length);
    assert.equal(await Comment.countDocuments({}), second.comments);
  });
  test('demo accounts can really log in; the moderator is a moderator and locked', async () => {
    await runSeed();
    const mod = await loginAs('mod');
    assert.equal((await mod.get('/api/admin/reports')).status, 200);
    assert.equal((await User.findOne({ email: seedEmail('mod') })).roleLocked, true);
    const asha = await loginAs('asha');
    assert.equal((await asha.get('/api/admin/reports')).status, 403);
  });
  test('the anonymous demo post hides its author from other students, and the author reply is badged', async () => {
    await runSeed();
    const ravi = await loginAs('ravi');
    const feed = (await ravi.get('/api/posts?limit=50')).body.items;
    const wipro = feed.find((p) => p.company === 'Wipro');
    assert.ok(wipro);
    assert.equal(JSON.stringify(wipro).includes('Neha'), false);
    const tcs = feed.find((p) => p.company === 'TCS');
    const thread = (await ravi.get(`/api/posts/${tcs.id}/comments`)).body.items;
    const replies = thread.flatMap((q) => q.replies);
    assert.ok(replies.some((r) => r.isPostAuthor === true), 'Asha is the post author');
    assert.ok(replies.some((r) => r.isPostAuthor === false));
  });
  test('"TCS" and "TCS Digital" can be browsed as one company hub', async () => {
    await runSeed();
    const ravi = await loginAs('ravi');
    const res = await ravi.get('/api/posts?company=TCS&limit=50');
    assert.equal(res.status, 200);
    assert.ok(res.body.total >= 1);
  });
});

describe('clearing', () => {
  test('removes only the demo data and leaves real students and their posts alone', async () => {
    const real = await User.create({ name: 'Real Student', email: 'real@rvce.edu.in', passwordHash: 'x', isVerified: true });
    const realPost = await Post.create({
      author: real._id, company: 'Zoho', role: 'Dev', outcome: 'selected', year: 2025, difficulty: 'easy',
      summary: 'A real post that the seed must never touch.', rounds: [{ type: 'technical', description: 'A real technical round.' }],
    });
    await runSeed();
    // a real student comments on a demo post: it goes with that post
    const tcs = await Post.findOne({ company: 'TCS' });
    await Comment.create({ post: tcs._id, author: real._id, body: 'A real comment on a demo post.' });
    await Bookmark.create({ owner: real._id, post: realPost._id });

    assert.equal(await clearSeed(), USERS.length);
    assert.equal(await User.countDocuments({}), 1);
    assert.equal(await Post.countDocuments({}), 1);
    assert.ok(await Post.findById(realPost._id));
    assert.equal(await Comment.countDocuments({}), 0, 'comments on demo posts are removed with them');
    assert.equal(await Bookmark.countDocuments({}), 1, 'the real bookmark on the real post stays');
    for (const m of [HelpfulVote, Folder, Notification, Report, RefreshToken]) assert.equal(await m.countDocuments({}), 0, m.modelName);
  });
  test('clearing with nothing to clear is a no-op', async () => {
    assert.equal(await clearSeed(), 0);
  });
});
