// HTTP-level comment route tests that need NO database (same approach as posts.http.test.js):
// the user lookup is stubbed and database buffering is off, so every test here also proves the
// request was rejected BEFORE the database.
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
const POST_ID = '665f1c2e8f1b2a0012345678';
const COMMENT_ID = '665f1c2e8f1b2a0012345679';
const ROUND_ID = '665f1c2e8f1b2a001234567a';

let app;
let cookie;

before(() => {
  app = createApp();
  cookie = `pb_access=${signAccessToken({ id: POST_ID })}`;
  mock.method(User, 'findById', async () => ({ id: POST_ID, _id: POST_ID, isVerified: true, role: 'student', email: 'a@rvce.edu.in', name: 'A' }));
});
after(() => mock.restoreAll());

const authed = (method, path) => request(app)[method](path).set(H).set('Cookie', cookie);

describe('login is required', () => {
  const routes = [
    ['get', `/api/posts/${POST_ID}/comments`],
    ['post', `/api/posts/${POST_ID}/comments`],
    ['patch', `/api/comments/${COMMENT_ID}`],
    ['delete', `/api/comments/${COMMENT_ID}`],
  ];
  for (const [method, path] of routes) {
    test(`${method.toUpperCase()} ${path} without a session -> 401`, async () => {
      const res = await request(app)[method](path).set(H).send(method === 'get' || method === 'delete' ? undefined : { body: 'hello' });
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHORIZED');
    });
  }
});

describe('CSRF header on writes', () => {
  test('POST, PATCH and DELETE without X-Requested-With -> 403', async () => {
    for (const [method, path] of [['post', `/api/posts/${POST_ID}/comments`], ['patch', `/api/comments/${COMMENT_ID}`], ['delete', `/api/comments/${COMMENT_ID}`]]) {
      const res = await request(app)[method](path).set('Cookie', cookie).send({ body: 'hello' });
      assert.equal(res.status, 403, method);
      assert.equal(res.body.error.code, 'CSRF_BLOCKED');
    }
  });
});

describe('creating a comment: validation happens before the database', () => {
  const create = (body) => authed('post', `/api/posts/${POST_ID}/comments`).send(body);

  test('empty body -> 400 naming the field', async () => {
    const res = await create({});
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.ok(res.body.error.details.some((d) => d.path === 'body'));
  });
  test('server-controlled fields are rejected, not ignored', async () => {
    for (const extra of [{ byPostAuthor: true }, { isPostAuthor: true }, { status: 'removed' }, { author: POST_ID }, { post: POST_ID }]) {
      assert.equal((await create({ body: 'A valid comment', ...extra })).status, 400, JSON.stringify(extra));
    }
  });
  test('too short, too long, wrong types, bad ids -> 400', async () => {
    for (const bad of [{ body: 'x' }, { body: 'x'.repeat(2001) }, { body: 123 }, { body: 'valid text', isAnonymous: 'yes' }, { body: 'valid text', roundId: 'nope' }, { body: 'valid text', parentId: '123' }]) {
      assert.equal((await create(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
    }
  });
  test('a reply that also names a round -> 400 on roundId', async () => {
    const res = await create({ body: 'valid text', parentId: COMMENT_ID, roundId: ROUND_ID });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.details[0].path, 'roundId');
  });
  test('NoSQL operators are neutralised and rejected', async () => {
    assert.equal((await create({ body: { $gt: '' } })).status, 400);
    assert.equal((await create({ body: 'valid text', roundId: { $ne: null } })).status, 400);
  });
});

describe('ids and queries are checked before the database', () => {
  test('malformed post or comment ids -> 404', async () => {
    for (const id of ['not-an-id', '123', 'aaaaaaaaaaaa', `${POST_ID}0`]) {
      assert.equal((await authed('get', `/api/posts/${id}/comments`)).status, 404, `get ${id}`);
      assert.equal((await authed('post', `/api/posts/${id}/comments`).send({ body: 'hello there' })).status, 404, `post ${id}`);
      const patch = await authed('patch', `/api/comments/${id}`).send({ body: 'hello there' });
      assert.equal(patch.status, 404, `patch ${id}`);
      assert.equal(patch.body.error.message, 'Comment not found');
      assert.equal((await authed('delete', `/api/comments/${id}`)).status, 404, `delete ${id}`);
    }
  });
  test('listing: bad query values -> 400', async () => {
    for (const qs of ['limit=999', 'limit=0', 'page=0', 'page=abc', 'roundId=nope', `roundId=${ROUND_ID}&roundId=${ROUND_ID}`]) {
      const res = await authed('get', `/api/posts/${POST_ID}/comments?${qs}`);
      assert.equal(res.status, 400, qs);
    }
  });
  test('editing: empty body, too short, or extra fields -> 400', async () => {
    const edit = (body) => authed('patch', `/api/comments/${COMMENT_ID}`).send(body);
    assert.equal((await edit({})).status, 400);
    assert.equal((await edit({ body: 'x' })).status, 400);
    assert.equal((await edit({ body: 'valid text', isAnonymous: true })).status, 400);
    assert.equal((await edit({ body: 'valid text', byPostAuthor: true })).status, 400);
  });
  test('responses carry no stack traces', async () => {
    const res = await authed('post', `/api/posts/${POST_ID}/comments`).send({});
    assert.equal(JSON.stringify(res.body).includes('node_modules'), false);
  });
});
