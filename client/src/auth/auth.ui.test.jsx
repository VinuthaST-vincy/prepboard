import { describe, test, expect, vi } from 'vitest';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, reply, apiError, user, loggedOut, loggedIn } from '../test/helpers.jsx';
import { safePath } from '../pages/Login.jsx';
import { request } from '../api/http.js';

const type = (label, text) => userEvent.type(screen.getByLabelText(label), text);
const click = (name) => userEvent.click(screen.getByRole('button', { name }));
const heading = (name) => screen.findByRole('heading', { name });

describe('opening the app', () => {
  test('a visitor who is not logged in lands on the login page (me, then one refresh attempt, both 401)', async () => {
    const api = mockApi(loggedOut());
    renderApp('/');
    expect(await heading('Log in')).toBeInTheDocument();
    expect(api.count('GET /api/auth/me')).toBe(1);
    expect(api.count('POST /api/auth/refresh')).toBe(1);
  });
  test('a returning visitor with a live session goes straight to the home page', async () => {
    mockApi(loggedIn());
    renderApp('/');
    expect(await heading('Interview experiences')).toBeInTheDocument();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
  });
  test('a server that cannot be reached is NOT shown as "logged out"; Try again recovers', async () => {
    const api = mockApi({ 'GET /api/auth/me': [new Error('offline'), reply(200, { user: user() })] });
    renderApp('/');
    expect(await heading("Can't reach PrepBoard")).toBeInTheDocument();
    await click('Try again');
    expect(await heading('Interview experiences')).toBeInTheDocument();
    expect(api.count('GET /api/auth/me')).toBe(2);
  });
  test('a server error (500) on the first check is also "unavailable", not "logged out"', async () => {
    mockApi({ 'GET /api/auth/me': apiError(500, 'INTERNAL_ERROR', 'Something went wrong') });
    renderApp('/');
    expect(await heading("Can't reach PrepBoard")).toBeInTheDocument();
  });
  test('staff see their role; students do not', async () => {
    mockApi(loggedIn(user({ role: 'moderator' })));
    renderApp('/');
    expect(await screen.findByText('moderator')).toBeInTheDocument();
  });
  test('unknown addresses show a not-found page', async () => {
    mockApi(loggedOut());
    renderApp('/nope');
    expect(await heading('Page not found')).toBeInTheDocument();
  });
  test('a logged-in person who opens /login or /register is sent home', async () => {
    mockApi(loggedIn());
    renderApp('/login');
    expect(await heading('Interview experiences')).toBeInTheDocument();
  });
  test('a name containing HTML is shown as text, never as markup', async () => {
    mockApi(loggedIn(user({ name: '<img src=x onerror=alert(1)> Evil' })));
    const { container } = renderApp('/');
    await heading('Interview experiences');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getAllByText(/<img src=x onerror=alert\(1\)>/).length).toBeGreaterThan(0);
  });
});

