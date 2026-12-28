import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import * as authApi from '../api/auth.js';
import { AuthCard } from '../components/Layout.jsx';
import { Field, Notice, useSubmit, emailLooksValid, codeLooksValid, passwordProblem } from '../components/form.jsx';

export default function ResetPassword() {
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: location.state?.email ?? '', code: '', newPassword: '' });
  const [local, setLocal] = useState({});
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    const problems = {};
    if (!emailLooksValid(form.email)) problems.email = 'Enter a valid email address';
    if (!codeLooksValid(form.code)) problems.code = 'Enter the 6-digit code';
    const pw = passwordProblem(form.newPassword);
    if (pw) problems.newPassword = pw;
    setLocal(problems);
    if (Object.keys(problems).length) return;

    await authApi.resetPassword({ email: form.email.trim(), code: form.code.trim(), newPassword: form.newPassword });
    navigate('/login', { replace: true, state: { notice: 'Your password was changed. Log in with the new one.' } });
  });

  const errors = { ...fieldErrors, ...local };

  return (
    <AuthCard title="Choose a new password" footer={<Link to="/login">Back to log in</Link>}>
      <Notice kind="info">{location.state?.notice}</Notice>
      <form onSubmit={run} noValidate>
        <Notice kind="error">{error}</Notice>
        <Field label="College email" type="email" autoComplete="email" value={form.email} onChange={set('email')} error={errors.email} />
        <Field label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.replace(/\D/g, '') }))} error={errors.code} />
        <Field label="New password" type="password" autoComplete="new-password" hint="At least 8 characters, with a letter and a number." value={form.newPassword} onChange={set('newPassword')} error={errors.newPassword} />
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'Saving…' : 'Change password'}</button>
      </form>
    </AuthCard>
  );
}
