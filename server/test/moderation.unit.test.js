import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { Report, REPORT_REASONS, REPORT_STATUS } = await import('../src/models/Report.js');
const { User } = await import('../src/models/User.js');
const v = await import('../src/validators/moderation.validators.js');
const { excerpt } = await import('../src/utils/text.js');
const { Notification } = await import('../src/models/Notification.js');
const { presentNotification } = await import('../src/utils/notificationPresenter.js');

const oid = '665f1c2e8f1b2a0012345678';
const ok = (schema, data) => schema.safeParse(data);

describe('Report model', () => {
  test('a valid post report validates; defaults are open and no comment', async () => {
    const r = new Report({ reporter: oid, targetType: 'post', post: oid, reason: 'spam' });
    await r.validate();
    assert.equal(r.status, 'open');
    assert.equal(r.comment, null);
    assert.equal(r.detail, '');
  });
  test('reason, targetType and status are closed lists', async () => {
    for (const bad of [{ reason: 'boring' }, { targetType: 'user' }, { status: 'banned' }]) {
      const r = new Report({ reporter: oid, targetType: 'post', post: oid, reason: 'spam', ...bad });
      await assert.rejects(() => r.validate(), /ValidationError/);
    }
    assert.deepEqual(REPORT_REASONS, ['spam', 'abusive', 'misleading', 'privacy', 'other']);
    assert.deepEqual(REPORT_STATUS, ['open', 'resolved', 'dismissed']);
  });
  test('reporter, post and reason are required', async () => {
    await assert.rejects(() => new Report({ targetType: 'post' }).validate(), /reporter|post|reason/);
  });
  test('one report per reporter per target is a UNIQUE index; queue lookups are indexed', () => {
    const idx = Report.schema.indexes();
    const unique = idx.find(([k, o]) => o?.unique && k.reporter && k.targetType && k.post && 'comment' in k);
    assert.ok(unique, 'unique {reporter,targetType,post,comment}');
    assert.ok(idx.some(([k]) => k.status === 1 && k.createdAt === 1));
  });
});

describe('moderation validators', () => {
  test('createReport: reason required; other needs a real explanation', () => {
    assert.ok(ok(v.createReportSchema, { reason: 'spam' }).success);
    assert.ok(ok(v.createReportSchema, { reason: 'other', detail: 'this is why' }).success);
    const r = ok(v.createReportSchema, { reason: 'other', detail: 'no' });
    assert.equal(r.success, false);
    assert.deepEqual(r.error.issues[0].path, ['detail']);
    assert.equal(ok(v.createReportSchema, { reason: 'other' }).success, false);
    assert.equal(ok(v.createReportSchema, {}).success, false);
  });
  test('createReport is strict: nothing server-controlled gets in', () => {
    for (const extra of [{ reporter: oid }, { status: 'resolved' }, { post: oid }, { targetType: 'post' }]) {
      assert.equal(ok(v.createReportSchema, { reason: 'spam', ...extra }).success, false);
    }
  });
  test('resolve: only remove or dismiss, note bounded and optional', () => {
    assert.ok(ok(v.resolveReportSchema, { action: 'remove' }).success);
    assert.ok(ok(v.resolveReportSchema, { action: 'dismiss', note: 'fine' }).success);
    for (const bad of [{}, { action: 'ban' }, { action: 'remove', note: 'x'.repeat(301) }, { action: 'remove', resolution: 'removed' }]) {
      assert.equal(ok(v.resolveReportSchema, bad).success, false);
    }
  });
  test('queue queries default sensibly and reject junk', () => {
    assert.deepEqual(
      (({ status, page, limit }) => ({ status, page, limit }))(v.reportListQuerySchema.parse({})),
      { status: 'open', page: 1, limit: 20 },
    );
    assert.equal(v.removedListQuerySchema.parse({}).type, 'posts');
    for (const bad of [{ status: 'x' }, { targetType: 'user' }, { limit: '999' }]) assert.equal(ok(v.reportListQuerySchema, bad).success, false);
    assert.equal(ok(v.removedListQuerySchema, { type: 'users' }).success, false);
  });
  test('user list: suspended becomes a boolean', () => {
    assert.equal(v.userListQuerySchema.parse({ suspended: 'true' }).suspended, true);
    assert.equal(v.userListQuerySchema.parse({ suspended: 'false' }).suspended, false);
    assert.equal(ok(v.userListQuerySchema, { suspended: 'maybe' }).success, false);
  });
  test('role change can NEVER grant admin', () => {
    assert.ok(ok(v.changeRoleSchema, { role: 'moderator' }).success);
    assert.ok(ok(v.changeRoleSchema, { role: 'student' }).success);
    assert.equal(ok(v.changeRoleSchema, { role: 'admin' }).success, false);
    assert.equal(ok(v.changeRoleSchema, { role: 'moderator', roleLocked: true }).success, false);
  });
  test('suspend reason is optional and short', () => {
    assert.ok(ok(v.suspendSchema, {}).success);
    assert.ok(ok(v.suspendSchema, { reason: 'abuse' }).success);
    assert.equal(ok(v.suspendSchema, { reason: 'x'.repeat(201) }).success, false);
    assert.equal(ok(v.suspendSchema, { isSuspended: false }).success, false);
  });
});

describe('User model additions', () => {
  test('new fields default to not suspended, not locked', () => {
    const u = new User({ name: 'A', email: 'a@rvce.edu.in', passwordHash: 'x' });
    assert.equal(u.isSuspended, false);
    assert.equal(u.roleLocked, false);
  });
  test('a suspension reason is capped', async () => {
    const u = new User({ name: 'A', email: 'a@rvce.edu.in', passwordHash: 'x', suspendedReason: 'x'.repeat(201) });
    await assert.rejects(() => u.validate(), /suspendedReason/);
  });
  test('the public JSON never carries suspension details', () => {
    const u = new User({ name: 'A', email: 'a@rvce.edu.in', passwordHash: 'x', isSuspended: true, suspendedReason: 'private' });
    const json = JSON.stringify(u.toPublic ? u.toPublic() : u.toJSON());
    assert.equal(json.includes('private'), false);
    assert.equal(json.includes('passwordHash'), false);
  });
});

describe('helpers and notification types for restore', () => {
  test('excerpt trims long text and leaves short text alone', () => {
    assert.equal(excerpt('short'), 'short');
    assert.ok(excerpt('x'.repeat(500)).length <= 201);
    assert.equal(excerpt(undefined), '');
  });
  test('restore notifications exist and say who acted without naming anyone', () => {
    assert.ok(Notification.schema.path('type').enumValues.includes('post_restored'));
    const n = presentNotification({ _id: oid, type: 'post_restored', post: oid, company: 'TCS', createdAt: new Date() });
    assert.match(n.message, /moderator restored your TCS post/);
    const c = presentNotification({ _id: oid, type: 'comment_restored', post: oid, comment: oid, company: 'TCS', createdAt: new Date() });
    assert.match(c.message, /restored your comment/);
  });
});