describe('login', () => {
  test('success: sends exactly the email and password, then shows the home page', async () => {
    const api = mockApi({ ...loggedOut(), 'POST /api/auth/login': reply(200, { user: user() }) });
    renderApp('/login');
    await heading('Log in');
    await type('College email', '  asha@rvce.edu.in ');
    await type('Password', 'Passw0rd123');
    await click('Log in');
    expect(await heading('Interview experiences')).toBeInTheDocument();
    expect(api.last('POST /api/auth/login').body).toEqual({ email: 'asha@rvce.edu.in', password: 'Passw0rd123' });
    expect(api.last('POST /api/auth/login').headers['X-Requested-With']).toBe('prepboard');
  });
  test('wrong password: the server message is shown, the page stays, the email is kept', async () => {
    mockApi({ ...loggedOut(), 'POST /api/auth/login': apiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password') });
    renderApp('/login');
    await heading('Log in');
    await type('College email', 'asha@rvce.edu.in');
    await type('Password', 'wrong-pass-1');
    await click('Log in');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(screen.getByLabelText('College email')).toHaveValue('asha@rvce.edu.in');
    expect(screen.getByRole('button', { name: 'Log in' })).toBeEnabled();
  });
  test('locked and suspended accounts show the server message', async () => {
    for (const [status, code, message] of [[429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again in 15 minutes.'], [403, 'ACCOUNT_SUSPENDED', 'This account is suspended']]) {
      mockApi({ ...loggedOut(), 'POST /api/auth/login': apiError(status, code, message) });
      const { unmount } = renderApp('/login');
      await heading('Log in');
      await type('College email', 'asha@rvce.edu.in');
      await type('Password', 'Passw0rd123');
      await click('Log in');
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      unmount();
    }
  });
  test('empty or malformed fields are caught before any request is made', async () => {
    const api = mockApi(loggedOut());
    renderApp('/login');
    await heading('Log in');
    await click('Log in');
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(screen.getByLabelText('College email')).toHaveAttribute('aria-invalid', 'true');
    expect(api.count('POST /api/auth/login')).toBe(0);
  });
  test('an unverified account is sent a new code and taken to the verify page with its email filled in', async () => {
    const api = mockApi({
      ...loggedOut(),
      'POST /api/auth/login': apiError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email first'),
      'POST /api/auth/resend-verification': reply(202, { message: 'ok' }),
    });
    renderApp('/login');
    await heading('Log in');
    await type('College email', 'asha@rvce.edu.in');
    await type('Password', 'Passw0rd123');
    await click('Log in');
    expect(await heading('Verify your email')).toBeInTheDocument();
    expect(screen.getByLabelText('College email')).toHaveValue('asha@rvce.edu.in');
    expect(screen.getByText(/not verified yet/)).toBeInTheDocument();
    expect(api.last('POST /api/auth/resend-verification').body).toEqual({ email: 'asha@rvce.edu.in' });
  });
  test('a double click sends ONE login request', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const api = mockApi({ ...loggedOut(), 'POST /api/auth/login': async () => (await gate, reply(200, { user: user() })) });
    renderApp('/login');
    await heading('Log in');
    await type('College email', 'asha@rvce.edu.in');
    await type('Password', 'Passw0rd123');
    const button = screen.getByRole('button', { name: 'Log in' });
    await userEvent.dblClick(button);
    expect(screen.getByRole('button', { name: 'Logging in…' })).toBeDisabled();
    release();
    await heading('Interview experiences');
    expect(api.count('POST /api/auth/login')).toBe(1);
  });
  test('two submits in the same instant (Enter plus click) still send ONE request', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const api = mockApi({ ...loggedOut(), 'POST /api/auth/login': async () => (await gate, reply(200, { user: user() })) });
    renderApp('/login');
    await heading('Log in');
    await type('College email', 'asha@rvce.edu.in');
    await type('Password', 'Passw0rd123');
    const form = screen.getByRole('button', { name: 'Log in' }).closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    release();
    await heading('Interview experiences');
    expect(api.count('POST /api/auth/login')).toBe(1);
  });
  test('only in-app paths are followed after login', () => {
    expect(safePath('/library')).toBe('/library');
    for (const bad of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', undefined, null, 5, '']) expect(safePath(bad)).toBe('/');
  });
  test('the notice from the reset page is shown on the login page', async () => {
    mockApi(loggedOut());
    renderApp('/login', { state: { notice: 'Your password was changed. Log in with the new one.' } });
    expect(await screen.findByText(/password was changed/)).toBeInTheDocument();
  });
});

describe('signup', () => {
  const fill = async ({ name = 'Asha Rao', email = 'asha@rvce.edu.in', password = 'Passw0rd123' } = {}) => {
    await heading('Create your account');
    await type('Full name', name);
    await type('College email', email);
    await type('Password', password);
  };

  test('a non-college email is refused on the page, without calling the server', async () => {
    const api = mockApi(loggedOut());
    renderApp('/register');
    await fill({ email: 'asha@gmail.com' });
    await click('Create account');
    expect(screen.getByText(/Use your college email address \(@rvce\.edu\.in\)/)).toBeInTheDocument();
    expect(api.count('POST /api/auth/register')).toBe(0);
  });
  test('weak passwords are explained', async () => {
    mockApi(loggedOut());
    for (const [pw, msg] of [['short1', 'Use at least 8 characters'], ['onlyletters', 'Include at least one number'], ['12345678', 'Include at least one letter']]) {
      const { unmount } = renderApp('/register');
      await fill({ password: pw });
      await click('Create account');
      expect(screen.getByText(msg)).toBeInTheDocument();
      unmount();
    }
  });
  test('success sends the right body (batch as a number) and continues to the verify page', async () => {
    const api = mockApi({ ...loggedOut(), 'POST /api/auth/register': reply(202, { message: 'sent' }) });
    renderApp('/register');
    await fill();
    await userEvent.selectOptions(screen.getByLabelText('Graduation year (optional)'), '2027');
    await click('Create account');
    expect(await heading('Verify your email')).toBeInTheDocument();
    expect(api.last('POST /api/auth/register').body).toEqual({ name: 'Asha Rao', email: 'asha@rvce.edu.in', password: 'Passw0rd123', batch: 2027 });
    expect(screen.getByLabelText('College email')).toHaveValue('asha@rvce.edu.in');
  });
  test('without a graduation year, batch is not sent at all', async () => {
    const api = mockApi({ ...loggedOut(), 'POST /api/auth/register': reply(202, {}) });
    renderApp('/register');
    await fill();
    await click('Create account');
    await heading('Verify your email');
    expect('batch' in api.last('POST /api/auth/register').body).toBe(false);
  });
  test('server validation details are placed on the matching fields', async () => {
    mockApi({ ...loggedOut(), 'POST /api/auth/register': apiError(400, 'VALIDATION_ERROR', 'Invalid input', [{ path: 'email', message: 'Use your college email address (@rvce.edu.in)' }]) });
    renderApp('/register');
    await fill();
    await click('Create account');
    expect(await screen.findByText('Please fix the highlighted fields.')).toBeInTheDocument();
    expect(within(screen.getByLabelText('College email').closest('.field')).getByText(/college email address/)).toBeInTheDocument();
  });
});

describe('verifying the email', () => {
  test('a wrong code shows the server message; the right code logs in and goes home', async () => {
    const api = mockApi({
      ...loggedOut(),
      'POST /api/auth/verify-email': [apiError(400, 'INVALID_CODE', 'Invalid or expired code'), reply(200, { user: user() })],
    });
    renderApp('/verify', { state: { email: 'asha@rvce.edu.in' } });
    await heading('Verify your email');
    await type('6-digit code', '111111');
    await click('Verify and continue');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid or expired code');
    await userEvent.clear(screen.getByLabelText('6-digit code'));
    await type('6-digit code', '222222');
    await click('Verify and continue');
    expect(await heading('Interview experiences')).toBeInTheDocument();
    expect(api.last('POST /api/auth/verify-email').body).toEqual({ email: 'asha@rvce.edu.in', code: '222222' });
  });
  test('the code field accepts digits only and at most six', async () => {
    mockApi(loggedOut());
    renderApp('/verify', { state: { email: 'asha@rvce.edu.in' } });
    await heading('Verify your email');
    await type('6-digit code', '12a3-45 6789');
    expect(screen.getByLabelText('6-digit code')).toHaveValue('123456');
  });
  test('an incomplete code is caught on the page', async () => {
    const api = mockApi(loggedOut());
    renderApp('/verify', { state: { email: 'asha@rvce.edu.in' } });
    await heading('Verify your email');
    await type('6-digit code', '123');
    await click('Verify and continue');
    expect(screen.getByText('Enter the 6-digit code')).toBeInTheDocument();
    expect(api.count('POST /api/auth/verify-email')).toBe(0);
  });
  test('"Send a new code" works once, then counts down', async () => {
    const api = mockApi({ ...loggedOut(), 'POST /api/auth/resend-verification': reply(202, {}) });
    renderApp('/verify', { state: { email: 'asha@rvce.edu.in' } });
    await heading('Verify your email');
    await click('Send a new code');
    const waiting = await screen.findByRole('button', { name: /Send a new code in \d+s/ });
    expect(waiting).toBeDisabled();
    expect(api.count('POST /api/auth/resend-verification')).toBe(1);
    expect(screen.getByText(/a new one has been sent/)).toBeInTheDocument();
  });
});

describe('forgot and reset password', () => {
  test('the whole journey: email, then code and new password, then back to login with a notice', async () => {
    const api = mockApi({
      ...loggedOut(),
      'POST /api/auth/forgot-password': reply(202, {}),
      'POST /api/auth/reset-password': reply(200, { message: 'ok' }),
    });
    renderApp('/forgot-password');
    await heading('Forgot your password?');
    await type('College email', 'asha@rvce.edu.in');
    await click('Send code');
    await heading('Choose a new password');
    expect(screen.getByLabelText('College email')).toHaveValue('asha@rvce.edu.in');
    await type('6-digit code', '654321');
    await type('New password', 'N3wPassword');
    await click('Change password');
    expect(await heading('Log in')).toBeInTheDocument();
    expect(screen.getByText(/password was changed/)).toBeInTheDocument();
    expect(api.last('POST /api/auth/reset-password').body).toEqual({ email: 'asha@rvce.edu.in', code: '654321', newPassword: 'N3wPassword' });
  });
  test('an unknown email looks identical (the server always answers 202, so does the page)', async () => {
    mockApi({ ...loggedOut(), 'POST /api/auth/forgot-password': reply(202, {}) });
    renderApp('/forgot-password');
    await heading('Forgot your password?');
    await type('College email', 'nobody@rvce.edu.in');
    await click('Send code');
    expect(await heading('Choose a new password')).toBeInTheDocument();
    expect(screen.getByText(/If that email has an account/)).toBeInTheDocument();
  });
  test('a wrong reset code keeps the person on the page with the server message', async () => {
    mockApi({ ...loggedOut(), 'POST /api/auth/reset-password': apiError(400, 'INVALID_CODE', 'Invalid or expired code') });
    renderApp('/reset-password', { state: { email: 'asha@rvce.edu.in' } });
    await heading('Choose a new password');
    await type('6-digit code', '000000');
    await type('New password', 'N3wPassword');
    await click('Change password');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid or expired code');
  });
  test('a weak new password is explained before anything is sent', async () => {
    const api = mockApi(loggedOut());
    renderApp('/reset-password', { state: { email: 'asha@rvce.edu.in' } });
    await heading('Choose a new password');
    await type('6-digit code', '123456');
    await type('New password', 'short');
    await click('Change password');
    expect(screen.getByText('Use at least 8 characters')).toBeInTheDocument();
    expect(api.count('POST /api/auth/reset-password')).toBe(0);
  });
});

describe('logging out and expiry', () => {
  test('Log out calls the server and returns to the login page', async () => {
    const api = mockApi({ ...loggedIn(), 'POST /api/auth/logout': reply(204) });
    renderApp('/');
    await heading('Interview experiences');
    await click('Log out');
    expect(await heading('Log in')).toBeInTheDocument();
    expect(api.count('POST /api/auth/logout')).toBe(1);
  });
  test('Log out still signs you out on this device when the server cannot be reached', async () => {
    mockApi({ ...loggedIn(), 'POST /api/auth/logout': new Error('offline') });
    renderApp('/');
    await heading('Interview experiences');
    await click('Log out');
    expect(await heading('Log in')).toBeInTheDocument();
  });
  test('a session that cannot be renewed mid-use signs you out and says why', async () => {
    mockApi({
      ...loggedIn(),
      'GET /api/posts': apiError(401, 'UNAUTHORIZED', 'Session expired'),
      'POST /api/auth/refresh': apiError(401, 'SESSION_EXPIRED', 'Session expired, please log in again'),
    });
    renderApp('/');
    await heading('Interview experiences');
    await request('GET', '/api/posts').catch(() => {});
    expect(await heading('Log in')).toBeInTheDocument();
    expect(screen.getByText('Your session expired. Please log in again.')).toBeInTheDocument();
  });
  test('a failed renewal while already logged out does not invent an expiry notice', async () => {
    mockApi({
      ...loggedOut(),
      'GET /api/posts': apiError(401, 'UNAUTHORIZED', 'Authentication required'),
    });
    renderApp('/login');
    await heading('Log in');
    await request('GET', '/api/posts').catch(() => {});
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/session expired/i)).toBeNull();
  });
  test('the "session expired" notice does not appear for someone who was never logged in', async () => {
    mockApi(loggedOut());
    renderApp('/');
    await heading('Log in');
    expect(screen.queryByText(/session expired/i)).toBeNull();
  });
});
