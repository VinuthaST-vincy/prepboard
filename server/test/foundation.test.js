import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js'; // must stay before any app import: pins the test configuration

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { _clean } = await import('../src/middleware/sanitize.js');

describe('API foundation', () => {
  let app;
  before(() => {
    app = createApp();
  });

  test('GET /api/health returns ok', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
  });

  test('GET /api/ready returns 503 when the database is not connected', async () => {
    const res = await request(app).get('/api/ready');
    assert.equal(res.status, 503);
    assert.equal(res.body.db, 'down');
  });

  test('unknown route returns a JSON 404 in the standard error shape', async () => {
    const res = await request(app).get('/api/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });

  test('security headers are set and x-powered-by is hidden', async () => {
    const res = await request(app).get('/api/health');
    assert.ok(res.headers['x-content-type-options']);
    assert.ok(res.headers['strict-transport-security']);
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  test('CORS allows only the configured origin', async () => {
    const ok = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    assert.equal(ok.headers['access-control-allow-origin'], 'http://localhost:5173');
    assert.equal(ok.headers['access-control-allow-credentials'], 'true');

    const bad = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    assert.notEqual(bad.headers['access-control-allow-origin'], 'https://evil.example');
  });

  test('malformed JSON returns 400 BAD_JSON, not a 500', async () => {
    const res = await request(app).post('/api/health').set('Content-Type', 'application/json').send('{"a":');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'BAD_JSON');
  });

  test('oversized body returns 413', async () => {
    const res = await request(app)
      .post('/api/health')
      .send({ blob: 'x'.repeat(200 * 1024) });
    assert.equal(res.status, 413);
  });
});

describe('NoSQL sanitizer', () => {
  test('removes $-operators and dotted keys, recursively', () => {
    const dirty = { email: { $gt: '' }, nested: { 'a.b': 1, ok: [{ $ne: 1, keep: 'y' }] }, name: 'Vincy' };
    assert.deepEqual(_clean(dirty), { email: {}, nested: { ok: [{ keep: 'y' }] }, name: 'Vincy' });
  });

  test('leaves clean input untouched', () => {
    const clean = { a: 1, b: ['x', { c: true }], d: null };
    assert.deepEqual(_clean(clean), clean);
  });
});
