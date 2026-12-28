// Auth tests that need NO database: validation, security rules, token/cookie handling,
// middleware, and the route guards that reject a request before any database call.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { default: request } = await import('supertest');
const jwt = (await import('jsonwebtoken')).default;
const { createApp } = await import('../src/app.js');
const { env } = await import('../src/config/env.js');
const { isAllowedEmail } = await import('../src/utils/emailDomain.js');
const { roleForEmail } = await import('../src/utils/roles.js');
const { hashPassword, comparePassword } = await import('../src/utils/password.js');
const { signAccessToken, verifyAccessToken, generateRefreshToken, hashToken } = await import('../src/utils/tokens.js');
const { generateCode, hashCode, codesMatch } = await import('../src/services/otp.service.js');
const { registerSchema, loginSchema, resetPasswordSchema, verifyEmailSchema } = await import(
  '../src/validators/auth.validators.js'
);
const { makeAuthenticate, requireRole } = await import('../src/middleware/authenticate.js');
const { csrfGuard } = await import('../src/middleware/csrfGuard.js');
const { setAuthCookies, clearAuthCookies, ACCESS_COOKIE, REFRESH_COOKIE } = await import('../src/utils/cookies.js');

const H = { 'X-Requested-With': 'prepboard' };
const good = { name: 'Vincy', email: 'vincy@rvce.edu.in', password: 'Passw0rd123' };

describe('college email rule', () => {
  test('accepts the exact domain, any letter case', () => {
    assert.equal(isAllowedEmail('a@rvce.edu.in', 'rvce.edu.in'), true);
    assert.equal(isAllowedEmail('A@RVCE.EDU.IN', 'rvce.edu.in'), true);
  });
  test('rejects other domains and lookalikes', () => {
    for (const e of ['a@gmail.com', 'a@rvce.edu.in.evil.com', 'a@evilrvce.edu.in', 'a@sub.rvce.edu.in', '@rvce.edu.in', 'rvce.edu.in']) {
      assert.equal(isAllowedEmail(e, 'rvce.edu.in'), false, e);
    }
  });
});

describe('registration validation', () => {
  test('normalises email and trims name', () => {
    const r = registerSchema.parse({ ...good, name: '  Vincy  ', email: '  Vincy@RVCE.edu.in ' });
    assert.equal(r.email, 'vincy@rvce.edu.in');
    assert.equal(r.name, 'Vincy');
  });
  test('rejects non-college email with a helpful message', () => {
    const r = registerSchema.safeParse({ ...good, email: 'vincy@gmail.com' });
    assert.equal(r.success, false);
    assert.match(r.error.issues[0].message, /college email/i);
  });
  test('rejects unknown fields (mass-assignment guard)', () => {
    assert.equal(registerSchema.safeParse({ ...good, role: 'admin' }).success, false);
    assert.equal(registerSchema.safeParse({ ...good, isVerified: true }).success, false);
  });
  test('password policy', () => {
    const bad = ['short1', 'allletters', '12345678', 'a1'.repeat(40), 'ü1'.repeat(30)]; // short, no digit, no letter, >64 chars, >72 bytes
    for (const password of bad) assert.equal(registerSchema.safeParse({ ...good, password }).success, false, password);
    assert.equal(registerSchema.safeParse({ ...good, password: 'Passw0rd123' }).success, true);
  });
  test('rejects script-ish names and operator objects', () => {
    assert.equal(registerSchema.safeParse({ ...good, name: '<script>x</script>' }).success, false);
    assert.equal(registerSchema.safeParse({ ...good, email: { $gt: '' } }).success, false);
  });
  test('batch must be a plausible graduation year', () => {
    assert.equal(registerSchema.safeParse({ ...good, batch: 2027 }).success, true);
    assert.equal(registerSchema.safeParse({ ...good, batch: 1999 }).success, false);
  });
});

describe('other schemas', () => {
  test('login accepts any password length >=1 but not operator objects', () => {
    assert.equal(loginSchema.safeParse({ email: 'a@rvce.edu.in', password: 'x' }).success, true);
    assert.equal(loginSchema.safeParse({ email: 'a@rvce.edu.in', password: { $ne: '' } }).success, false);
  });
  test('OTP must be exactly 6 digits', () => {
    for (const code of ['12345', '1234567', 'abcdef', '12 345']) {
      assert.equal(verifyEmailSchema.safeParse({ email: 'a@rvce.edu.in', code }).success, false, code);
    }
    assert.equal(verifyEmailSchema.safeParse({ email: 'a@rvce.edu.in', code: ' 123456 ' }).success, true);
  });
  test('reset requires a policy-compliant new password', () => {
    const base = { email: 'a@rvce.edu.in', code: '123456' };
    assert.equal(resetPasswordSchema.safeParse({ ...base, newPassword: 'weak' }).success, false);
    assert.equal(resetPasswordSchema.safeParse({ ...base, newPassword: 'Str0ngPass99' }).success, true);
  });
});

