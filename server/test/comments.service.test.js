// The comment service's rules tested with the models swapped for fakes, so no database is needed.
// Real-database behaviour is covered by comments.flow.test.js.
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { Post } = await import('../src/models/Post.js');
const { Comment } = await import('../src/models/Comment.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const { Notification } = await import('../src/models/Notification.js');
const svc = await import('../src/services/comment.service.js');

const R1 = 'a'.repeat(23) + '1';
const R2 = 'a'.repeat(23) + '2';
const asha = { _id: 'u-asha', id: 'u-asha', email: 'asha@rvce.edu.in', role: 'student' }; // the post's author
const ravi = { _id: 'u-ravi', id: 'u-ravi', email: 'ravi@rvce.edu.in', role: 'student' };
const mod = { _id: 'u-mod', id: 'u-mod', email: 'spc@rvce.edu.in', role: 'moderator' };
const neha = { _id: 'u-neha', id: 'u-neha', email: 'neha@rvce.edu.in', role: 'student' };
const ctx = { ip: '1.2.3.4', userAgent: 'test' };
const writer = { _id: 'u-ravi', name: 'Ravi Kumar', email: 'ravi@rvce.edu.in', batch: 2027 };

const leanPost = (over = {}) => ({ _id: 'p1', author: 'u-asha', company: 'TCS', isAnonymous: false, status: 'published', rounds: [{ _id: R1 }, { _id: R2 }], ...over });
const leanComment = (over = {}) => ({
  _id: 'c1', post: 'p1', roundId: R1, parent: null, author: writer, isAnonymous: false, byPostAuthor: false,
  body: 'How hard was it?', status: 'published', createdAt: new Date(), ...over,
});

let posts; // id -> lean post
let leans; // id -> lean comment (for findById().populate().lean())
let docs; // id -> mutable fake comment document (for `await Comment.findById(id)`)
let parentResult; // what Comment.findOne(...).lean() returns
let tops; // lean top-level comments returned by Comment.find
let replies; // lean replies returned by Comment.find
let totalTops;
let created;
let findOneFilter;
let findCalls;
let postUpdates;
let updateManyCalls;
let updateManyResult;
let auditCalls;
let notified; // entries handed to Notification.insertMany
let notifyError;

beforeEach(() => {
  posts = { p1: leanPost() };
  leans = {};
  docs = {};
  parentResult = null;
  tops = [];
  replies = [];
  totalTops = 0;
  created = undefined;
  findOneFilter = undefined;
  findCalls = [];
  postUpdates = [];
  updateManyCalls = [];
  updateManyResult = { modifiedCount: 0 };
  auditCalls = [];
  notified = [];
  notifyError = undefined;

  mock.method(Post, 'findById', (id) => {
    const q = { select: () => q, lean: async () => posts[id] ?? null };
    return q;
  });
  mock.method(Post, 'updateOne', async (filter, update) => void postUpdates.push({ filter, update }));
  mock.method(Comment, 'findById', (id) => {
    const q = {
      populate: () => q,
      lean: async () => leans[id] ?? null,
      then: (res, rej) => Promise.resolve(docs[id] ?? null).then(res, rej),
    };
    return q;
  });
  mock.method(Comment, 'findOne', (filter) => {
    findOneFilter = filter;
    return { lean: async () => parentResult };
  });
  mock.method(Comment, 'find', (filter) => {
    const rec = { filter, calls: [] };
    findCalls.push(rec);
    const q = {};
    for (const name of ['sort', 'skip', 'limit', 'populate']) {
      q[name] = (...args) => {
        rec.calls.push([name, ...args]);
        return q;
      };
    }
    q.lean = async () => (filter.parent === null ? tops : replies);
    return q;
  });
  mock.method(Comment, 'countDocuments', async () => totalTops);
  mock.method(Comment, 'create', async (data) => {
    created = data;
    leans['c-new'] = leanComment({ ...data, _id: 'c-new', author: writer });
    return { _id: 'c-new' };
  });
  mock.method(Comment, 'updateMany', async (filter, update) => {
    updateManyCalls.push({ filter, update });
    return updateManyResult;
  });
  mock.method(Notification, 'insertMany', async (entries) => {
    if (notifyError) throw notifyError;
    notified.push(...entries);
  });
  mock.method(AuditLog, 'create', async (entry) => void auditCalls.push(entry));
});
afterEach(() => mock.restoreAll());

const fakeDoc = (over = {}) => ({
  _id: 'c1', post: 'p1', author: 'u-ravi', parent: null, status: 'published', body: 'old text', createdAt: new Date(), saved: false,
  async save() { this.saved = true; },
  ...over,
});
const call = (rec, name) => rec.calls.find((c) => c[0] === name);

describe('createComment', () => {
  test('missing post -> 404; removed post -> 404 even for a moderator', async () => {
    await assert.rejects(svc.createComment(ravi, 'nope', { body: 'hello' }), { statusCode: 404 });
    posts.p1 = leanPost({ status: 'removed' });
    await assert.rejects(svc.createComment(ravi, 'p1', { body: 'hello' }), { statusCode: 404 });
    await assert.rejects(svc.createComment(mod, 'p1', { body: 'hello' }), { statusCode: 404 });
    assert.equal(created, undefined);
  });

  test('a question on a round: the round must belong to this post', async () => {
    await assert.rejects(svc.createComment(ravi, 'p1', { body: 'hello', roundId: 'b'.repeat(24) }), { statusCode: 400 });
    assert.equal(created, undefined);
    await svc.createComment(ravi, 'p1', { body: 'hello', roundId: R2.toUpperCase() });
    assert.equal(created.roundId, R2); // stored lower-case
    assert.equal(created.parent, null);
  });

  test('a post-level question has no round', async () => {
    await svc.createComment(ravi, 'p1', { body: 'hello' });
    assert.equal(created.roundId, null);
    assert.equal(created.parent, null);
  });

  test('a reply: the parent must be a published top-level comment of THIS post; the round is inherited', async () => {
    await assert.rejects(svc.createComment(ravi, 'p1', { body: 'hello', parentId: 'c1' }), { statusCode: 404 });
    assert.equal(findOneFilter._id, 'c1');
    assert.equal(findOneFilter.post, 'p1'); // not a comment from another post
    assert.equal(findOneFilter.status, 'published'); // not a removed comment

    parentResult = leanComment({ _id: 'c1', parent: 'c0' }); // the parent is itself a reply
    await assert.rejects(svc.createComment(ravi, 'p1', { body: 'hello', parentId: 'c1' }), { statusCode: 400 });
    assert.equal(created, undefined);

    parentResult = leanComment({ _id: 'c1', roundId: R2, parent: null });
    await svc.createComment(asha, 'p1', { body: 'Here is my answer', parentId: 'c1' });
    assert.equal(created.parent, 'c1');
    assert.equal(created.roundId, R2);
  });

  test('the writer is the logged-in user; the badge is decided by the server', async () => {
    await svc.createComment(ravi, 'p1', { body: 'hello', byPostAuthor: true, author: 'u-evil' }); // extra fields can never get here, but even so
    assert.equal(created.author, 'u-ravi');
    assert.equal(created.byPostAuthor, false);

    await svc.createComment(asha, 'p1', { body: 'my answer' });
    assert.equal(created.author, 'u-asha');
    assert.equal(created.byPostAuthor, true);
  });

  test('isAnonymous is passed through; the default is false', async () => {
    await svc.createComment(ravi, 'p1', { body: 'hello', isAnonymous: true });
    assert.equal(created.isAnonymous, true);
    await svc.createComment(ravi, 'p1', { body: 'hello' });
    assert.equal(created.isAnonymous, false);
  });

  test('the post\'s comment count goes up by one', async () => {
    await svc.createComment(ravi, 'p1', { body: 'hello' });
    assert.deepEqual(postUpdates, [{ filter: { _id: 'p1' }, update: { $inc: { commentCount: 1 } } }]);
  });

  test('on an ANONYMOUS post the author\'s reply carries the badge but hides the name', async () => {
    posts.p1 = leanPost({ isAnonymous: true });
    const out = await svc.createComment(asha, 'p1', { body: 'my answer' });
    assert.equal(out.isPostAuthor, true);
    assert.equal(out.author, null);
  });
});

describe('listComments', () => {
  test('builds the thread query, pages, and nests replies under their question', async () => {
    tops = [leanComment({ _id: 'c1' }), leanComment({ _id: 'c2', isAnonymous: true })];
    replies = [
      leanComment({ _id: 'r1', parent: 'c1', byPostAuthor: true }),
      leanComment({ _id: 'r2', parent: 'c2' }),
      leanComment({ _id: 'r3', parent: 'c1' }),
    ];
    totalTops = 45;
    const out = await svc.listComments(ravi, 'p1', { roundId: R1, page: 2, limit: 20 });

    const topQuery = findCalls[0];
    assert.deepEqual(topQuery.filter, { post: 'p1', parent: null, status: 'published', roundId: R1 });
    assert.equal(call(topQuery, 'skip')[1], 20);
    assert.equal(call(topQuery, 'limit')[1], 20);
    assert.deepEqual(call(topQuery, 'sort')[1], { createdAt: 1, _id: 1 }); // oldest first

    const replyQuery = findCalls[1];
    assert.deepEqual(replyQuery.filter.parent, { $in: ['c1', 'c2'] });
    assert.equal(replyQuery.filter.status, 'published');

    assert.equal(out.total, 45);
    assert.equal(out.hasNext, true);
    assert.deepEqual(out.items.map((t) => t.id), ['c1', 'c2']);
    assert.deepEqual(out.items[0].replies.map((r) => r.id), ['r1', 'r3']);
    assert.deepEqual(out.items[1].replies.map((r) => r.id), ['r2']);
    assert.equal(out.items[0].replies[0].isPostAuthor, true);
    assert.equal(out.items[1].author, null); // the anonymous question
  });

  test('no round filter when none is asked for; no reply query when there are no questions', async () => {
    const out = await svc.listComments(ravi, 'p1', { page: 1, limit: 20 });
    assert.equal('roundId' in findCalls[0].filter, false);
    assert.equal(findCalls.length, 1);
    assert.deepEqual(out.items, []);
    assert.equal(out.hasNext, false);
  });

  test('missing post -> 404; removed post -> 404 for students, readable by moderators', async () => {
    await assert.rejects(svc.listComments(ravi, 'nope', { page: 1, limit: 20 }), { statusCode: 404 });
    posts.p1 = leanPost({ status: 'removed' });
    await assert.rejects(svc.listComments(ravi, 'p1', { page: 1, limit: 20 }), { statusCode: 404 });
    await svc.listComments(mod, 'p1', { page: 1, limit: 20 });
  });

  test('a moderator sees who wrote an anonymous comment; a student does not', async () => {
    tops = [leanComment({ _id: 'c1', isAnonymous: true })];
    const asStudent = await svc.listComments(asha, 'p1', { page: 1, limit: 20 });
    assert.equal(asStudent.items[0].author, null);
    assert.equal(asStudent.items[0].authorForModeration, undefined);
    const asMod = await svc.listComments(mod, 'p1', { page: 1, limit: 20 });
    assert.equal(asMod.items[0].authorForModeration.email, 'ravi@rvce.edu.in');
  });
});

describe('updateComment', () => {
  test('the writer edits within the window: body changes, editedAt is set, saved', async () => {
    docs.c1 = fakeDoc();
    leans.c1 = leanComment({ body: 'new text' });
    const out = await svc.updateComment(ravi, 'c1', { body: 'new text' });
    assert.equal(docs.c1.body, 'new text');
    assert.ok(docs.c1.editedAt instanceof Date);
    assert.equal(docs.c1.saved, true);
    assert.equal(out.body, 'new text');
  });
  test('another student -> 403; a moderator cannot edit either', async () => {
    docs.c1 = fakeDoc();
    await assert.rejects(svc.updateComment(asha, 'c1', { body: 'Hacked text' }), { statusCode: 403 });
    await assert.rejects(svc.updateComment(mod, 'c1', { body: 'Hacked text' }), { statusCode: 403 });
    assert.equal(docs.c1.saved, false);
    assert.equal(docs.c1.body, 'old text');
  });
  test('after 15 minutes -> 403 EDIT_WINDOW_CLOSED', async () => {
    docs.c1 = fakeDoc({ createdAt: new Date(Date.now() - 16 * 60 * 1000) });
    await assert.rejects(svc.updateComment(ravi, 'c1', { body: 'Too late now' }), { statusCode: 403, code: 'EDIT_WINDOW_CLOSED' });
    assert.equal(docs.c1.saved, false);
  });
  test('missing or removed -> 404', async () => {
    await assert.rejects(svc.updateComment(ravi, 'nope', { body: 'hello' }), { statusCode: 404 });
    docs.c1 = fakeDoc({ status: 'removed' });
    await assert.rejects(svc.updateComment(ravi, 'c1', { body: 'hello' }), { statusCode: 404 });
  });
});

describe('removeComment', () => {
  test('the writer removes a question: the whole thread goes, the count drops by 1 + replies, audited', async () => {
    docs.c1 = fakeDoc();
    updateManyResult = { modifiedCount: 3 };
    await svc.removeComment(ravi, 'c1', ctx);

    assert.equal(docs.c1.status, 'removed');
    assert.equal(docs.c1.removedBy, 'u-ravi');
    assert.ok(docs.c1.removedAt instanceof Date);
    assert.equal(docs.c1.saved, true);

    assert.equal(updateManyCalls.length, 1);
    assert.deepEqual(updateManyCalls[0].filter, { parent: 'c1', status: 'published' });
    assert.equal(updateManyCalls[0].update.$set.status, 'removed');

    assert.deepEqual(postUpdates[0], { filter: { _id: 'p1' }, update: { $inc: { commentCount: -4 } } });
    assert.equal(auditCalls[0].action, 'comment_deleted');
    assert.equal(auditCalls[0].meta.commentId, 'c1');
    assert.equal(auditCalls[0].meta.cascaded, 3);
  });
  test('removing a reply touches only that reply', async () => {
    docs.c1 = fakeDoc({ parent: 'c0' });
    await svc.removeComment(ravi, 'c1', ctx);
    assert.equal(updateManyCalls.length, 0);
    assert.equal(postUpdates[0].update.$inc.commentCount, -1);
  });
  test('a moderator can remove any comment; it is audited as staff action', async () => {
    docs.c1 = fakeDoc();
    await svc.removeComment(mod, 'c1', ctx);
    assert.equal(docs.c1.status, 'removed');
    assert.equal(docs.c1.removedBy, 'u-mod');
    assert.equal(auditCalls[0].action, 'comment_removed_by_staff');
    assert.equal(auditCalls[0].actor, 'u-mod');
  });
  test('another student -> 403: nothing changes, nothing audited', async () => {
    docs.c1 = fakeDoc();
    await assert.rejects(svc.removeComment(asha, 'c1', ctx), { statusCode: 403 });
    assert.equal(docs.c1.status, 'published');
    assert.equal(docs.c1.saved, false);
    assert.equal(postUpdates.length, 0);
    assert.equal(auditCalls.length, 0);
  });
  test('missing or already removed -> 404', async () => {
    await assert.rejects(svc.removeComment(ravi, 'nope', ctx), { statusCode: 404 });
    docs.c1 = fakeDoc({ status: 'removed' });
    await assert.rejects(svc.removeComment(ravi, 'c1', ctx), { statusCode: 404 });
  });
});

describe('notifications', () => {
  test('a new question tells the post author, with facts only (no actor)', async () => {
    await svc.createComment(ravi, 'p1', { body: 'How hard was it?', roundId: R1 });
    assert.deepEqual(notified, [{ recipient: 'u-asha', type: 'new_question', post: 'p1', comment: 'c-new', roundId: R1, company: 'TCS', byPostAuthor: false }]);
    assert.equal(JSON.stringify(notified).includes('u-ravi'), false); // the asker is never recorded
  });
  test('an ANONYMOUS question notifies exactly the same way and reveals nothing', async () => {
    await svc.createComment(ravi, 'p1', { body: 'Was the salary negotiable?', isAnonymous: true });
    assert.equal(notified.length, 1);
    assert.equal(JSON.stringify(notified).includes('u-ravi'), false);
  });
  test('the post author replying carries the badge fact; the asker is the recipient', async () => {
    parentResult = leanComment({ _id: 'c1', author: 'u-ravi', roundId: R2 });
    await svc.createComment(asha, 'p1', { body: 'Two medium problems.', parentId: 'c1' });
    assert.deepEqual(notified, [{ recipient: 'u-ravi', type: 'reply_to_you', post: 'p1', comment: 'c-new', roundId: R2, company: 'TCS', byPostAuthor: true }]);
  });
  test('another student replying: the asker is told, without the badge', async () => {
    parentResult = leanComment({ _id: 'c1', author: 'u-ravi' });
    await svc.createComment(neha, 'p1', { body: 'I got it too.', parentId: 'c1' });
    assert.equal(notified.length, 1);
    assert.deepEqual([notified[0].recipient, notified[0].type, notified[0].byPostAuthor], ['u-ravi', 'reply_to_you', false]);
  });
  test('nobody is notified about their own actions', async () => {
    await svc.createComment(asha, 'p1', { body: 'A question on my own post' }); // author asks on own post
    parentResult = leanComment({ _id: 'c1', author: 'u-ravi' });
    await svc.createComment(ravi, 'p1', { body: 'Replying to myself here', parentId: 'c1' });
    assert.deepEqual(notified, []);
  });
  test('a replying student does not also notify the post author (only the person replied to)', async () => {
    parentResult = leanComment({ _id: 'c1', author: 'u-ravi' });
    await svc.createComment(neha, 'p1', { body: 'I got it too.', parentId: 'c1' });
    assert.equal(notified.some((n) => n.recipient === 'u-asha'), false);
  });
  test('a failure creating the notification NEVER breaks the comment', async () => {
    notifyError = new Error('database hiccup');
    const out = await svc.createComment(ravi, 'p1', { body: 'Still posted fine' });
    assert.equal(out.id, 'c-new');
    assert.equal(created.body, 'Still posted fine');
  });
  test('a moderator removing someone else\'s comment tells its writer; no moderator identity recorded', async () => {
    docs.c1 = fakeDoc();
    await svc.removeComment(mod, 'c1', ctx);
    assert.deepEqual(notified, [{ recipient: 'u-ravi', type: 'comment_removed', post: 'p1', comment: 'c1', company: 'TCS' }]);
    assert.equal(JSON.stringify(notified).includes('u-mod'), false);
  });
  test('removing your own comment notifies nobody', async () => {
    docs.c1 = fakeDoc();
    await svc.removeComment(ravi, 'c1', ctx);
    assert.deepEqual(notified, []);
  });
  test('a rejected removal (not yours) notifies nobody', async () => {
    docs.c1 = fakeDoc();
    await assert.rejects(svc.removeComment(asha, 'c1', ctx), { statusCode: 403 });
    assert.deepEqual(notified, []);
  });
});
