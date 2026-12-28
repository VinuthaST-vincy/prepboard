// Moderation rules with every model swapped for an in-memory fake (no database).
// Real-database behaviour (indexes, cascades, sessions) is covered by moderation.flow.test.js.
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { Post } = await import('../src/models/Post.js');
const { Comment } = await import('../src/models/Comment.js');
const { Report } = await import('../src/models/Report.js');
const { User } = await import('../src/models/User.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const { Notification } = await import('../src/models/Notification.js');
const reports = await import('../src/services/report.service.js');
const moderation = await import('../src/services/moderation.service.js');
const adminUsers = await import('../src/services/adminUser.service.js');

// A query you can await, or chain select/populate/sort/skip/limit/lean on.
const query = (value) => {
  const q = { then: (res, rej) => Promise.resolve(value).then(res, rej), lean: async () => value };
  for (const name of ['select', 'populate', 'sort', 'skip', 'limit']) q[name] = (...a) => ((q.calls ??= []).push([name, ...a]), q);
  return q;
};
const doc = (fields) => ({ ...fields, saved: 0, async save() { this.saved++; return this; } });

const asha = { _id: 'u-asha', email: 'asha@rvce.edu.in', role: 'student' };
const ravi = { _id: 'u-ravi', email: 'ravi@rvce.edu.in', role: 'student' };
const mod = { _id: 'u-mod', email: 'mod@rvce.edu.in', role: 'moderator' };
const admin = { _id: 'u-admin', email: 'admin@rvce.edu.in', role: 'admin' };
const ctx = { ip: '1.1.1.1', userAgent: 'test' };

let posts, comments, users;
let created, createError, reportFind, reportFilters, reportCounts, reportUpdates, audits, notified;
let commentUpdates, postUpdates, tokenUpdates, userFind, userFilter;
let openReports;
let lastReportQuery;
let queueQueries;

beforeEach(() => {
  posts = {};
  comments = {};
  users = {};
  created = [];
  createError = undefined;
  reportFind = [];
  reportFilters = [];
  reportCounts = 0;
  reportUpdates = [];
  openReports = [];
  queueQueries = [];
  audits = [];
  notified = [];
  commentUpdates = [];
  postUpdates = [];
  tokenUpdates = [];
  userFind = [];
  userFilter = undefined;

  mock.method(Post, 'findById', (id) => query(posts[id] ?? null));
  mock.method(Post, 'find', () => query(Object.values(posts)));
  mock.method(Post, 'countDocuments', async () => Object.values(posts).filter((p) => p.status === 'removed').length);
  mock.method(Post, 'updateOne', async (f, u) => (postUpdates.push({ f, u }), { modifiedCount: 1 }));
  mock.method(Comment, 'findById', (id) => query(comments[id] ?? null));
  mock.method(Comment, 'findOne', (f) => query(comments[f._id] && comments[f._id].status === f.status ? comments[f._id] : null));
  mock.method(Comment, 'find', () => query(Object.values(comments)));
  mock.method(Comment, 'countDocuments', async () => Object.values(comments).filter((c) => c.status === 'removed').length);
  mock.method(Comment, 'updateMany', async (f, u) => (commentUpdates.push({ f, u }), { modifiedCount: commentUpdates.cascade ?? 2 }));
  mock.method(Report, 'create', async (d) => {
    if (createError) throw createError;
    created.push(d);
    return { _id: 'r-new', ...d, status: 'open', createdAt: 'now' };
  });
  mock.method(Report, 'findById', (id) => query(reportFind.find((r) => r._id === id) ?? null));
  mock.method(Report, 'find', (f) => {
    reportFilters.push(f);
    return (queueQueries.push(lastReportQuery = f.status === 'open' && f.$or ? query(openReports) : query(reportFind)), lastReportQuery);
  });
  mock.method(Report, 'countDocuments', async () => reportCounts || reportFind.length);
  mock.method(Report, 'updateMany', async (f, u) => (reportUpdates.push({ f, u }), { modifiedCount: 3 }));
  mock.method(AuditLog, 'create', async (e) => audits.push(e));
  mock.method(Notification, 'insertMany', async (entries) => notified.push(...entries));
  mock.method(RefreshToken, 'updateMany', async (f, u) => (tokenUpdates.push({ f, u }), { modifiedCount: 1 }));
  mock.method(User, 'findById', (id) => query(users[id] ?? null));
  mock.method(User, 'find', (f) => ((userFilter = f), query(userFind)));
  mock.method(User, 'countDocuments', async () => userFind.length);
});
afterEach(() => mock.restoreAll());

const publishedPost = (extra = {}) => doc({ _id: 'p1', author: 'u-asha', status: 'published', company: 'TCS', ...extra });
const publishedComment = (extra = {}) => doc({ _id: 'c1', post: 'p1', author: 'u-asha', status: 'published', parent: null, body: 'hi', ...extra });
const code = (c) => (e) => e.code === c || e.statusCode === c || e.status === c;

describe('filing a report', () => {
  test('a post: the reporter is the session user, and only four fields come back', async () => {
    posts.p1 = publishedPost();
    const out = await reports.reportPost(ravi, 'p1', { reason: 'spam', detail: 'ads' });
    assert.deepEqual(created, [{ reporter: 'u-ravi', targetType: 'post', post: 'p1', comment: null, reason: 'spam', detail: 'ads' }]);
    assert.deepEqual(Object.keys(out).sort(), ['createdAt', 'id', 'reason', 'status']);
  });
  test('missing or removed post -> 404; own post -> 403; nothing stored', async () => {
    await assert.rejects(() => reports.reportPost(ravi, 'nope', { reason: 'spam' }), { statusCode: 404 });
    posts.p1 = publishedPost({ status: 'removed' });
    await assert.rejects(() => reports.reportPost(ravi, 'p1', { reason: 'spam' }), { statusCode: 404 });
    posts.p1 = publishedPost();
    await assert.rejects(() => reports.reportPost(asha, 'p1', { reason: 'spam' }), { statusCode: 403 });
    assert.deepEqual(created, []);
  });
  test('a second report from the same student -> 409 ALREADY_REPORTED; other errors pass through', async () => {
    posts.p1 = publishedPost();
    createError = Object.assign(new Error('dup'), { code: 11000 });
    await assert.rejects(() => reports.reportPost(ravi, 'p1', { reason: 'spam' }), { statusCode: 409, code: 'ALREADY_REPORTED' });
    createError = new Error('db down');
    await assert.rejects(() => reports.reportPost(ravi, 'p1', { reason: 'spam' }), /db down/);
  });
  test('a comment carries its post id; unavailable or own comments are refused', async () => {
    posts.p1 = publishedPost();
    comments.c1 = publishedComment();
    await reports.reportComment(ravi, 'c1', { reason: 'abusive' });
    assert.deepEqual([created[0].targetType, created[0].post, created[0].comment], ['comment', 'p1', 'c1']);
    await assert.rejects(() => reports.reportComment(asha, 'c1', { reason: 'abusive' }), { statusCode: 403 });
    await assert.rejects(() => reports.reportComment(ravi, 'zzz', { reason: 'abusive' }), { statusCode: 404 });
    posts.p1.status = 'removed'; // a comment on a removed post is gone too
    await assert.rejects(() => reports.reportComment(ravi, 'c1', { reason: 'abusive' }), { statusCode: 404 });
  });
});

describe('the moderator queue', () => {
  const rep = (extra = {}) => ({ _id: 'r1', targetType: 'post', post: 'p1', comment: null, reason: 'spam', detail: 'ads', status: 'open', createdAt: 1, reporter: { _id: 'u-ravi', name: 'Ravi', email: 'ravi@rvce.edu.in' }, ...extra });

  test('defaults to open reports, oldest first; other statuses newest first', async () => {
    const q = [];
    reportFind = [rep()];
    posts.p1 = publishedPost({ role: 'SDE', summary: 'x'.repeat(400), isAnonymous: true, author: { _id: 'u-asha', name: 'Asha', email: 'asha@rvce.edu.in' } });
    const first = await reports.listReports(mod, {});
    assert.deepEqual(reportFilters[0], { status: 'open' });
    assert.equal(first.items.length, 1);
    assert.deepEqual(queueQueries.find((qq) => qq.calls?.some((c) => c[0] === 'sort')).calls.find((c) => c[0] === 'sort')[1], { createdAt: 1, _id: 1 }, 'open: oldest first');
    reportFilters.length = 0;
    queueQueries.length = 0;
    const sortOf = () => queueQueries.find((qq) => qq.calls?.some((c) => c[0] === 'sort')).calls.find((c) => c[0] === 'sort')[1];
    await reports.listReports(mod, { status: 'resolved', targetType: 'comment' });
    assert.deepEqual(sortOf(), { createdAt: -1, _id: -1 }, 'decided: newest first');
    assert.deepEqual(reportFilters[0], { status: 'resolved', targetType: 'comment' });
    void q;
  });
  test('staff see reporter, author and a trimmed snapshot; anonymity is flagged, not hidden from staff', async () => {
    reportFind = [rep()];
    posts.p1 = publishedPost({ role: 'SDE', summary: 'x'.repeat(400), isAnonymous: true, author: { _id: 'u-asha', name: 'Asha', email: 'asha@rvce.edu.in' } });
    openReports = [{ targetType: 'post', post: 'p1' }, { targetType: 'post', post: 'p1' }];
    const { items } = await reports.listReports(mod, {});
    const [item] = items;
    assert.deepEqual(item.reporter, { id: 'u-ravi', name: 'Ravi', email: 'ravi@rvce.edu.in' });
    assert.equal(item.target.isAnonymous, true);
    assert.equal(item.target.author.email, 'asha@rvce.edu.in');
    assert.ok(item.target.summary.length <= 201);
    assert.equal(item.openReportsOnTarget, 2);
  });
  test('a target that no longer exists is null, not a crash', async () => {
    reportFind = [rep({ post: 'gone' })];
    const { items } = await reports.listReports(mod, {});
    assert.equal(items[0].target, null);
  });
  test('comment targets show the body excerpt and their post id', async () => {
    reportFind = [rep({ targetType: 'comment', comment: 'c1' })];
    comments.c1 = publishedComment({ body: 'y'.repeat(500), author: { _id: 'u-asha', name: 'Asha', email: 'a@rvce.edu.in' } });
    const { items } = await reports.listReports(mod, {});
    assert.equal(items[0].target.type, 'comment');
    assert.equal(items[0].target.postId, 'p1');
    assert.ok(items[0].target.body.length <= 201);
  });
  test('paging: hasNext reflects the total', async () => {
    reportFind = [rep()];
    reportCounts = 5;
    const out = await reports.listReports(mod, { page: 1, limit: 1 });
    assert.equal(out.hasNext, true);
    assert.equal((await reports.listReports(mod, { page: 5, limit: 1 })).hasNext, false);
  });
});

describe('resolving a report', () => {
  const open = (extra = {}) => ({ _id: 'r1', targetType: 'post', post: 'p1', comment: null, status: 'open', ...extra });

  test('unknown -> 404; already decided -> 409 ALREADY_RESOLVED', async () => {
    await assert.rejects(() => reports.resolveReport(mod, 'r1', { action: 'dismiss' }, ctx), { statusCode: 404 });
    reportFind = [open({ status: 'resolved' })];
    await assert.rejects(() => reports.resolveReport(mod, 'r1', { action: 'dismiss' }, ctx), { statusCode: 409, code: 'ALREADY_RESOLVED' });
    assert.deepEqual(reportUpdates, []);
  });
  test('dismiss closes ALL open reports on the target and leaves the content alone', async () => {
    reportFind = [open()];
    posts.p1 = publishedPost();
    const out = await reports.resolveReport(mod, 'r1', { action: 'dismiss', note: 'fine' }, ctx);
    assert.equal(posts.p1.status, 'published');
    assert.equal(posts.p1.saved, 0);
    assert.deepEqual(reportUpdates[0].f, { status: 'open', targetType: 'post', post: 'p1', comment: null });
    assert.equal(reportUpdates[0].u.$set.status, 'dismissed');
    assert.equal(reportUpdates[0].u.$set.resolution, 'dismissed');
    assert.equal(reportUpdates[0].u.$set.resolvedBy, 'u-mod');
    assert.equal(reportUpdates[0].u.$set.note, 'fine');
    assert.deepEqual(out, { action: 'dismiss', resolution: 'dismissed', resolvedReports: 3 });
    assert.equal(audits[0].action, 'report_resolved');
    assert.equal(audits[0].meta.reports, 3);
  });
  test('remove takes the post down as staff, tells its writer, then closes the reports', async () => {
    reportFind = [open()];
    posts.p1 = publishedPost();
    const out = await reports.resolveReport(mod, 'r1', { action: 'remove' }, ctx);
    assert.equal(posts.p1.status, 'removed');
    assert.equal(posts.p1.removedBy, 'u-mod');
    assert.equal(notified[0].type, 'post_removed');
    assert.equal(notified[0].recipient, 'u-asha');
    assert.equal(reportUpdates[0].u.$set.status, 'resolved');
    assert.equal(out.resolution, 'removed');
    assert.ok(audits.some((a) => a.action === 'post_removed_by_staff'));
  });
  test('remove on a comment removes it (and its thread) through the same staff path', async () => {
    reportFind = [open({ targetType: 'comment', comment: 'c1' })];
    posts.p1 = publishedPost();
    comments.c1 = publishedComment();
    await reports.resolveReport(mod, 'r1', { action: 'remove' }, ctx);
    assert.equal(comments.c1.status, 'removed');
    assert.equal(comments.c1.removedBy, 'u-mod');
    assert.equal(notified[0].type, 'comment_removed');
    assert.ok(postUpdates[0].u.$inc.commentCount < 0);
  });
  test('remove when the content is already gone just closes the reports (already_removed)', async () => {
    reportFind = [open()];
    posts.p1 = publishedPost({ status: 'removed' });
    const out = await reports.resolveReport(mod, 'r1', { action: 'remove' }, ctx);
    assert.equal(out.resolution, 'already_removed');
    assert.equal(posts.p1.saved, 0);
    assert.deepEqual(notified, []);
    assert.equal(reportUpdates[0].u.$set.status, 'resolved');
  });
  test('if the removal fails the reports stay open', async () => {
    reportFind = [open()];
    posts.p1 = publishedPost();
    posts.p1.save = async () => { throw new Error('write failed'); };
    await assert.rejects(() => reports.resolveReport(mod, 'r1', { action: 'remove' }, ctx), /write failed/);
    assert.deepEqual(reportUpdates, []);
  });
});

describe('restoring removed content', () => {
  test('a moderator-removed post comes back, and its writer is told', async () => {
    posts.p1 = publishedPost({ status: 'removed', removedBy: 'u-mod', removedAt: new Date() });
    const out = await moderation.restorePost(mod, 'p1', ctx);
    assert.equal(posts.p1.status, 'published');
    assert.equal(posts.p1.removedBy, undefined);
    assert.equal(posts.p1.removedAt, undefined);
    assert.deepEqual(out, { id: 'p1', status: 'published' });
    assert.equal(audits[0].action, 'post_restored');
    assert.deepEqual([notified[0].type, notified[0].recipient], ['post_restored', 'u-asha']);
  });
  test('a post its writer deleted stays deleted (403 NOT_RESTORABLE); not removed -> 409; missing -> 404', async () => {
    posts.p1 = publishedPost({ status: 'removed', removedBy: 'u-asha' });
    await assert.rejects(() => moderation.restorePost(mod, 'p1', ctx), { statusCode: 403, code: 'NOT_RESTORABLE' });
    assert.equal(posts.p1.status, 'removed');
    posts.p1 = publishedPost();
    await assert.rejects(() => moderation.restorePost(mod, 'p1', ctx), { statusCode: 409, code: 'NOT_REMOVED' });
    await assert.rejects(() => moderation.restorePost(mod, 'zz', ctx), { statusCode: 404 });
    assert.deepEqual(notified, []);
  });
  test('removal with no recorded remover is treated as not restorable, never guessed', async () => {
    posts.p1 = publishedPost({ status: 'removed' });
    await assert.rejects(() => moderation.restorePost(mod, 'p1', ctx), { code: 'NOT_RESTORABLE' });
  });
  test('a question comes back with the replies removed WITH it, and commentCount follows', async () => {
    const at = new Date();
    posts.p1 = publishedPost();
    comments.c1 = publishedComment({ status: 'removed', removedBy: 'u-mod', removedAt: at });
    commentUpdates.cascade = 2;
    const out = await moderation.restoreComment(mod, 'c1', ctx);
    assert.equal(out.restoredReplies, 2);
    assert.deepEqual(commentUpdates[0].f, { parent: 'c1', status: 'removed', removedBy: 'u-mod', removedAt: at });
    assert.deepEqual(postUpdates[0], { f: { _id: 'p1' }, u: { $inc: { commentCount: 3 } } });
    assert.equal(audits[0].action, 'comment_restored');
    assert.equal(notified[0].type, 'comment_restored');
  });
  test('a reply restores alone (no cascade) and only under a published question', async () => {
    posts.p1 = publishedPost();
    comments.q = publishedComment({ _id: 'q' });
    comments.c2 = publishedComment({ _id: 'c2', parent: 'q', status: 'removed', removedBy: 'u-mod', removedAt: new Date() });
    const out = await moderation.restoreComment(mod, 'c2', ctx);
    assert.equal(out.restoredReplies, 0);
    assert.deepEqual(commentUpdates, []);
    assert.equal(postUpdates[0].u.$inc.commentCount, 1);

    comments.c3 = publishedComment({ _id: 'c3', parent: 'q', status: 'removed', removedBy: 'u-mod', removedAt: new Date() });
    comments.q.status = 'removed';
    await assert.rejects(() => moderation.restoreComment(mod, 'c3', ctx), { statusCode: 409, code: 'PARENT_REMOVED' });
  });
  test('cannot restore a comment on a removed post, a self-deleted comment, or a live one', async () => {
    posts.p1 = publishedPost({ status: 'removed' });
    comments.c1 = publishedComment({ status: 'removed', removedBy: 'u-mod', removedAt: new Date() });
    await assert.rejects(() => moderation.restoreComment(mod, 'c1', ctx), { code: 'POST_REMOVED' });
    posts.p1.status = 'published';
    comments.c1.removedBy = 'u-asha';
    await assert.rejects(() => moderation.restoreComment(mod, 'c1', ctx), { code: 'NOT_RESTORABLE' });
    comments.c1.status = 'published';
    await assert.rejects(() => moderation.restoreComment(mod, 'c1', ctx), { code: 'NOT_REMOVED' });
    await assert.rejects(() => moderation.restoreComment(mod, 'zz', ctx), { statusCode: 404 });
    assert.deepEqual(postUpdates, []);
  });
  test('the removed list marks which items staff may restore', async () => {
    posts.a = publishedPost({ _id: 'a', status: 'removed', removedBy: 'u-mod', author: { _id: 'u-asha', name: 'Asha', email: 'a@x' }, summary: 's' });
    posts.b = publishedPost({ _id: 'b', status: 'removed', removedBy: 'u-asha', author: { _id: 'u-asha', name: 'Asha', email: 'a@x' }, summary: 's' });
    posts.c = publishedPost({ _id: 'c', status: 'removed', author: { _id: 'u-asha', name: 'Asha', email: 'a@x' }, summary: 's' });
    const { items } = await moderation.listRemoved(mod, { type: 'posts' });
    assert.deepEqual(items.map((i) => [i.id, i.removedByStaff, i.canRestore]), [['a', true, true], ['b', false, false], ['c', false, false]]);
  });
});

describe('admin account tools', () => {
  const target = (extra = {}) => ({ ...doc({ _id: 'u-ravi', name: 'Ravi', email: 'ravi@rvce.edu.in', role: 'student', isVerified: true }), ...extra });

  test('the list searches literally (regex characters are escaped) and never shows hashes', async () => {
    userFind = [{ _id: 'u1', name: 'A', email: 'a@x', role: 'student', passwordHash: 'SECRET', createdAt: 1 }];
    const out = await adminUsers.listUsers(admin, { q: 'a.*(', role: 'student', suspended: false });
    const regex = userFilter.$or[0].email.$regex;
    assert.equal(regex, 'a\\.\\*\\(');
    assert.deepEqual(userFilter.isSuspended, { $ne: true });
    assert.equal(userFilter.role, 'student');
    assert.equal(JSON.stringify(out).includes('SECRET'), false);
    await adminUsers.listUsers(admin, { suspended: true });
    assert.equal(userFilter.isSuspended, true);
  });
  test('changing a role locks it against the env bootstrap and is audited', async () => {
    users['u-ravi'] = target();
    const out = await adminUsers.changeRole(admin, 'u-ravi', { role: 'moderator' }, ctx);
    assert.equal(users['u-ravi'].role, 'moderator');
    assert.equal(users['u-ravi'].roleLocked, true);
    assert.equal(out.role, 'moderator');
    assert.deepEqual(audits[0].meta, { userId: 'u-ravi', from: 'student', to: 'moderator' });
    assert.equal(audits[0].action, 'user_role_changed');
  });
  test('no-op role change saves nothing; self, admins and unknown users are refused', async () => {
    users['u-ravi'] = target({ role: 'moderator' });
    await adminUsers.changeRole(admin, 'u-ravi', { role: 'moderator' }, ctx);
    assert.equal(users['u-ravi'].saved, 0);
    await assert.rejects(() => adminUsers.changeRole(admin, 'u-admin', { role: 'student' }, ctx), { statusCode: 403 });
    users['u-other'] = target({ _id: 'u-other', role: 'admin' });
    await assert.rejects(() => adminUsers.changeRole(admin, 'u-other', { role: 'student' }, ctx), { statusCode: 403 });
    await assert.rejects(() => adminUsers.changeRole(admin, 'u-none', { role: 'student' }, ctx), { statusCode: 404 });
    assert.equal(users['u-other'].role, 'admin');
  });
  test('suspending signs the person out everywhere and is audited', async () => {
    users['u-ravi'] = target();
    const out = await adminUsers.suspendUser(admin, 'u-ravi', { reason: 'abuse' }, ctx);
    assert.equal(users['u-ravi'].isSuspended, true);
    assert.equal(users['u-ravi'].suspendedReason, 'abuse');
    assert.ok(users['u-ravi'].suspendedAt instanceof Date);
    assert.equal(tokenUpdates[0].f.user, 'u-ravi');
    assert.ok(tokenUpdates[0].u.$set.revokedAt instanceof Date);
    assert.equal(out.isSuspended, true);
    assert.equal(audits[0].action, 'user_suspended');
  });
  test('suspend again keeps the original suspension time; self and admins are refused', async () => {
    const first = new Date('2026-01-01');
    users['u-ravi'] = target({ isSuspended: true, suspendedAt: first });
    await adminUsers.suspendUser(admin, 'u-ravi', {}, ctx);
    assert.equal(users['u-ravi'].suspendedAt, first);
    await assert.rejects(() => adminUsers.suspendUser(admin, 'u-admin', {}, ctx), { statusCode: 403 });
    users['u-other'] = target({ _id: 'u-other', role: 'admin' });
    await assert.rejects(() => adminUsers.suspendUser(admin, 'u-other', {}, ctx), { statusCode: 403 });
    assert.equal(users['u-other'].isSuspended, undefined);
  });
  test('unsuspending clears the suspension and is audited', async () => {
    users['u-ravi'] = target({ isSuspended: true, suspendedAt: new Date(), suspendedReason: 'abuse' });
    const out = await adminUsers.unsuspendUser(admin, 'u-ravi', ctx);
    assert.equal(users['u-ravi'].isSuspended, false);
    assert.equal(users['u-ravi'].suspendedAt, undefined);
    assert.equal(out.isSuspended, false);
    assert.equal(audits[0].action, 'user_unsuspended');
    await assert.rejects(() => adminUsers.unsuspendUser(admin, 'u-admin', ctx), { statusCode: 403 });
  });
});

describe('a role an admin set by hand survives the email-based bootstrap', () => {
  // The real auth service with its models faked. verifyEmail and login both re-derive a role from
  // ADMIN_EMAILS / MODERATOR_EMAILS ('spc@rvce.edu.in' is listed as a moderator in testSupport/setupEnv.js).
  test('verifyEmail: a locked role is left alone, an unlocked one follows the env list', async () => {
    const { Otp, OTP_PURPOSES } = await import('../src/models/Otp.js');
    const { hashCode } = await import('../src/services/otp.service.js');
    const auth = await import('../src/services/auth.service.js');
    const email = 'spc@rvce.edu.in';
    for (const [roleLocked, expected] of [[true, 'student'], [false, 'moderator']]) {
      const user = doc({ _id: 'u-spc', email, role: 'student', roleLocked, isVerified: false });
      mock.method(Otp, 'findOneAndUpdate', async () => ({ _id: 'o1', codeHash: hashCode(email, OTP_PURPOSES.VERIFY_EMAIL, '123456') }));
      mock.method(Otp, 'deleteOne', async () => ({ deletedCount: 1 }));
      mock.method(User, 'findOne', async () => user);
      mock.method(RefreshToken, 'create', async () => ({}));
      await auth.verifyEmail({ email, code: '123456' }, ctx);
      assert.equal(user.role, expected, `roleLocked=${roleLocked}`);
      mock.restoreAll();
    }
  });
});
