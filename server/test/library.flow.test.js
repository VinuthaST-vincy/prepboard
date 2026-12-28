// End-to-end flows for folders, bookmarks and helpful votes against a throwaway in-memory MongoDB
// (never your Atlas database). Run with:  npm run test:flow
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
const { Folder } = await import('../src/models/Folder.js');
const { Bookmark } = await import('../src/models/Bookmark.js');
const { HelpfulVote } = await import('../src/models/HelpfulVote.js');

const H = { 'X-Requested-With': 'prepboard' };
const PW = 'Passw0rd123';
const YEAR = new Date().getFullYear();
const sent = [];

let mongod;
let app;
let asha; // the author of the posts
let ravi; // the student who builds a library
let mod; // moderator
let post; // asha's public post
let post2; // asha's second post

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
  rounds: [{ type: 'online_assessment', description: 'Aptitude and coding, 90 minutes in total.' }, { type: 'hr', description: 'Tell me about yourself and relocation.' }],
  ...over,
});

const makePost = async (user, over) => {
  const res = await user.agent.post('/api/posts').set(H).send(samplePost(over));
  assert.equal(res.status, 201);
  return res.body.post;
};
const newFolder = (user, name, extra = {}) => user.agent.post('/api/folders').set(H).send({ name, ...extra });
const save = (user, postId, body = {}) => user.agent.put(`/api/posts/${postId}/bookmark`).set(H).send(body);
const saved = (user, qs = '') => user.agent.get(`/api/bookmarks${qs}`);
const vote = (user, postId) => user.agent.put(`/api/posts/${postId}/helpful`).set(H);
const unvote = (user, postId) => user.agent.delete(`/api/posts/${postId}/helpful`).set(H);
const postNow = async (user, id) => (await user.agent.get(`/api/posts/${id}`)).body.post;

before(async () => {
  mongod = await startTestMongo();
  await mongoose.connect(mongod.getUri(), { dbName: 'prepboard-test-library' });
  await Promise.all([User.init(), Otp.init(), RefreshToken.init(), AuditLog.init(), Post.init(), Folder.init(), Bookmark.init(), HelpfulVote.init()]);
  setTransportForTests({ sendMail: async (mail) => void sent.push(mail) });
  app = createApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});

beforeEach(async () => {
  sent.length = 0;
  await Promise.all([User, Otp, RefreshToken, AuditLog, Post, Folder, Bookmark, HelpfulVote].map((m) => m.deleteMany({})));
  asha = await newUser('asha@rvce.edu.in', 'Asha Rao');
  ravi = await newUser('ravi@rvce.edu.in', 'Ravi Kumar');
  mod = await newUser('spc@rvce.edu.in', 'SPC Member');
  post = await makePost(asha);
  post2 = await makePost(asha, { company: 'Infosys' });
});

