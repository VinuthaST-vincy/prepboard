// HTTP guard tests for company hubs and the question bank. No database: the user lookup is stubbed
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

let app;
let cookie;
let role = 'student';

before(() => {
  app = createApp();
  cookie = `pb_access=${signAccessToken({ id: ID })}`;
  mock.method(User, 'findById', async () => ({ id: ID, _id: ID, isVerified: true, role, email: 'a@rvce.edu.in', name: 'A' }));
});
after(() => mock.restoreAll());

const as = (who, method, path) => {
  role = who;
  return request(app)[method](path).set(H).set('Cookie', cookie);
};

const ROUTES = [
  ['get', '/api/companies'],
  ['get', '/api/companies/tcs'],
  ['post', '/api/companies'],
  ['patch', '/api/companies/tcs'],
  ['delete', '/api/companies/tcs'],
  ['get', '/api/questions'],
  ['get', '/api/questions/frequent'],
];

describe('login and CSRF', () => {
  for (const [method, path] of ROUTES) {
    test(`${method.toUpperCase()} ${path} without a session -> 401`, async () => {
      const res = await request(app)[method](path).set(H);
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHORIZED');
    });
  }
  test('staff writes without X-Requested-With -> 403 CSRF_BLOCKED', async () => {
    for (const [method, path] of [['post', '/api/companies'], ['patch', '/api/companies/tcs'], ['delete', '/api/companies/tcs']]) {
      const res = await request(app)[method](path).set('Cookie', cookie).send({ name: 'TCS' });
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.error.code, 'CSRF_BLOCKED');
    }
  });
});

describe('managing hubs is staff only', () => {
  test('a student gets 403 on create, update and delete, even with a perfectly valid body', async () => {
    assert.equal((await as('student', 'post', '/api/companies').send({ name: 'TCS', aliases: ['TCS Digital'] })).status, 403);
    assert.equal((await as('student', 'patch', '/api/companies/tcs').send({ name: 'Tata' })).status, 403);
    assert.equal((await as('student', 'delete', '/api/companies/tcs')).status, 403);
  });
  test('the role check runs BEFORE validation: a student sending garbage learns nothing about the body rules', async () => {
    const res = await as('student', 'post', '/api/companies').send({ garbage: true });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'FORBIDDEN');
    assert.equal(res.body.error.details, undefined);
  });
});

describe('staff input is validated before the database', () => {
  test('create: bad bodies -> 400', async () => {
    for (const bad of [{}, { name: '!!' }, { name: 'x'.repeat(61) }, { name: 'TCS', slug: 'x' }, { name: 'TCS', aliasSlugs: ['x'] }, { name: 'TCS', aliases: 'TCS Digital' }, { name: 'TCS', aliases: Array.from({ length: 11 }, (_, i) => `Alias ${i}`) }, { name: { $gt: '' } }]) {
      const res = await as('moderator', 'post', '/api/companies').send(bad);
      assert.equal(res.status, 400, JSON.stringify(bad).slice(0, 60));
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    }
  });
  test('update: empty or unknown fields -> 400', async () => {
    assert.equal((await as('admin', 'patch', '/api/companies/tcs').send({})).status, 400);
    assert.equal((await as('admin', 'patch', '/api/companies/tcs').send({ slug: 'other' })).status, 400);
  });
});

describe('slugs and queries', () => {
  test('malformed slugs -> 404 "Company not found" on every route that takes one', async () => {
    for (const slug of ['TCS', '-tcs', 'a--b', 'a%20b', 'tcs-']) {
      for (const [method, who] of [['get', 'student'], ['patch', 'moderator'], ['delete', 'moderator']]) {
        const res = await as(who, method, `/api/companies/${slug}`).send({ name: 'Valid' });
        assert.equal(res.status, 404, `${method} ${slug}`);
        assert.equal(res.body.error.message, 'Company not found');
      }
    }
  });
  test('company list: bad queries -> 400', async () => {
    for (const qs of ['sort=random', 'limit=99', 'limit=0', 'page=0', 'q=' + 'x'.repeat(61)]) {
      assert.equal((await as('student', 'get', `/api/companies?${qs}`)).status, 400, qs);
    }
  });
  test('question bank: bad queries -> 400', async () => {
    for (const qs of ['roundType=nope', 'year=1999', 'limit=51', 'page=0', 'topic=!!!', 'q=' + 'x'.repeat(101), 'company=' + 'x'.repeat(61)]) {
      assert.equal((await as('student', 'get', `/api/questions?${qs}`)).status, 400, qs);
    }
    for (const qs of ['minCount=0', 'minCount=51', 'limit=0', 'roundType=nope']) {
      assert.equal((await as('student', 'get', `/api/questions/frequent?${qs}`)).status, 400, qs);
    }
  });
});
