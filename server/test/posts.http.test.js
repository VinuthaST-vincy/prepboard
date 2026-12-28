// HTTP-level post route tests that need NO database. The user lookup is stubbed so authenticate()
// passes, and database buffering is switched off: if any request wrongly reached MongoDB it would
// fail immediately instead of hanging. So every test here also proves "rejected BEFORE the database".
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
const ID = '665f1c2e8f1b2a0012345678'; // a well-formed id
const YEAR = new Date().getFullYear();
const validPost = () => ({
  company: 'TCS',
  role: 'SDE',
  outcome: 'selected',
  difficulty: 'easy',
  year: YEAR,
  summary: 'A reasonably long summary of the process.',
  rounds: [{ type: 'hr', description: 'A normal HR conversation.' }],
});

let app;
let cookie;
let findUser;

before(() => {
  app = createApp();
  cookie = `pb_access=${signAccessToken({ id: ID })}`;
  findUser = mock.method(User, 'findById', async () => ({ id: ID, _id: ID, isVerified: true, role: 'student', email: 'a@rvce.edu.in', name: 'A' }));
});
after(() => mock.restoreAll());

describe('login is required for every post route', () => {
  const routes = [
    ['get', '/api/posts'],
    ['get', '/api/posts/mine'],
    ['get', `/api/posts/${ID}`],
    ['post', '/api/posts'],
    ['patch', `/api/posts/${ID}`],
    ['delete', `/api/posts/${ID}`],
  ];
  for (const [method, path] of routes) {
    test(`${method.toUpperCase()} ${path} without a session -> 401`, async () => {
      const res = await request(app)[method](path).set(H).send(method === 'get' || method === 'delete' ? undefined : { x: 1 });
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHORIZED');
    });
  }
  test('a valid token for a deleted or unverified user -> 401', async () => {
    findUser.mock.mockImplementationOnce(async () => null);
    assert.equal((await request(app).get('/api/posts').set('Cookie', cookie)).status, 401);
    findUser.mock.mockImplementationOnce(async () => ({ isVerified: false }));
    assert.equal((await request(app).get('/api/posts').set('Cookie', cookie)).status, 401);
  });
  test('a tampered token -> 401', async () => {
    const res = await request(app).get('/api/posts').set('Cookie', `${cookie}x`);
    assert.equal(res.status, 401);
  });
});

describe('CSRF header on writes', () => {
  test('POST, PATCH and DELETE without X-Requested-With -> 403', async () => {
    for (const [method, path] of [['post', '/api/posts'], ['patch', `/api/posts/${ID}`], ['delete', `/api/posts/${ID}`]]) {
      const res = await request(app)[method](path).set('Cookie', cookie).send({ role: 'x' });
      assert.equal(res.status, 403, method);
      assert.equal(res.body.error.code, 'CSRF_BLOCKED');
    }
  });
});

describe('create: validation happens before the database', () => {
  const post = (body) => request(app).post('/api/posts').set(H).set('Cookie', cookie).send(body);

  test('empty body -> 400 with a field list', async () => {
    const res = await post({});
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    const paths = res.body.error.details.map((d) => d.path);
    for (const p of ['company', 'role', 'outcome', 'rounds']) assert.ok(paths.includes(p), p);
  });
  test('server-controlled fields are rejected, not ignored', async () => {
    for (const extra of [{ author: ID }, { status: 'removed' }, { helpfulCount: 100 }, { companySlug: 'x' }]) {
      const res = await post({ ...validPost(), ...extra });
      assert.equal(res.status, 400, JSON.stringify(extra));
    }
  });
  test('a nested error names its location', async () => {
    const body = validPost();
    body.rounds[0].type = 'bogus';
    const res = await post(body);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.details[0].path, 'rounds.0.type');
  });
  test('NoSQL operators in the body are neutralised and rejected', async () => {
    const res = await post({ ...validPost(), company: { $gt: '' }, outcome: { $ne: 'x' } });
    assert.equal(res.status, 400);
  });
  test('error responses contain no stack trace', async () => {
    const res = await post({});
    assert.equal(JSON.stringify(res.body).includes('node_modules'), false);
    assert.equal(res.body.error.stack, undefined);
  });
});

describe('ids and queries are checked before the database', () => {
  const authed = (method, path) => request(app)[method](path).set(H).set('Cookie', cookie);

  test('malformed ids -> 404 on GET, PATCH and DELETE', async () => {
    for (const id of ['not-an-id', '123', 'aaaaaaaaaaaa', `${ID}0`, '%24ne']) {
      for (const method of ['get', 'patch', 'delete']) {
        const res = await authed(method, `/api/posts/${id}`).send(method === 'patch' ? { role: 'SDE' } : undefined);
        assert.equal(res.status, 404, `${method} ${id}`);
        assert.equal(res.body.error.code, 'NOT_FOUND');
      }
    }
  });
  test('PATCH with an empty body, unknown fields or bad rounds -> 400', async () => {
    assert.equal((await authed('patch', `/api/posts/${ID}`).send({})).status, 400);
    assert.equal((await authed('patch', `/api/posts/${ID}`).send({ author: ID })).status, 400);
    assert.equal((await authed('patch', `/api/posts/${ID}`).send({ rounds: [] })).status, 400);
  });
  test('feed: bad query values -> 400', async () => {
    for (const qs of ['limit=500', 'limit=0', 'page=0', 'page=abc', 'outcome=hired', 'sort=random', 'year=1900', `q=${'x'.repeat(101)}`, 'topic=%3Cb%3E', 'outcome=selected&outcome=rejected']) {
      const res = await authed('get', `/api/posts?${qs}`);
      assert.equal(res.status, 400, qs);
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    }
  });
  test('"mine" validates its query too', async () => {
    assert.equal((await authed('get', '/api/posts/mine?limit=999')).status, 400);
  });
  test('unknown sub-routes -> 404 JSON', async () => {
    const res = await authed('get', `/api/posts/${ID}/nope`);
    assert.equal(res.status, 404);
  });
});