describe('folders', () => {
  test('create, list with counts, rename, and names are unique per student ignoring case', async () => {
    const created = await newFolder(ravi, 'Revise Before TCS', { description: 'Round-wise notes' });
    assert.equal(created.status, 201);
    assert.equal(created.body.folder.name, 'Revise Before TCS');
    assert.equal(created.body.folder.bookmarkCount, 0);
    assert.equal(JSON.stringify(created.body).includes('nameKey'), false);

    const dup = await newFolder(ravi, 'revise before tcs');
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'FOLDER_EXISTS');

    // Another student may use the same name: uniqueness is per owner.
    assert.equal((await newFolder(asha, 'Revise Before TCS')).status, 201);

    const dbms = await newFolder(ravi, 'DBMS');
    await save(ravi, post.id, { folderId: created.body.folder.id });
    await save(ravi, post2.id, { folderId: created.body.folder.id });
    await save(ravi, post.id); // Unsorted

    const list = (await ravi.agent.get('/api/folders')).body;
    assert.deepEqual(list.items.map((f) => [f.name, f.bookmarkCount]), [['DBMS', 0], ['Revise Before TCS', 2]]); // A-Z
    assert.equal(list.unsortedCount, 1);

    const renamed = await ravi.agent.patch(`/api/folders/${dbms.body.folder.id}`).set(H).send({ name: 'Database Systems' });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.folder.name, 'Database Systems');
    const clash = await ravi.agent.patch(`/api/folders/${dbms.body.folder.id}`).set(H).send({ name: 'REVISE BEFORE TCS' });
    assert.equal(clash.status, 409);
    // Renaming to a different case of its OWN name is fine.
    assert.equal((await ravi.agent.patch(`/api/folders/${dbms.body.folder.id}`).set(H).send({ name: 'database systems' })).status, 200);
  });

  test('folders are private: others cannot see, rename, delete or save into them', async () => {
    const f = (await newFolder(ravi, 'Private prep')).body.folder;
    assert.equal((await asha.agent.get('/api/folders')).body.items.length, 0);
    assert.equal((await asha.agent.patch(`/api/folders/${f.id}`).set(H).send({ name: 'Mine now' })).status, 404);
    assert.equal((await asha.agent.delete(`/api/folders/${f.id}`).set(H)).status, 404);
    assert.equal((await save(asha, post.id, { folderId: f.id })).status, 404);
    assert.equal((await mod.agent.delete(`/api/folders/${f.id}`).set(H)).status, 404); // not even moderators
    assert.equal(await Folder.countDocuments({ _id: f.id }), 1);
    assert.equal(await Bookmark.countDocuments({}), 0);
  });

  test('at most 30 folders', async () => {
    for (let i = 1; i <= 30; i++) assert.equal((await newFolder(ravi, `Folder ${i}`)).status, 201);
    const over = await newFolder(ravi, 'One too many');
    assert.equal(over.status, 409);
    assert.equal(over.body.error.code, 'FOLDER_LIMIT');
    assert.equal((await newFolder(asha, 'Asha is unaffected')).status, 201);
  });

  test('deleting a folder moves its posts to Unsorted and merges a post that is already there', async () => {
    const f = (await newFolder(ravi, 'Temporary')).body.folder;
    await save(ravi, post.id, { folderId: f.id, note: 'in folder' });
    await save(ravi, post2.id, { folderId: f.id });
    await save(ravi, post.id); // post is ALSO already Unsorted

    const del = await ravi.agent.delete(`/api/folders/${f.id}`).set(H);
    assert.equal(del.status, 200);
    assert.deepEqual(del.body, { movedToUnsorted: 1, mergedDuplicates: 1 });

    assert.equal(await Folder.countDocuments({ _id: f.id }), 0);
    const unsorted = (await saved(ravi, '?folderId=unsorted')).body;
    assert.equal(unsorted.total, 2);
    assert.deepEqual(unsorted.items.map((i) => i.post.id).sort(), [post.id, post2.id].sort());
    assert.ok(unsorted.items.every((i) => i.folderId === null));
  });
});

