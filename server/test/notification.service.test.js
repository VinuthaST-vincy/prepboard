// The notification service's rules with the model swapped for a fake (no database).
// Real-database behaviour (indexes, expiry, scoping) is covered by notification.flow.test.js.
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { Notification } = await import('../src/models/Notification.js');
const svc = await import('../src/services/notification.service.js');

const ravi = { _id: 'u-ravi', id: 'u-ravi' };

const query = (value) => {
  const q = { then: (res, rej) => Promise.resolve(value).then(res, rej), lean: async () => value };
  for (const name of ['sort', 'skip', 'limit', 'select']) q[name] = (...args) => ((q.calls ??= []).push([name, ...args]), q);
  return q;
};

let inserted;
let insertError;
let findFilter;
let findQuery;
let counts; // queue of countDocuments results
let countFilters;
let docs; // for findOne
let findOneFilter;
let updateManyArgs;
let deleteResult;
let deleteFilter;

beforeEach(() => {
  inserted = [];
  insertError = undefined;
  counts = [];
  countFilters = [];
  docs = {};
  deleteResult = { deletedCount: 1 };
  mock.method(Notification, 'insertMany', async (entries, opts) => {
    if (insertError) throw insertError;
    inserted.push({ entries, opts });
  });
  mock.method(Notification, 'find', (filter) => {
    findFilter = filter;
    return (findQuery = query([{ _id: 'n1', type: 'new_question', post: 'p1', comment: 'c1', company: 'TCS', createdAt: 1 }]));
  });
  mock.method(Notification, 'countDocuments', async (filter) => (countFilters.push(filter), counts.length ? counts.shift() : 0));
  mock.method(Notification, 'findOne', (filter) => ((findOneFilter = filter), query(docs.n1 ?? null)));
  mock.method(Notification, 'updateMany', async (filter, update) => ((updateManyArgs = { filter, update }), { modifiedCount: 3 }));
  mock.method(Notification, 'deleteOne', async (filter) => ((deleteFilter = filter), deleteResult));
});
afterEach(() => mock.restoreAll());

const post = { _id: 'p1', author: 'u-asha', company: 'TCS' };

describe('notifyNewComment', () => {
  test('a question goes to the post author; a reply goes to the person replied to', async () => {
    await svc.notifyNewComment({ post, comment: { _id: 'c1', parent: null, roundId: 'r1', byPostAuthor: false }, parentAuthor: null, actorId: 'u-ravi' });
    assert.deepEqual(inserted[0].entries, [{ recipient: 'u-asha', type: 'new_question', post: 'p1', comment: 'c1', roundId: 'r1', company: 'TCS', byPostAuthor: false }]);

    inserted.length = 0;
    await svc.notifyNewComment({ post, comment: { _id: 'c2', parent: 'c1', roundId: 'r1', byPostAuthor: true }, parentAuthor: 'u-ravi', actorId: 'u-asha' });
    assert.deepEqual([inserted[0].entries[0].recipient, inserted[0].entries[0].type, inserted[0].entries[0].byPostAuthor], ['u-ravi', 'reply_to_you', true]);
  });
  test('never about your own action, and never without a recipient', async () => {
    await svc.notifyNewComment({ post, comment: { _id: 'c1', parent: null }, actorId: 'u-asha' }); // the author asking on own post
    await svc.notifyNewComment({ post, comment: { _id: 'c2', parent: 'c1' }, parentAuthor: 'u-ravi', actorId: 'u-ravi' }); // replying to yourself
    await svc.notifyNewComment({ post, comment: { _id: 'c3', parent: 'c1' }, parentAuthor: null, actorId: 'u-ravi' }); // parent has no author
    assert.deepEqual(inserted, []);
  });
  test('ids compare by value (ObjectId-like objects), not by reference', async () => {
    const oid = (s) => ({ toString: () => s });
    await svc.notifyNewComment({ post: { ...post, author: oid('u-asha') }, comment: { _id: 'c1', parent: null }, actorId: oid('u-asha') });
    assert.deepEqual(inserted, []);
  });
  test('a database failure is swallowed: it must never break the comment', async () => {
    insertError = new Error('db down');
    await assert.doesNotReject(svc.notifyNewComment({ post, comment: { _id: 'c1', parent: null }, actorId: 'u-ravi' }));
    await assert.doesNotReject(svc.notifyRemoval({ type: 'post_removed', recipient: 'u-asha', postId: 'p1' }));
  });
});