describe('roles from env lists', () => {
  test('admin and moderator emails are elevated, others stay student', () => {
    assert.equal(roleForEmail('admin@rvce.edu.in'), 'admin');
    assert.equal(roleForEmail('spc@rvce.edu.in'), 'moderator');
    assert.equal(roleForEmail('faculty@rvce.edu.in'), 'moderator');
    assert.equal(roleForEmail('someone@rvce.edu.in'), 'student');
  });
  test('never demotes', () => {
    assert.equal(roleForEmail('someone@rvce.edu.in', 'admin'), 'admin');
    assert.equal(roleForEmail('spc@rvce.edu.in', 'admin'), 'admin');
    assert.equal(roleForEmail('admin@rvce.edu.in', 'moderator'), 'admin');
  });
});

describe('passwords', () => {
  test('hash verifies and never equals the plain text', async () => {
    const hash = await hashPassword('Passw0rd123');
    assert.notEqual(hash, 'Passw0rd123');
    assert.equal(await comparePassword('Passw0rd123', hash), true);
    assert.equal(await comparePassword('Passw0rd124', hash), false);
  });
});

describe('OTP primitives', () => {
  test('codes are 6 digits and keep leading zeros', () => {
    for (let i = 0; i < 200; i++) assert.match(generateCode(), /^\d{6}$/);
  });
  test('hash is bound to email, purpose and code', () => {
    const h = hashCode('a@rvce.edu.in', 'verify_email', '123456');
    assert.equal(codesMatch(h, hashCode('a@rvce.edu.in', 'verify_email', '123456')), true);
    assert.equal(codesMatch(h, hashCode('a@rvce.edu.in', 'verify_email', '123457')), false);
    assert.equal(codesMatch(h, hashCode('b@rvce.edu.in', 'verify_email', '123456')), false);
    assert.equal(codesMatch(h, hashCode('a@rvce.edu.in', 'reset_password', '123456')), false);
  });
});