describe('bookmarks', () => {
  test('save is idempotent: 201 the first time, 200 after, still one row; a new note replaces the old', async () => {
    const first = await save(ravi, post.id, { note: 'ask about the coding round' });
    assert.equal(first.status, 201);
    assert.equal(first.body.bookmark.folderId, null);
    assert.equal(first.body.bookmark.note, 'ask about the coding round');

    const again = await save(ravi, post.id);
    assert.equal(again.status, 200);
    assert.equal(again.body.bookmark.id, first.body.bookmark.id);
    assert.equal(again.body.bookmark.note, 'ask about the coding round'); // no note sent: untouched

    const reworded = await save(ravi, post.id, { note: 'updated note' });
    assert.equal(reworded.body.bookmark.note, 'updated note');
    assert.equal(await Bookmark.countDocuments({ owner: ravi.id }), 1);
  });

  test('one post can sit in several folders, but only once in each', async () => {
    const a = (await newFolder(ravi, 'TCS')).body.folder;
    const b = (await newFolder(ravi, 'DBMS')).body.folder;
    assert.equal((await save(ravi, post.id, { folderId: a.id })).status, 201);
    assert.equal((await save(ravi, post.id, { folderId: b.id })).status, 201);
    assert.equal((await save(ravi, post.id, { folderId: a.id })).status, 200);
    assert.equal(await Bookmark.countDocuments({ owner: ravi.id, post: post.id }), 2);
  });

  test('the post cannot be missing, removed or malformed; a removed post cannot be saved', async () => {
    assert.equal((await save(ravi, new mongoose.Types.ObjectId().toString())).status, 404);
    assert.equal((await save(ravi, 'not-an-id')).status, 404);
    assert.equal((await asha.agent.delete(`/api/posts/${post2.id}`).set(H)).status, 204);
    assert.equal((await save(ravi, post2.id)).status, 404);
  });

  test('listing: filter by folder or Unsorted, newest first, paged, with the post card and viewer flags', async () => {
    const f = (await newFolder(ravi, 'TCS')).body.folder;
    const extra = [];
    for (let i = 0; i < 3; i++) extra.push(await makePost(asha, { company: `Company ${i}` }));
    await save(ravi, post.id, { folderId: f.id });
    await save(ravi, post2.id, { folderId: f.id });
    for (const p of extra) await save(ravi, p.id); // three Unsorted, saved last

    const all = (await saved(ravi)).body;
    assert.equal(all.total, 5);
    assert.equal(all.items[0].post.id, extra[2].id); // newest saved first
    assert.equal(all.items[0].post.isBookmarked, true);
    assert.equal(all.items[0].post.author.name, 'Asha Rao');
    assert.equal(JSON.stringify(all).includes('asha@rvce.edu.in'), false);

    assert.equal((await saved(ravi, `?folderId=${f.id}`)).body.total, 2);
    assert.equal((await saved(ravi, '?folderId=unsorted')).body.total, 3);

    const page1 = (await saved(ravi, '?limit=2&page=1')).body;
    const page3 = (await saved(ravi, '?limit=2&page=3')).body;
    assert.equal(page1.items.length, 2);
    assert.equal(page1.hasNext, true);
    assert.equal(page3.items.length, 1);
    assert.equal(page3.hasNext, false);

    assert.equal((await saved(asha)).body.total, 0); // nobody else sees my library
  });

  test('a post removed after saving stays in the list as a placeholder; the total does not shrink', async () => {
    await save(ravi, post.id, { note: 'remember this' });
    await save(ravi, post2.id);
    await asha.agent.delete(`/api/posts/${post.id}`).set(H);
    const list = (await saved(ravi)).body;
    assert.equal(list.total, 2);
    const gone = list.items.find((i) => i.note === 'remember this');
    assert.equal(gone.post, null);
    assert.equal(gone.postRemoved, true);
    assert.equal(list.items.find((i) => i.post)?.post.id, post2.id);
  });

  test('an anonymous post stays anonymous inside someone\'s library', async () => {
    const anon = await makePost(asha, { company: 'Wipro', isAnonymous: true });
    await save(ravi, anon.id);
    const body = JSON.stringify((await saved(ravi)).body);
    assert.equal(body.includes('Asha'), false);
    assert.equal(body.includes('asha@rvce.edu.in'), false);
    assert.equal((await saved(ravi)).body.items[0].post.author, null);
  });

  test('move between folders and Unsorted, and edit the note; a move onto an existing copy is refused', async () => {
    const a = (await newFolder(ravi, 'TCS')).body.folder;
    const b = (await newFolder(ravi, 'DBMS')).body.folder;
    const bm = (await save(ravi, post.id)).body.bookmark;

    const toA = await ravi.agent.patch(`/api/bookmarks/${bm.id}`).set(H).send({ folderId: a.id, note: 'moved' });
    assert.equal(toA.status, 200);
    assert.equal(toA.body.bookmark.folderId, a.id);
    assert.equal(toA.body.bookmark.note, 'moved');

    await save(ravi, post.id, { folderId: b.id }); // a second copy, in b
    const clash = await ravi.agent.patch(`/api/bookmarks/${bm.id}`).set(H).send({ folderId: b.id });
    assert.equal(clash.status, 409);
    assert.equal(clash.body.error.code, 'BOOKMARK_EXISTS');

    const toUnsorted = await ravi.agent.patch(`/api/bookmarks/${bm.id}`).set(H).send({ folderId: null });
    assert.equal(toUnsorted.body.bookmark.folderId, null);

    assert.equal((await ravi.agent.patch(`/api/bookmarks/${bm.id}`).set(H).send({ folderId: new mongoose.Types.ObjectId().toString() })).status, 404);
    const cleared = await ravi.agent.patch(`/api/bookmarks/${bm.id}`).set(H).send({ note: '' });
    assert.equal(cleared.body.bookmark.note, '');
  });

  test('remove: own bookmark only; others get 404 and nothing changes', async () => {
    const bm = (await save(ravi, post.id)).body.bookmark;
    assert.equal((await asha.agent.delete(`/api/bookmarks/${bm.id}`).set(H)).status, 404);
    assert.equal((await asha.agent.patch(`/api/bookmarks/${bm.id}`).set(H).send({ note: 'hijack' })).status, 404);
    assert.equal(await Bookmark.countDocuments({ _id: bm.id }), 1);
    assert.equal((await ravi.agent.delete(`/api/bookmarks/${bm.id}`).set(H)).status, 204);
    assert.equal((await ravi.agent.delete(`/api/bookmarks/${bm.id}`).set(H)).status, 404);
  });

  test('five identical saves fired at once leave exactly one bookmark', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => save(ravi, post.id)));
    assert.ok(results.every((r) => r.status === 200 || r.status === 201), results.map((r) => r.status).join());
    assert.equal(results.filter((r) => r.status === 201).length <= 1, true);
    assert.equal(await Bookmark.countDocuments({ owner: ravi.id, post: post.id }), 1);
  });
});