describe('notifyRemoval', () => {
  test('records the fact for the owner only', async () => {
    await svc.notifyRemoval({ type: 'comment_removed', recipient: 'u-ravi', postId: 'p1', commentId: 'c1', company: 'TCS' });
    assert.deepEqual(inserted[0].entries, [{ recipient: 'u-ravi', type: 'comment_removed', post: 'p1', comment: 'c1', company: 'TCS' }]);
    inserted.length = 0;
    await svc.notifyRemoval({ type: 'post_removed', recipient: null, postId: 'p1' });
    assert.deepEqual(inserted, []);
  });
});

describe('reading and managing (own only)', () => {
  test('list: scoped to the viewer; newest first; unread filter; paging; always reports the total unread', async () => {
    counts.push(45, 7); // total matching, then total unread
    const out = await svc.listNotifications(ravi, { page: 2, limit: 20 });
    assert.deepEqual(findFilter, { recipient: 'u-ravi' });
    assert.deepEqual(findQuery.calls.find((c) => c[0] === 'sort'), ['sort', { createdAt: -1, _id: -1 }]);
    assert.deepEqual(findQuery.calls.find((c) => c[0] === 'skip'), ['skip', 20]);
    assert.deepEqual([out.total, out.unreadCount, out.hasNext], [45, 7, true]);
    assert.equal(out.items[0].message, 'New question on your TCS post');

    await svc.listNotifications(ravi, { unread: true });
    assert.deepEqual(findFilter, { recipient: 'u-ravi', readAt: null });
    assert.deepEqual(countFilters.at(-1), { recipient: 'u-ravi', readAt: null }); // unreadCount ignores paging
  });
  test('unread count is the viewer\'s own', async () => {
    counts.push(4);
    assert.deepEqual(await svc.unreadCount(ravi), { unreadCount: 4 });
    assert.deepEqual(countFilters[0], { recipient: 'u-ravi', readAt: null });
  });
  test('mark read: looked up WITH the recipient; someone else\'s is a 404', async () => {
    await assert.rejects(svc.markRead(ravi, 'n1'), { statusCode: 404 });
    assert.deepEqual(findOneFilter, { _id: 'n1', recipient: 'u-ravi' });
  });
  test('mark read: sets readAt once and keeps the ORIGINAL time on repeat', async () => {
    const doc = { _id: 'n1', type: 'new_question', post: 'p1', company: 'TCS', readAt: null, saved: 0, async save() { this.saved += 1; } };
    docs.n1 = doc;
    const first = await svc.markRead(ravi, 'n1');
    assert.equal(first.read, true);
    assert.equal(doc.saved, 1);
    const stamp = doc.readAt;
    await svc.markRead(ravi, 'n1');
    assert.equal(doc.readAt, stamp);
    assert.equal(doc.saved, 1); // no second write
  });
  test('mark all read: only the viewer\'s unread ones', async () => {
    const out = await svc.markAllRead(ravi);
    assert.deepEqual(updateManyArgs.filter, { recipient: 'u-ravi', readAt: null });
    assert.ok(updateManyArgs.update.$set.readAt instanceof Date);
    assert.deepEqual(out, { updated: 3 });
  });
  test('delete: scoped to the recipient; nothing deleted -> 404', async () => {
    await svc.removeNotification(ravi, 'n1');
    assert.deepEqual(deleteFilter, { _id: 'n1', recipient: 'u-ravi' });
    deleteResult = { deletedCount: 0 };
    await assert.rejects(svc.removeNotification(ravi, 'n1'), { statusCode: 404 });
  });
});
