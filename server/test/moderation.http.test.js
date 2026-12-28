// HTTP-level moderation route tests that need NO database: the user lookup is stubbed and buffering is
// off, so a request that reaches the database would hang/fail. Everything here is rejected before it.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import '../testSupport/setupEnv.js';

const mongoose = (await import('mongoose')).default;
const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { User } = await import('../src/models/User.js');
const { signAccessToken } = await import('../src/utils/tokens.js');

mongoose.set('bufferCommands', false);

const H = { 'X-Requested-With': 'prepboard' };
const ID = '665f1c2e8f1b2a0012345678';
const OTHER = '665f1c2e8f1b2a0012345679';

let app;
let role = 'student';
let suspended = false;
const cookie = () => `pb_access=${signAccessToken({ id: ID })}`;

before(() => {
  app = createApp();
  mock.method(User, 'findById', async () => ({ id: ID, _id: ID, isVerified: true, isSuspended: suspended, role, email: 'a@rvce.edu.in', name: 'A' }));
});
after(() => mock.restoreAll());

const as = (r) => ((role = r), (suspended = false), r);
const authed = (method, path) => request(app)[method](path).set(H).set('Cookie', cookie());

const staffRoutes = [
  ['get', '/api/admin/reports'],
  ['post', `/api/admin/reports/${ID}/resolve`],
  ['get', '/api/admin/removed'],
  ['post', `/api/admin/posts/${ID}/restore`],
  ['post', `/api/admin/comments/${ID}/restore`],
];
const adminRoutes = [
  ['get', '/api/admin/users'],
  ['patch', `/api/admin/users/${OTHER}/role`],
  ['post', `/api/admin/users/${OTHER}/suspend`],
  ['post', `/api/admin/users/${OTHER}/unsuspend`],
];

describe('login is required everywhere', () => {
  for (const [method, path] of [...staffRoutes, ...adminRoutes, ['post', `/api/posts/${ID}/report`], ['post', `/api/comments/${ID}/report`]]) {
    test(`${method.toUpperCase()} ${path} without a session -> 401`, async () => {
      const res = await request(app)[method](path).set(H).send({});
      assert.equal(res.status, 401);
    });
  }
});

describe('CSRF header on writes', () => {
  test('every write without X-Requested-With -> 403 CSRF_BLOCKED', async () => {
    as('admin');
    for (const [method, path] of [...staffRoutes, ...adminRoutes, ['post', `/api/posts/${ID}/report`]].filter(([m]) => m !== 'get')) {
      const res = await request(app)[method](path).set('Cookie', cookie()).send({});
      assert.equal(res.status, 403, path);
      assert.equal(res.body.error.code, 'CSRF_BLOCKED');
    }
  });
});

describe('a student never reaches the staff or admin API', () => {
  test('403 on every staff and admin route, even with an invalid body (role is checked first)', async () => {
    as('student');
    for (const [method, path] of [...staffRoutes, ...adminRoutes]) {
      const res = await authed(method, path).send({ junk: true });
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.error.details, undefined, 'a student learns nothing about the validation shape');
    }
  });
  test('a malformed id gives a student 403, not 404 (nothing to probe)', async () => {
    as('student');
    assert.equal((await authed('post', '/api/admin/reports/nope/resolve').send({})).status, 403);
  });
});

describe('a moderator reaches moderation, not account management', () => {
  test('403 on every admin-only route', async () => {
    as('moderator');
    for (const [method, path] of adminRoutes) {
      assert.equal((await authed(method, path).send({ role: 'moderator' })).status, 403, `${method} ${path}`);
    }
  });
  test('moderation routes pass the role gate (validation answers instead)', async () => {
    as('moderator');
    assert.equal((await authed('post', `/api/admin/reports/${ID}/resolve`).send({})).status, 400);
    assert.equal((await authed('get', '/api/admin/reports?status=weird')).status, 400);
    assert.equal((await authed('get', '/api/admin/removed?type=users')).status, 400);
  });
});

describe('suspended accounts are locked out of everything', () => {
  test('a valid token for a suspended user -> 403 ACCOUNT_SUSPENDED', async () => {
    as('admin');
    suspended = true;
    const res = await authed('get', '/api/admin/reports');
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ACCOUNT_SUSPENDED');
    suspended = false;
  });
});

describe('validation before the database', () => {
  test('resolve: action is required and strict', async () => {
    as('moderator');
    const resolve = (b) => authed('post', `/api/admin/reports/${ID}/resolve`).send(b);
    for (const bad of [{}, { action: 'ban' }, { action: 'remove', status: 'resolved' }, { action: 'remove', note: 'x'.repeat(301) }, { action: { $ne: 1 } }]) {
      assert.equal((await resolve(bad)).status, 400, JSON.stringify(bad).slice(0, 50));
    }
  });
  test('malformed ids -> 404', async () => {
    as('moderator');
    for (const id of ['nope', '123', `${ID}0`]) {
      assert.equal((await authed('post', `/api/admin/reports/${id}/resolve`).send({ action: 'dismiss' })).status, 404);
      assert.equal((await authed('post', `/api/admin/posts/${id}/restore`)).status, 404);
      assert.equal((await authed('post', `/api/admin/comments/${id}/restore`)).status, 404);
    }
    as('admin');
    assert.equal((await authed('post', '/api/admin/users/nope/suspend').send({})).status, 404);
  });
  test('admin: role can only be student or moderator, never admin', async () => {
    as('admin');
    const change = (b) => authed('patch', `/api/admin/users/${OTHER}/role`).send(b);
    for (const bad of [{}, { role: 'admin' }, { role: 'superuser' }, { role: 'moderator', roleLocked: false }, { role: ['moderator'] }]) {
      assert.equal((await change(bad)).status, 400, JSON.stringify(bad));
    }
  });
  test('admin: user list filters are validated', async () => {
    as('admin');
    for (const qs of ['role=admin2', 'suspended=maybe', 'limit=500', 'page=0']) {
      assert.equal((await authed('get', `/api/admin/users?${qs}`)).status, 400, qs);
    }
  });
  test('reporting: reason and detail are validated, own fields rejected', async () => {
    as('student');
    for (const path of [`/api/posts/${ID}/report`, `/api/comments/${ID}/report`]) {
      for (const bad of [{}, { reason: 'boring' }, { reason: 'other' }, { reason: 'other', detail: 'hi' }, { reason: 'spam', detail: 'x'.repeat(501) }, { reason: 'spam', reporter: OTHER }, { reason: 'spam', status: 'resolved' }]) {
        assert.equal((await authed('post', path).send(bad)).status, 400, `${path} ${JSON.stringify(bad).slice(0, 40)}`);
      }
    }
  });
  test('reporting: malformed ids -> 404', async () => {
    as('student');
    assert.equal((await authed('post', '/api/posts/nope/report').send({ reason: 'spam' })).status, 404);
    assert.equal((await authed('post', '/api/comments/nope/report').send({ reason: 'spam' })).status, 404);
  });
});
