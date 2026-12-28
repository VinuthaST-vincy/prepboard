import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import * as authApi from '../api/auth.js';
import { AuthCard } from '../components/Layout.jsx';
import { Field, Notice, useSubmit, emailLooksValid } from '../components/form.jsx';

// Only ever follow an in-app path (guards against ?from=//evil.example style redirects).
export const safePath = (p) => (typeof p === 'string' && /^\/(?!\/)/.test(p) ? p : '/');

export default function Login() {
  const { login, expired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [local, setLocal] = useState({});

  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    const problems = {};
    if (!emailLooksValid(email)) problems.email = 'Enter a valid email address';
    if (!password) problems.password = 'Enter your password';
    setLocal(problems);
    if (Object.keys(problems).length) return;

    try {
      await login(email.trim(), password);
    } catch (err) {
      if (err?.code === 'EMAIL_NOT_VERIFIED') {
        // The account exists but was never verified: send a fresh code and continue there.
        authApi.resendVerification(email.trim()).catch(() => {});
        navigate('/verify', { state: { email: email.trim(), notice: 'Your email is not verified yet. We sent you a new code.' } });
        return;
      }
      throw err;
    }
    navigate(safePath(location.state?.from), { replace: true });
  });

  const errors = { ...fieldErrors, ...local };
  const notice = location.state?.notice ?? (expired ? 'Your session expired. Please log in again.' : '');

  return (
    <AuthCard
      title="Log in"
      footer={<><Link to="/register">Create an account</Link> · <Link to="/forgot-password">Forgot password?</Link></>}
    >
      <Notice kind="info">{notice}</Notice>
      <form onSubmit={run} noValidate>
        <Notice kind="error">{error}</Notice>
        <Field label="College email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'Logging in…' : 'Log in'}</button>
      </form>
    </AuthCard>
  );
}
