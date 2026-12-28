// HTTP guard tests for folders, bookmarks and helpful votes. No database: the user lookup is stubbed
// and buffering is off, so each passing test also proves the request was refused BEFORE the database.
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
const ID2 = '665f1c2e8f1b2a0012345679';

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
  ['get', '/api/folders'],
  ['post', '/api/folders'],
  ['patch', `/api/folders/${ID}`],
  ['delete', `/api/folders/${ID}`],
  ['get', '/api/bookmarks'],
  ['patch', `/api/bookmarks/${ID}`],
  ['delete', `/api/bookmarks/${ID}`],
  ['put', `/api/posts/${ID}/bookmark`],
  ['put', `/api/posts/${ID}/helpful`],
  ['delete', `/api/posts/${ID}/helpful`],
];
const WRITES = ROUTES.filter(([m]) => m !== 'get');

describe('login and CSRF', () => {
  for (const [method, path] of ROUTES) {
    test(`${method.toUpperCase()} ${path} without a session -> 401`, async () => {
      const res = await request(app)[method](path).set(H);
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHORIZED');
    });
  }
  test('every write without X-Requested-With -> 403', async () => {
    for (const [method, path] of WRITES) {
      const res = await request(app)[method](path).set('Cookie', cookie).send({ name: 'x' });
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.error.code, 'CSRF_BLOCKED');
    }
  });
});

describe('folders: validation before the database', () => {
  test('create: bad bodies -> 400', async () => {
    for (const bad of [{}, { name: '' }, { name: 'x'.repeat(61) }, { name: 'ok', owner: ID }, { name: { $gt: '' } }, { name: 'ok', description: 'd'.repeat(201) }]) {
      const res = await authed('post', '/api/folders').send(bad);
      assert.equal(res.status, 400, JSON.stringify(bad).slice(0, 60));
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    }
  });
  test('update: empty or unknown fields -> 400', async () => {
    assert.equal((await authed('patch', `/api/folders/${ID}`).send({})).status, 400);
    assert.equal((await authed('patch', `/api/folders/${ID}`).send({ owner: ID2 })).status, 400);
  });
  test('malformed folder ids -> 404 "Folder not found"', async () => {
    for (const id of ['nope', '123', `${ID}0`]) {
      const patch = await authed('patch', `/api/folders/${id}`).send({ name: 'Valid' });
      assert.equal(patch.status, 404);
      assert.equal(patch.body.error.message, 'Folder not found');
      assert.equal((await authed('delete', `/api/folders/${id}`)).status, 404);
    }
  });
});

describe('bookmarks and votes: validation before the database', () => {
  test('save: bad bodies -> 400', async () => {
    for (const bad of [{ folderId: 'nope' }, { folderId: { $ne: null } }, { note: 'n'.repeat(501) }, { post: ID2 }, { owner: ID2 }]) {
      assert.equal((await authed('put', `/api/posts/${ID}/bookmark`).send(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
    }
  });
  test('malformed ids -> 404', async () => {
    for (const id of ['nope', '123', `${ID}0`]) {
      assert.equal((await authed('put', `/api/posts/${id}/bookmark`).send({})).status, 404);
      assert.equal((await authed('put', `/api/posts/${id}/helpful`)).status, 404);
      assert.equal((await authed('delete', `/api/posts/${id}/helpful`)).status, 404);
      const patch = await authed('patch', `/api/bookmarks/${id}`).send({ note: 'hello' });
      assert.equal(patch.status, 404);
      assert.equal(patch.body.error.message, 'Bookmark not found');
      assert.equal((await authed('delete', `/api/bookmarks/${id}`)).status, 404);
    }
  });
  test('update: empty body or an attempt to re-point the bookmark -> 400', async () => {
    assert.equal((await authed('patch', `/api/bookmarks/${ID}`).send({})).status, 400);
    assert.equal((await authed('patch', `/api/bookmarks/${ID}`).send({ post: ID2 })).status, 400);
  });
  test('list: bad queries -> 400', async () => {
    for (const qs of ['folderId=all', 'folderId=123', 'limit=99', 'limit=0', 'page=0', 'page=x']) {
      assert.equal((await authed('get', `/api/bookmarks?${qs}`)).status, 400, qs);
    }
  });
});
