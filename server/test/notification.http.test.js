// HTTP guard tests for notifications. No database: the user lookup is stubbed and buffering is off.
import { test, describe, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const mongoose = (await import('mongoose')).default;
const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { User } = await import('../src/models/User.js');
const { signAccessToken } = await import('../src/utils/tokens.js');

mongoose.set('bufferCommands', false);

const H = { 'X-Requested-With': 'prepboard' };
const ID = '665f1c2e8f1b2a0012345678';

let app;
let cookie;

before(() => {
  app = createApp();
  cookie = `pb_access=${signAccessToken({ id: ID })}`;
  mock.method(User, 'findById', async () => ({ id: ID, _id: ID, isVerified: true, role: 'student', email: 'a@rvce.edu.in', name: 'A' }));
});
after(() => mock.restoreAll());

const authed = (method, path) => request(app)[method](path).set(H).set('Cookie', cookie);

const ROUTES = [
  ['get', '/api/notifications'],
  ['get', '/api/notifications/unread-count'],
  ['post', '/api/notifications/read-all'],
  ['patch', `/api/notifications/${ID}/read`],
  ['delete', `/api/notifications/${ID}`],
];

describe('login and CSRF', () => {
  for (const [method, path] of ROUTES) {
    test(`${method.toUpperCase()} ${path} without a session -> 401`, async () => {
      const res = await request(app)[method](path).set(H);
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHORIZED');
    });
  }
  test('writes without X-Requested-With -> 403 CSRF_BLOCKED', async () => {
    for (const [method, path] of ROUTES.filter(([m]) => m !== 'get')) {
      const res = await request(app)[method](path).set('Cookie', cookie);
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.error.code, 'CSRF_BLOCKED');
    }
  });
});

describe('validation before the database', () => {
  test('malformed ids -> 404 "Notification not found"', async () => {
    for (const id of ['nope', '123', `${ID}0`]) {
      const patch = await authed('patch', `/api/notifications/${id}/read`);
      assert.equal(patch.status, 404, id);
      assert.equal(patch.body.error.message, 'Notification not found');
      assert.equal((await authed('delete', `/api/notifications/${id}`)).status, 404, id);
    }
  });
  test('bad list queries -> 400', async () => {
    for (const qs of ['unread=yes', 'unread=1', 'limit=99', 'limit=0', 'page=0', 'page=x']) {
      assert.equal((await authed('get', `/api/notifications?${qs}`)).status, 400, qs);
    }
  });
});
