import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { Notification, NOTIFICATION_TYPES, NOTIFICATION_RETENTION_DAYS } = await import('../src/models/Notification.js');
const { presentNotification } = await import('../src/utils/notificationPresenter.js');
const { notificationListQuerySchema: q } = await import('../src/validators/notification.validators.js');

const ID = '665f1c2e8f1b2a0012345678';
const base = { _id: 'n1', type: 'new_question', post: 'p1', comment: 'c1', roundId: 'r1', company: 'TCS', byPostAuthor: false, readAt: null, createdAt: new Date('2026-12-01') };

describe('Notification model', () => {
  test('needs a recipient, a known type and a post; defaults are safe', () => {
    const errors = new Notification({}).validateSync().errors;
    assert.ok(errors.recipient && errors.type && errors.post);
    assert.ok(new Notification({ recipient: ID, post: ID, type: 'nonsense' }).validateSync().errors.type);

    const n = new Notification({ recipient: ID, post: ID, type: 'new_question' });
    assert.equal(n.validateSync(), undefined);
    assert.deepEqual([n.comment, n.roundId, n.readAt, n.byPostAuthor, n.company], [null, null, null, false, '']);
    assert.deepEqual([...NOTIFICATION_TYPES], ['new_question', 'reply_to_you', 'post_removed', 'comment_removed', 'post_restored', 'comment_restored']);
  });
  test('it has NO field that could identify the person who caused it', () => {
    const paths = Object.keys(Notification.schema.paths);
    for (const forbidden of ['actor', 'author', 'by', 'from', 'user', 'sender', 'name', 'email']) assert.equal(paths.includes(forbidden), false, forbidden);
  });
  test('indexes: by recipient (newest first), by recipient+unread, and a 90-day expiry', () => {
    const idx = Notification.schema.indexes();
    assert.ok(idx.some(([k]) => JSON.stringify(k) === JSON.stringify({ recipient: 1, createdAt: -1 })));
    assert.ok(idx.some(([k]) => JSON.stringify(k) === JSON.stringify({ recipient: 1, readAt: 1 })));
    const ttl = idx.find(([, o]) => o.expireAfterSeconds);
    assert.deepEqual(ttl[0], { createdAt: 1 });
    assert.equal(ttl[1].expireAfterSeconds, NOTIFICATION_RETENTION_DAYS * 86400);
  });
});

describe('presentNotification', () => {
  test('exactly these fields, nothing else, and no person', () => {
    const out = presentNotification({ ...base, recipient: 'u-secret', actor: 'u-actor', author: 'u-author' });
    assert.deepEqual(Object.keys(out).sort(), ['byPostAuthor', 'commentId', 'company', 'createdAt', 'id', 'message', 'postId', 'read', 'roundId', 'type']);
    assert.equal(JSON.stringify(out).includes('u-secret') || JSON.stringify(out).includes('u-actor') || JSON.stringify(out).includes('u-author'), false);
  });
  test('a message for every type; the author reply is worded as such; nobody is named', () => {
    const msg = (over) => presentNotification({ ...base, ...over }).message;
    assert.equal(msg({}), 'New question on your TCS post');
    assert.equal(msg({ type: 'reply_to_you', byPostAuthor: true }), 'The author replied to your question on the TCS post');
    assert.equal(msg({ type: 'reply_to_you', byPostAuthor: false }), 'Someone replied to your comment on the TCS post');
    assert.equal(msg({ type: 'post_removed' }), 'A moderator removed your TCS post');
    assert.equal(msg({ type: 'comment_removed' }), 'A moderator removed your comment on the TCS post');
    assert.equal(msg({ type: 'post_restored' }), 'A moderator restored your TCS post');
    assert.equal(msg({ type: 'comment_restored' }), 'A moderator restored your comment on the TCS post');
    // No company known: the message still reads naturally and never says "undefined".
    assert.equal(msg({ company: '' }), 'New question on your post');
    assert.equal(msg({ company: undefined, type: 'reply_to_you', byPostAuthor: true }), 'The author replied to your question on the post');
    assert.equal(msg({ company: '', type: 'post_removed' }), 'A moderator removed your post');
    assert.equal(msg({ type: 'mystery' }), 'You have a new notification');
  });
  test('ids become strings (also from populated or object ids); read reflects readAt', () => {
    const out = presentNotification({ ...base, post: { _id: 'pp' }, comment: null, roundId: undefined, readAt: new Date() });
    assert.deepEqual([out.postId, out.commentId, out.roundId, out.read], ['pp', null, null, true]);
    assert.equal(presentNotification(base).read, false);
  });
});

describe('list query validator', () => {
  test('unread is true/false only; paging bounded and defaulted', () => {
    assert.deepEqual(q.parse({}), { page: 1, limit: 20 });
    assert.equal(q.parse({ unread: 'true' }).unread, true);
    assert.equal(q.parse({ unread: 'false' }).unread, false);
    for (const bad of [{ unread: 'yes' }, { unread: '1' }, { limit: 51 }, { limit: 0 }, { page: 0 }, { page: 201 }]) {
      assert.equal(q.safeParse(bad).success, false, JSON.stringify(bad));
    }
  });
});
