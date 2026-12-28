// The general rate limiter: counted per logged-in user, per IP when anonymous, with a high IP backstop.
// Uses tiny limits and a mini app (the real limiters are switched off in tests). No database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { default: express } = await import('express');
const { default: cookieParser } = await import('cookie-parser');
const { default: request } = await import('supertest');
const jwt = (await import('jsonwebtoken')).default;
const { createApiLimiters, rateKey } = await import('../src/middleware/rateLimit.js');
const { signAccessToken } = await import('../src/utils/tokens.js');

const cookie = (id) => `pb_access=${signAccessToken({ id })}`;

function build(opts) {
  const { ipBackstop, perUser } = createApiLimiters({ skip: () => false, ...opts });
  const app = express();
  app.set('trust proxy', true); // so tests can pretend to be different IPs via X-Forwarded-For
  app.use(cookieParser());
  app.use(ipBackstop, perUser);
  app.get('/ping', (_req, res) => res.json({ ok: true }));
  return app;
}
const hit = (app, { as, ip = '10.0.0.1', token } = {}) => {
  const r = request(app).get('/ping').set('X-Forwarded-For', ip);
  const c = token ?? (as && cookie(as));
  return c ? r.set('Cookie', c) : r;
};

describe('rateKey', () => {
  const req = (cookies, ip = '1.2.3.4') => ({ cookies, ip });
  test('a valid token counts as that user, whatever the IP', () => {
    const t = signAccessToken({ id: 'u1' });
    assert.equal(rateKey(req({ pb_access: t }, '1.1.1.1')), rateKey(req({ pb_access: t }, '2.2.2.2')));
    assert.match(rateKey(req({ pb_access: t })), /^api-user:u1$/);
  });
  test('no cookie, junk, forged or expired tokens count as the IP', () => {
    const forged = jwt.sign({ sub: 'u1' }, 'not-the-server-secret', { algorithm: 'HS256' });
    const none = jwt.sign({ sub: 'u1' }, '', { algorithm: 'none' });
    for (const cookies of [undefined, {}, { pb_access: 'junk' }, { pb_access: forged }, { pb_access: none }]) {
      assert.match(rateKey(req(cookies)), /^api-ip:/, JSON.stringify(cookies)?.slice(0, 40));
    }
  });
  test('a forged token for another user can not borrow or drain that user\'s bucket', () => {
    const forged = jwt.sign({ sub: 'victim' }, 'not-the-server-secret', { algorithm: 'HS256' });
    assert.notEqual(rateKey(req({ pb_access: forged })), `api-user:victim`);
  });
});

describe('per-user limiting', () => {
  test('two students on the SAME IP have separate budgets', async () => {
    const app = build({ perUser: 2, perIp: 100 });
    assert.equal((await hit(app, { as: 'asha' })).status, 200);
    assert.equal((await hit(app, { as: 'asha' })).status, 200);
    const blocked = await hit(app, { as: 'asha' });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'RATE_LIMITED');
    assert.equal((await hit(app, { as: 'ravi' })).status, 200, 'another student on the same IP is unaffected');
  });
  test('the same student is limited across different IPs (phone then laptop)', async () => {
    const app = build({ perUser: 2, perIp: 100 });
    await hit(app, { as: 'asha', ip: '10.0.0.1' });
    await hit(app, { as: 'asha', ip: '10.0.0.2' });
    assert.equal((await hit(app, { as: 'asha', ip: '10.0.0.3' })).status, 429);
  });
  test('anonymous requests are counted per IP', async () => {
    const app = build({ perUser: 2, perIp: 100 });
    await hit(app, { ip: '10.0.0.5' });
    await hit(app, { ip: '10.0.0.5' });
    assert.equal((await hit(app, { ip: '10.0.0.5' })).status, 429);
    assert.equal((await hit(app, { ip: '10.0.0.6' })).status, 200);
  });
  test('a forged token gains nothing: it is counted by IP like an anonymous request', async () => {
    const app = build({ perUser: 2, perIp: 100 });
    const forged = `pb_access=${jwt.sign({ sub: 'asha' }, 'wrong-secret', { algorithm: 'HS256' })}`;
    await hit(app, { token: forged, ip: '10.0.0.7' });
    await hit(app, { token: forged, ip: '10.0.0.7' });
    assert.equal((await hit(app, { token: forged, ip: '10.0.0.7' })).status, 429);
    assert.equal((await hit(app, { as: 'asha', ip: '10.0.0.8' })).status, 200, 'the real asha is untouched');
  });
});

describe('IP backstop', () => {
  test('one IP cannot dodge the limit by rotating accounts', async () => {
    const app = build({ perUser: 100, perIp: 3 });
    for (const u of ['a', 'b', 'c']) assert.equal((await hit(app, { as: u })).status, 200);
    assert.equal((await hit(app, { as: 'd' })).status, 429);
    assert.equal((await hit(app, { as: 'a', ip: '10.9.9.9' })).status, 200, 'other IPs are fine');
  });
});

describe('production wiring', () => {
  test('the real app is limited per user and has the IP backstop (switched off under test)', async () => {
    const rl = await import('../src/middleware/rateLimit.js');
    assert.equal(typeof rl.apiLimiter, 'function');
    assert.equal(typeof rl.apiIpBackstop, 'function');
    const { readFileSync } = await import('node:fs');
    const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
    assert.match(app, /apiIpBackstop, apiLimiter, csrfGuard/);
  });
});