describe('helpful votes', () => {
  test('mark, repeat, unmark, repeat: the count moves exactly once each way and never goes negative', async () => {
    const first = await vote(ravi, post.id);
    assert.equal(first.status, 200);
    assert.deepEqual([first.body.isHelpful, first.body.helpfulCount], [true, 1]);

    assert.equal((await vote(ravi, post.id)).body.helpfulCount, 1); // again: unchanged
    assert.equal(await HelpfulVote.countDocuments({ post: post.id }), 1);

    const off = await unvote(ravi, post.id);
    assert.deepEqual([off.body.isHelpful, off.body.helpfulCount], [false, 0]);
    assert.equal((await unvote(ravi, post.id)).body.helpfulCount, 0); // again: still 0, not -1
    assert.equal((await Post.findById(post.id).lean()).helpfulCount, 0);
  });

  test('you cannot mark your own post; a removed or missing post is 404', async () => {
    assert.equal((await vote(asha, post.id)).status, 403);
    assert.equal(await HelpfulVote.countDocuments({}), 0);
    await asha.agent.delete(`/api/posts/${post2.id}`).set(H);
    assert.equal((await vote(ravi, post2.id)).status, 404);
    assert.equal((await vote(ravi, new mongoose.Types.ObjectId().toString())).status, 404);
  });

  test('different students add up; each sees only their own isHelpful flag', async () => {
    await vote(ravi, post.id);
    await vote(mod, post.id);
    assert.equal((await Post.findById(post.id).lean()).helpfulCount, 2);
    await unvote(mod, post.id);

    assert.equal((await postNow(ravi, post.id)).isHelpful, true);
    assert.equal((await postNow(mod, post.id)).isHelpful, false);
    const feed = (viewer) => viewer.agent.get('/api/posts');
    assert.equal((await feed(ravi)).body.items.find((p) => p.id === post.id).isHelpful, true);
    assert.equal((await feed(mod)).body.items.find((p) => p.id === post.id).isHelpful, false);
    assert.equal((await feed(ravi)).body.items.find((p) => p.id === post.id).helpfulCount, 1);
  });

  test('the "helpful" sort puts the most helpful post first', async () => {
    await vote(ravi, post2.id);
    await vote(mod, post2.id);
    await vote(ravi, post.id);
    const items = (await ravi.agent.get('/api/posts?sort=helpful')).body.items;
    assert.deepEqual(items.map((p) => p.id).slice(0, 2), [post2.id, post.id]);
  });

  test('five votes fired at once by one student count once', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => vote(ravi, post.id)));
    assert.ok(results.every((r) => r.status === 200), results.map((r) => r.status).join());
    assert.equal(await HelpfulVote.countDocuments({ post: post.id }), 1);
    assert.equal((await Post.findById(post.id).lean()).helpfulCount, 1);
  });
});

describe('viewer flags on posts', () => {
  test('feed cards and the post page show only the viewer\'s own bookmarks', async () => {
    const f = (await newFolder(ravi, 'TCS')).body.folder;
    const inFolder = (await save(ravi, post.id, { folderId: f.id })).body.bookmark;
    const unsorted = (await save(ravi, post.id)).body.bookmark;

    const page = await postNow(ravi, post.id);
    assert.equal(page.isBookmarked, true);
    assert.deepEqual(
      [...page.myBookmarks].sort((x, y) => x.id.localeCompare(y.id)),
      [{ id: inFolder.id, folderId: f.id }, { id: unsorted.id, folderId: null }].sort((x, y) => x.id.localeCompare(y.id)),
    );

    const card = (await ravi.agent.get('/api/posts')).body.items;
    assert.equal(card.find((p) => p.id === post.id).isBookmarked, true);
    assert.equal(card.find((p) => p.id === post2.id).isBookmarked, false);
    assert.equal(card.find((p) => p.id === post.id).myBookmarks, undefined); // cards stay compact

    // Someone else sees nothing of ravi's library.
    const other = await postNow(mod, post.id);
    assert.equal(other.isBookmarked, false);
    assert.deepEqual(other.myBookmarks, []);
  });

  test('creating and editing a post return the flags too', async () => {
    const made = await makePost(ravi, { company: 'Zoho' });
    assert.equal(made.isHelpful, false);
    assert.equal(made.isBookmarked, false);
    const edit = await ravi.agent.patch(`/api/posts/${made.id}`).set(H).send({ role: 'Member Technical Staff' });
    assert.equal(edit.body.post.isBookmarked, false);
    assert.deepEqual(edit.body.post.myBookmarks, []);
  });
});

describe('login required', () => {
  test('logged-out requests are refused everywhere', async () => {
    const anon = request.agent(app);
    for (const [method, path] of [['get', '/api/folders'], ['get', '/api/bookmarks'], ['put', `/api/posts/${post.id}/bookmark`], ['put', `/api/posts/${post.id}/helpful`]]) {
      assert.equal((await anon[method](path).set(H)).status, 401, `${method} ${path}`);
    }
  });
});
