// End-to-end auth flows against a throwaway in-memory MongoDB (never your Atlas database).
// The first run downloads a MongoDB binary (one time, a few hundred MB), so it can take a few minutes.
// Run with:  npm run test:flow
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const mongoose = (await import('mongoose')).default;
const { startTestMongo } = await import('../testSupport/mongo.js');
const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { setTransportForTests } = await import('../src/services/mail.service.js');
const { hashToken } = await import('../src/utils/tokens.js');
const { User } = await import('../src/models/User.js');
const { Otp } = await import('../src/models/Otp.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');
const { AuditLog } = await import('../src/models/AuditLog.js');

const H = { 'X-Requested-With': 'prepboard' };
const PW = 'Passw0rd123';
const PW2 = 'An0therPass77';
const sent = []; // every email the app "sends" lands here

let mongod;
let app;

const post = (agent, path, body, cookie) => {
  const r = agent.post(path).set(H);
  if (cookie) r.set('Cookie', cookie);
  return r.send(body);
};

const lastCode = () => {
  const m = sent.at(-1)?.text.match(/\b(\d{6})\b/);
  assert.ok(m, 'expected an email containing a 6-digit code');
  return m[1];
};

const cookieValue = (res, name) => {
  const raw = (res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${name}=`));
  return raw ? raw.split(';')[0].slice(name.length + 1) : undefined;
};

const backdateOtp = (email, purpose = 'verify_email', ms = 120_000) =>
  Otp.updateOne({ email, purpose }, { $set: { lastSentAt: new Date(Date.now() - ms) } });

async function signup(agent, email, { password = PW, name = 'Test User', batch } = {}) {
  await post(agent, '/api/auth/register', { name, email, password, ...(batch ? { batch } : {}) });
  return post(agent, '/api/auth/verify-email', { email, code: lastCode() });
}

before(async () => {
  mongod = await startTestMongo();
  await mongoose.connect(mongod.getUri(), { dbName: 'prepboard-test' });
  await Promise.all([User.init(), Otp.init(), RefreshToken.init(), AuditLog.init()]);
  setTransportForTests({ sendMail: async (mail) => void sent.push(mail) });
  app = createApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod?.stop();
});

beforeEach(async () => {
  sent.length = 0;
  await Promise.all([User.deleteMany({}), Otp.deleteMany({}), RefreshToken.deleteMany({}), AuditLog.deleteMany({})]);
});

describe('signup and email verification', () => {
  test('register emails a code to the college address and stores an unverified user with a hashed password', async () => {
    const res = await post(request(app), '/api/auth/register', { name: 'Vincy', email: 'vincy@rvce.edu.in', password: PW, batch: 2027 });
    assert.equal(res.status, 202);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'vincy@rvce.edu.in');
    const user = await User.findOne({ email: 'vincy@rvce.edu.in' }).select('+passwordHash');
    assert.equal(user.isVerified, false);
    assert.equal(user.role, 'student');
    assert.equal(user.department, 'MCA');
    assert.equal(user.batch, 2027);
    assert.notEqual(user.passwordHash, PW);
    assert.match(user.passwordHash, /^\$2[aby]\$/);
  });

  test('non-college email is rejected and nothing is created or sent', async () => {
    const res = await post(request(app), '/api/auth/register', { name: 'X Y', email: 'x@gmail.com', password: PW });
    assert.equal(res.status, 400);
    assert.equal(sent.length, 0);
    assert.equal(await User.countDocuments(), 0);
  });

  test('registering an already-verified email looks identical, sends nothing and changes nothing', async () => {
    const agent = request.agent(app);
    await signup(agent, 'a@rvce.edu.in');
    sent.length = 0;
    const first = await post(request(app), '/api/auth/register', { name: 'Other', email: 'fresh@rvce.edu.in', password: PW });
    const dup = await post(request(app), '/api/auth/register', { name: 'Hacker', email: 'a@rvce.edu.in', password: PW2 });
    assert.equal(dup.status, first.status);
    assert.deepEqual(dup.body, first.body);
    assert.equal(sent.filter((m) => m.to === 'a@rvce.edu.in').length, 0);
    assert.equal((await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: PW })).status, 200);
    assert.equal((await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: PW2 })).status, 401);
  });

  test('correct code verifies, logs in with httpOnly cookies, and /me works', async () => {
    const agent = request.agent(app);
    const res = await signup(agent, 'vincy@rvce.edu.in');
    assert.equal(res.status, 200);
    assert.equal(res.body.user.email, 'vincy@rvce.edu.in');
    assert.equal(res.body.user.isVerified, true);
    assert.equal(res.body.user.passwordHash, undefined);
    const cookies = res.headers['set-cookie'];
    assert.equal(cookies.length, 2);
    assert.ok(cookies.every((c) => /HttpOnly/i.test(c)));
    const me = await agent.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'vincy@rvce.edu.in');
    assert.equal(me.body.user.role, 'student');
  });

  test('a code works only once', async () => {
    const agent = request.agent(app);
    await signup(agent, 'a@rvce.edu.in');
    // lastCode() still holds the code that was just consumed
    const again = await post(request(app), '/api/auth/verify-email', { email: 'a@rvce.edu.in', code: lastCode() });
    assert.equal(again.status, 400);
    assert.equal(again.body.error.code, 'INVALID_CODE');
  });

  test('wrong code is rejected, and after 5 wrong tries even the right code is locked out', async () => {
    const email = 'a@rvce.edu.in';
    await post(request(app), '/api/auth/register', { name: 'Test User', email, password: PW });
    const real = lastCode();
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const res = await post(request(app), '/api/auth/verify-email', { email, code: wrong });
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'INVALID_CODE');
    }
    const late = await post(request(app), '/api/auth/verify-email', { email, code: real });
    assert.equal(late.status, 400);
  });

  test('an expired code is rejected', async () => {
    const email = 'a@rvce.edu.in';
    await post(request(app), '/api/auth/register', { name: 'Test User', email, password: PW });
    await Otp.updateOne({ email }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await post(request(app), '/api/auth/verify-email', { email, code: lastCode() });
    assert.equal(res.status, 400);
  });

  test('the code is stored hashed, never in plain text', async () => {
    await post(request(app), '/api/auth/register', { name: 'Test User', email: 'a@rvce.edu.in', password: PW });
    const doc = await Otp.findOne({ email: 'a@rvce.edu.in' }).lean();
    assert.ok(!JSON.stringify(doc).includes(lastCode()));
    assert.match(doc.codeHash, /^[0-9a-f]{64}$/);
  });

  test('email is case-insensitive', async () => {
    await post(request(app), '/api/auth/register', { name: 'Test User', email: 'Mixed.Case@RVCE.edu.in', password: PW });
    const res = await post(request(app), '/api/auth/verify-email', { email: 'mixed.case@rvce.edu.in', code: lastCode() });
    assert.equal(res.status, 200);
    assert.equal(await User.countDocuments(), 1);
  });

  test('retrying signup before verifying keeps the latest password', async () => {
    const email = 'a@rvce.edu.in';
    await post(request(app), '/api/auth/register', { name: 'Test User', email, password: PW });
    const code = lastCode();
    await post(request(app), '/api/auth/register', { name: 'Test User', email, password: PW2 }); // inside cooldown: no new email
    assert.equal(sent.length, 1);
    assert.equal((await post(request(app), '/api/auth/verify-email', { email, code })).status, 200);
    assert.equal((await post(request(app), '/api/auth/login', { email, password: PW2 })).status, 200);
    assert.equal((await post(request(app), '/api/auth/login', { email, password: PW })).status, 401);
  });
});

describe('roles', () => {
  test('students stay students; ADMIN_EMAILS and MODERATOR_EMAILS are elevated on verification', async () => {
    const roleOf = async (email) => (await signup(request.agent(app), email)).body.user.role;
    assert.equal(await roleOf('student@rvce.edu.in'), 'student');
    assert.equal(await roleOf('admin@rvce.edu.in'), 'admin');
    assert.equal(await roleOf('spc@rvce.edu.in'), 'moderator');
    assert.equal(await roleOf('faculty@rvce.edu.in'), 'moderator');
  });
});

describe('resending codes', () => {
  test('resend inside the 60 s cooldown is silently ignored; after it a fresh code replaces the old one', async () => {
    const email = 'a@rvce.edu.in';
    await post(request(app), '/api/auth/register', { name: 'Test User', email, password: PW });
    const oldCode = lastCode();
    const early = await post(request(app), '/api/auth/resend-verification', { email });
    assert.equal(early.status, 202);
    assert.equal(sent.length, 1);

    await backdateOtp(email);
    const later = await post(request(app), '/api/auth/resend-verification', { email });
    assert.equal(later.status, 202);
    assert.equal(sent.length, 2);

    const newCode = lastCode();
    if (newCode !== oldCode) {
      assert.equal((await post(request(app), '/api/auth/verify-email', { email, code: oldCode })).status, 400);
    }
    // note: the failed attempt above counted toward the limit but 1 < 5, so the new code still works
    assert.equal((await post(request(app), '/api/auth/verify-email', { email, code: newCode })).status, 200);
  });

  test('at most 5 codes per hour per email', async () => {
    const email = 'a@rvce.edu.in';
    await post(request(app), '/api/auth/register', { name: 'Test User', email, password: PW });
    for (let i = 0; i < 4; i++) {
      await backdateOtp(email);
      await post(request(app), '/api/auth/resend-verification', { email });
    }
    assert.equal(sent.length, 5);
    await backdateOtp(email);
    const res = await post(request(app), '/api/auth/resend-verification', { email });
    assert.equal(res.status, 202); // same answer, but nothing is sent
    assert.equal(sent.length, 5);
  });

  test('resend for unknown or already-verified emails answers the same and sends nothing', async () => {
    await signup(request.agent(app), 'v@rvce.edu.in');
    sent.length = 0;
    const known = await post(request(app), '/api/auth/resend-verification', { email: 'v@rvce.edu.in' });
    const unknown = await post(request(app), '/api/auth/resend-verification', { email: 'nobody@rvce.edu.in' });
    assert.deepEqual(known.body, unknown.body);
    assert.equal(sent.length, 0);
  });
});

describe('login', () => {
  test('correct password but unverified -> 403; wrong password -> 401; unknown email -> 401 with the same message', async () => {
    await post(request(app), '/api/auth/register', { name: 'Test User', email: 'a@rvce.edu.in', password: PW });
    const unverified = await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: PW });
    assert.equal(unverified.status, 403);
    assert.equal(unverified.body.error.code, 'EMAIL_NOT_VERIFIED');
    const wrong = await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: 'Wr0ngPassword' });
    const unknown = await post(request(app), '/api/auth/login', { email: 'ghost@rvce.edu.in', password: PW });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.body.error.message, unknown.body.error.message);
  });

  test('verified user can log in on a new device and see /me', async () => {
    await signup(request.agent(app), 'a@rvce.edu.in');
    const phone = request.agent(app);
    const res = await post(phone, '/api/auth/login', { email: 'a@rvce.edu.in', password: PW });
    assert.equal(res.status, 200);
    assert.equal((await phone.get('/api/auth/me')).status, 200);
  });

  test('5 wrong passwords lock the account, even for the right password', async () => {
    await signup(request.agent(app), 'a@rvce.edu.in');
    for (let i = 0; i < 5; i++) {
      assert.equal((await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: 'Wr0ngPassword' })).status, 401);
    }
    const locked = await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: PW });
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');
  });

  test('the lock ends on its own', async () => {
    await signup(request.agent(app), 'a@rvce.edu.in');
    for (let i = 0; i < 5; i++) await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: 'Wr0ngPassword' });
    await User.updateOne({ email: 'a@rvce.edu.in' }, { $set: { lockUntil: new Date(Date.now() - 1000) } });
    assert.equal((await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: PW })).status, 200);
  });
});

describe('sessions', () => {
  test('refresh rotates the token; reuse inside the grace window fails safely; reuse later revokes every session', async () => {
    const agent = request.agent(app);
    const first = await signup(agent, 'a@rvce.edu.in');
    const t1 = cookieValue(first, 'pb_refresh');
    assert.ok(t1);

    const rotated = await post(agent, '/api/auth/refresh');
    assert.equal(rotated.status, 200);
    const t2 = cookieValue(rotated, 'pb_refresh');
    assert.ok(t2 && t2 !== t1);

    // Same old token again, immediately: treated as a race between two tabs.
    const race = await post(request(app), '/api/auth/refresh', undefined, `pb_refresh=${t1}`);
    assert.equal(race.status, 401);
    const stillGood = await post(request(app), '/api/auth/refresh', undefined, `pb_refresh=${t2}`);
    assert.equal(stillGood.status, 200);
    const t3 = cookieValue(stillGood, 'pb_refresh');

    // Same old token again, long afterwards: treated as theft.
    await RefreshToken.updateOne({ tokenHash: hashToken(t1) }, { $set: { revokedAt: new Date(Date.now() - 60_000) } });
    const theft = await post(request(app), '/api/auth/refresh', undefined, `pb_refresh=${t1}`);
    assert.equal(theft.status, 401);
    const killed = await post(request(app), '/api/auth/refresh', undefined, `pb_refresh=${t3}`);
    assert.equal(killed.status, 401);
    assert.ok(await AuditLog.findOne({ action: 'refresh_reuse_detected' }));
  });

  test('refresh tokens are stored hashed', async () => {
    const res = await signup(request.agent(app), 'a@rvce.edu.in');
    const token = cookieValue(res, 'pb_refresh');
    assert.equal(await RefreshToken.countDocuments({ tokenHash: token }), 0);
    assert.equal(await RefreshToken.countDocuments({ tokenHash: hashToken(token) }), 1);
  });

  test('logout revokes the refresh token', async () => {
    const agent = request.agent(app);
    const res = await signup(agent, 'a@rvce.edu.in');
    const token = cookieValue(res, 'pb_refresh');
    assert.equal((await post(agent, '/api/auth/logout')).status, 204);
    assert.equal((await post(request(app), '/api/auth/refresh', undefined, `pb_refresh=${token}`)).status, 401);
  });

  test('logout-all ends the other device too', async () => {
    await signup(request.agent(app), 'a@rvce.edu.in');
    const laptop = request.agent(app);
    const phone = request.agent(app);
    await post(laptop, '/api/auth/login', { email: 'a@rvce.edu.in', password: PW });
    const phoneLogin = await post(phone, '/api/auth/login', { email: 'a@rvce.edu.in', password: PW });
    const phoneToken = cookieValue(phoneLogin, 'pb_refresh');
    assert.equal((await post(laptop, '/api/auth/logout-all')).status, 204);
    assert.equal((await post(request(app), '/api/auth/refresh', undefined, `pb_refresh=${phoneToken}`)).status, 401);
  });
});

describe('password reset', () => {
  test('forgot + reset changes the password and signs out existing sessions', async () => {
    const agent = request.agent(app);
    const signed = await signup(agent, 'a@rvce.edu.in');
    const oldRefresh = cookieValue(signed, 'pb_refresh');
    sent.length = 0;

    assert.equal((await post(request(app), '/api/auth/forgot-password', { email: 'a@rvce.edu.in' })).status, 202);
    assert.equal(sent.length, 1);
    const code = lastCode();

    const reset = await post(request(app), '/api/auth/reset-password', { email: 'a@rvce.edu.in', code, newPassword: PW2 });
    assert.equal(reset.status, 200);

    assert.equal((await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: PW })).status, 401);
    assert.equal((await post(request(app), '/api/auth/login', { email: 'a@rvce.edu.in', password: PW2 })).status, 200);
    assert.equal((await post(request(app), '/api/auth/refresh', undefined, `pb_refresh=${oldRefresh}`)).status, 401);
  });

  test('reset needs the right code, and a code works once', async () => {
    await signup(request.agent(app), 'a@rvce.edu.in');
    await post(request(app), '/api/auth/forgot-password', { email: 'a@rvce.edu.in' });
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    assert.equal((await post(request(app), '/api/auth/reset-password', { email: 'a@rvce.edu.in', code: wrong, newPassword: PW2 })).status, 400);
    assert.equal((await post(request(app), '/api/auth/reset-password', { email: 'a@rvce.edu.in', code, newPassword: PW2 })).status, 200);
    assert.equal((await post(request(app), '/api/auth/reset-password', { email: 'a@rvce.edu.in', code, newPassword: 'Third1Password' })).status, 400);
  });

  test('a verification code cannot be used to reset a password', async () => {
    const email = 'a@rvce.edu.in';
    await signup(request.agent(app), email);
    const verifyCode = lastCode();
    const res = await post(request(app), '/api/auth/reset-password', { email, code: verifyCode, newPassword: PW2 });
    assert.equal(res.status, 400);
  });

  test('forgot-password answers the same for unknown, unverified and verified emails; only verified gets mail', async () => {
    await signup(request.agent(app), 'v@rvce.edu.in');
    await post(request(app), '/api/auth/register', { name: 'Test User', email: 'u@rvce.edu.in', password: PW });
    sent.length = 0;
    const a = await post(request(app), '/api/auth/forgot-password', { email: 'nobody@rvce.edu.in' });
    const b = await post(request(app), '/api/auth/forgot-password', { email: 'u@rvce.edu.in' });
    const c = await post(request(app), '/api/auth/forgot-password', { email: 'v@rvce.edu.in' });
    assert.deepEqual([a.status, b.status, c.status], [202, 202, 202]);
    assert.deepEqual(a.body, c.body);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'v@rvce.edu.in');
  });
});

describe('audit trail', () => {
  test('records key events and never stores passwords or codes', async () => {
    const email = 'a@rvce.edu.in';
    const agent = request.agent(app);
    await signup(agent, email);
    const code = lastCode();
    await post(request(app), '/api/auth/login', { email, password: 'Wr0ngPassword' });
    await post(request(app), '/api/auth/login', { email, password: PW });

    const logs = await AuditLog.find().lean();
    const actions = logs.map((l) => l.action);
    for (const expected of ['register', 'verify_email', 'login_failed', 'login']) {
      assert.ok(actions.includes(expected), `missing audit action: ${expected}`);
    }
    const dump = JSON.stringify(logs);
    for (const secret of [PW, 'Wr0ngPassword', code]) assert.ok(!dump.includes(secret), 'audit log leaked a secret');
  });
});