describe('tokens', () => {
  const user = { id: '665f1c2e8f1b2a0012345678' };
  test('round trip', () => {
    assert.equal(verifyAccessToken(signAccessToken(user)).sub, user.id);
  });
  test('rejects tampered, wrong-secret, expired and alg=none tokens', () => {
    const good = signAccessToken(user);
    const tampered = good.slice(0, -2) + (good.endsWith('aa') ? 'bb' : 'aa');
    assert.throws(() => verifyAccessToken(tampered));
    const wrongSecret = jwt.sign({ sub: user.id }, 'x'.repeat(40), { algorithm: 'HS256', issuer: 'prepboard', audience: 'prepboard-web' });
    assert.throws(() => verifyAccessToken(wrongSecret));
    const expired = jwt.sign({ sub: user.id }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: -10, issuer: 'prepboard', audience: 'prepboard-web' });
    assert.throws(() => verifyAccessToken(expired));
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: user.id, iss: 'prepboard', aud: 'prepboard-web' })).toString('base64url')}.`;
    assert.throws(() => verifyAccessToken(none));
    const wrongAudience = jwt.sign({ sub: user.id }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', issuer: 'prepboard', audience: 'other' });
    assert.throws(() => verifyAccessToken(wrongAudience));
  });
  test('refresh tokens are long, unique and hashed deterministically', () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    assert.notEqual(a, b);
    assert.ok(a.length >= 60);
    assert.equal(hashToken(a), hashToken(a));
    assert.match(hashToken(a), /^[0-9a-f]{64}$/);
    assert.notEqual(hashToken(a), a);
  });
});

describe('cookies', () => {
  const fakeRes = () => {
    const calls = [];
    return { calls, cookie: (n, v, o) => calls.push({ n, v, o }), clearCookie: (n, o) => calls.push({ n, o, cleared: true }) };
  };
  test('both auth cookies are httpOnly with the right paths', () => {
    const res = fakeRes();
    setAuthCookies(res, { accessToken: 'A', refreshToken: 'R' });
    const access = res.calls.find((c) => c.n === ACCESS_COOKIE);
    const refresh = res.calls.find((c) => c.n === REFRESH_COOKIE);
    assert.equal(access.o.httpOnly, true);
    assert.equal(refresh.o.httpOnly, true);
    assert.equal(access.o.path, '/');
    assert.equal(refresh.o.path, '/api/auth');
    assert.equal(access.o.maxAge, env.ACCESS_TOKEN_TTL_MIN * 60_000);
  });
  test('clearing uses the same paths', () => {
    const res = fakeRes();
    clearAuthCookies(res);
    assert.deepEqual(res.calls.map((c) => [c.n, c.o.path]), [[ACCESS_COOKIE, '/'], [REFRESH_COOKIE, '/api/auth']]);
  });
});

describe('middleware (stubbed user lookup)', () => {
  const run = (mw, req) => new Promise((resolve) => mw(req, {}, (err) => resolve(err)));
  const verifiedUser = { id: 'u1', isVerified: true, role: 'student' };

  test('authenticate: no cookie -> 401', async () => {
    const err = await run(makeAuthenticate({ findUserById: async () => verifiedUser }), { cookies: {} });
    assert.equal(err.statusCode, 401);
  });
  test('authenticate: garbage token -> 401', async () => {
    const err = await run(makeAuthenticate({ findUserById: async () => verifiedUser }), { cookies: { [ACCESS_COOKIE]: 'nope' } });
    assert.equal(err.statusCode, 401);
  });
  test('authenticate: valid token, user exists -> attaches req.user', async () => {
    const req = { cookies: { [ACCESS_COOKIE]: signAccessToken({ id: 'u1' }) } };
    const err = await run(makeAuthenticate({ findUserById: async (id) => (id === 'u1' ? verifiedUser : null) }), req);
    assert.equal(err, undefined);
    assert.equal(req.user, verifiedUser);
  });
  test('authenticate: valid token but user deleted or unverified -> 401', async () => {
    const cookies = { [ACCESS_COOKIE]: signAccessToken({ id: 'u1' }) };
    assert.equal((await run(makeAuthenticate({ findUserById: async () => null }), { cookies })).statusCode, 401);
    assert.equal((await run(makeAuthenticate({ findUserById: async () => ({ isVerified: false }) }), { cookies })).statusCode, 401);
  });
  test('requireRole', async () => {
    const mod = requireRole('moderator', 'admin');
    assert.equal(await run(mod, { user: { role: 'moderator' } }), undefined);
    assert.equal(await run(mod, { user: { role: 'admin' } }), undefined);
    assert.equal((await run(mod, { user: { role: 'student' } })).statusCode, 403);
    assert.equal((await run(mod, {})).statusCode, 403);
  });
  test('csrfGuard', async () => {
    const mk = (method, header) => ({ method, get: () => header });
    assert.equal(await run(csrfGuard, mk('GET')), undefined);
    assert.equal(await run(csrfGuard, mk('POST', 'prepboard')), undefined);
    assert.equal((await run(csrfGuard, mk('POST'))).statusCode, 403);
    assert.equal((await run(csrfGuard, mk('DELETE', 'other'))).code, 'CSRF_BLOCKED');
  });
});

describe('HTTP guards that reject before touching the database', () => {
  let app;
  before(() => {
    app = createApp();
  });

  test('POST without the CSRF header -> 403', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'a@rvce.edu.in', password: 'x' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'CSRF_BLOCKED');
  });
  test('register with a non-college email -> 400 with details, nothing else happens', async () => {
    const res = await request(app).post('/api/auth/register').set(H).send({ ...good, email: 'vincy@gmail.com' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.equal(res.body.error.details[0].path, 'email');
  });
  test('register with weak password or extra fields -> 400', async () => {
    assert.equal((await request(app).post('/api/auth/register').set(H).send({ ...good, password: 'weak' })).status, 400);
    assert.equal((await request(app).post('/api/auth/register').set(H).send({ ...good, role: 'admin' })).status, 400);
  });
  test('NoSQL operator in login body -> 400, never reaches a query', async () => {
    const res = await request(app).post('/api/auth/login').set(H).send({ email: { $gt: '' }, password: { $gt: '' } });
    assert.equal(res.status, 400);
  });
  test('verify with a malformed code -> 400', async () => {
    const res = await request(app).post('/api/auth/verify-email').set(H).send({ email: 'a@rvce.edu.in', code: 'abc' });
    assert.equal(res.status, 400);
  });
  test('GET /me without or with a bad cookie -> 401', async () => {
    assert.equal((await request(app).get('/api/auth/me')).status, 401);
    const bad = await request(app).get('/api/auth/me').set('Cookie', `${ACCESS_COOKIE}=garbage`);
    assert.equal(bad.status, 401);
  });
  test('logout-all without a session -> 401', async () => {
    assert.equal((await request(app).post('/api/auth/logout-all').set(H)).status, 401);
  });
  test('refresh with no cookie -> 401 and cookies are cleared', async () => {
    const res = await request(app).post('/api/auth/refresh').set(H);
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'SESSION_EXPIRED');
    const cleared = (res.headers['set-cookie'] ?? []).join(';');
    assert.match(cleared, /pb_refresh=;/);
  });
  test('logout with no cookie -> 204', async () => {
    assert.equal((await request(app).post('/api/auth/logout').set(H)).status, 204);
  });
  test('CORS preflight for the custom header works from the frontend origin only', async () => {
    const ok = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-requested-with');
    assert.equal(ok.headers['access-control-allow-origin'], 'http://localhost:5173');
    assert.match(ok.headers['access-control-allow-headers'], /x-requested-with/i);
    const bad = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    assert.notEqual(bad.headers['access-control-allow-origin'], 'https://evil.example');
  });
});
