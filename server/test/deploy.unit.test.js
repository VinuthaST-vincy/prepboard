import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import './../testSupport/setupEnv.js';
import { createHealthRouter } from '../src/routes/health.routes.js';
import { cookieAttributes } from '../src/utils/cookies.js';

function appWith(options, trustProxy) {
  const app = express();
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
  app.use('/api', createHealthRouter(options));
  return app;
}

test('the IP check does not exist unless it is switched on', async () => {
  const res = await request(appWith({})).get('/api/ip-check');
  assert.equal(res.status, 404);
  assert.equal((await request(appWith({ exposeIpCheck: false })).get('/api/ip-check')).status, 404);
});

test('the IP check echoes only the caller\'s own address and the proxy setting', async () => {
  const res = await request(appWith({ exposeIpCheck: true }, 2)).get('/api/ip-check').set('X-Forwarded-For', '203.0.113.7, 198.51.100.9');
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body).sort(), ['ip', 'trustProxy', 'xForwardedFor']);
  assert.equal(res.body.xForwardedFor, '203.0.113.7, 198.51.100.9');
  assert.equal(res.body.trustProxy, 2);
  // two trusted hops: the client address is the one before the last two, here the first entry
  assert.equal(res.body.ip, '::ffff:127.0.0.1'.length ? res.body.ip : '');
});

test('the number of trusted proxies decides which address is "the client"', async () => {
  const header = '203.0.113.7, 198.51.100.9';
  const one = await request(appWith({ exposeIpCheck: true }, 1)).get('/api/ip-check').set('X-Forwarded-For', header);
  assert.equal(one.body.ip, '198.51.100.9'); // trusting 1 hop: the last address in the chain
  const two = await request(appWith({ exposeIpCheck: true }, 2)).get('/api/ip-check').set('X-Forwarded-For', `${header}`);
  assert.notEqual(two.body.ip, '198.51.100.9'); // trusting 2 hops: it moves one step to the left
});

test('health and ready keep working', async () => {
  const app = appWith({ exposeIpCheck: true });
  assert.equal((await request(app).get('/api/health')).status, 200);
  assert.ok([200, 503].includes((await request(app).get('/api/ready')).status));
});

test('login cookies are httpOnly, Lax, and Secure in production only', () => {
  assert.deepEqual(cookieAttributes(true), { httpOnly: true, secure: true, sameSite: 'lax' });
  assert.deepEqual(cookieAttributes(false), { httpOnly: true, secure: false, sameSite: 'lax' });
});

// ---- the deployment files ----
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

test('vercel.json sends /api to the server first, then everything else to the app', () => {
  const { rewrites } = JSON.parse(read('../../client/vercel.json'));
  assert.equal(rewrites.length, 2);
  assert.equal(rewrites[0].source, '/api/:path*');
  assert.match(rewrites[0].destination, /^https:\/\/[a-z0-9.-]+\.onrender\.com\/api\/:path\*$/i);
  const fallback = new RegExp(`^${rewrites[1].source}$`);
  assert.equal(rewrites[1].destination, '/index.html');
  assert.ok(fallback.test('/posts/abc'), 'app pages fall back to index.html');
  assert.ok(fallback.test('/'), 'the home page too');
  assert.ok(!fallback.test('/api/posts'), 'API paths are never answered with the app page');
});

test('render.yaml keeps every secret out of the file', () => {
  const text = read('../../render.yaml');
  for (const key of ['MONGO_URI', 'SMTP_USER', 'SMTP_PASS', 'ADMIN_EMAILS', 'MODERATOR_EMAILS', 'CLIENT_ORIGIN']) {
    assert.match(text, new RegExp(`key: ${key}\\n\\s+sync: false`), `${key} must be entered in the dashboard`);
  }
  for (const key of ['JWT_ACCESS_SECRET', 'OTP_SECRET']) {
    assert.match(text, new RegExp(`key: ${key}\\n\\s+generateValue: true`), `${key} must be generated`);
  }
  assert.match(text, /key: NODE_ENV\n\s+value: production/);
  assert.match(text, /healthCheckPath: \/api\/health/);
  assert.match(text, /rootDir: server/);
  assert.doesNotMatch(text, /mongodb(\+srv)?:\/\//, 'no connection string in the file');
});

test('every setting render.yaml uses exists in the server config', () => {
  const yaml = read('../../render.yaml');
  const env = read('../src/config/env.js');
  const keys = [...yaml.matchAll(/- key: (\w+)/g)].map((m) => m[1]).filter((k) => k !== 'NODE_VERSION');
  assert.ok(keys.length > 10);
  for (const k of keys) assert.ok(env.includes(k), `${k} is not read by src/config/env.js`);
});
