import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import * as authApi from '../api/auth.js';
import { AuthCard } from '../components/Layout.jsx';
import { Field, Notice, useSubmit, emailLooksValid, passwordProblem } from '../components/form.jsx';

const DOMAIN = import.meta.env.VITE_ALLOWED_EMAIL_DOMAIN || 'rvce.edu.in';
const thisYear = new Date().getFullYear();
const BATCH_YEARS = Array.from({ length: 6 }, (_, i) => thisYear - 1 + i); // graduation year

export default function Register() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', batch: '', password: '' });
  const [local, setLocal] = useState({});
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    const problems = {};
    if (form.name.trim().length < 2) problems.name = 'Enter your name';
    if (!emailLooksValid(form.email)) problems.email = 'Enter a valid email address';
    else if (!form.email.trim().toLowerCase().endsWith(`@${DOMAIN}`)) problems.email = `Use your college email address (@${DOMAIN})`;
    const pw = passwordProblem(form.password);
    if (pw) problems.password = pw;
    setLocal(problems);
    if (Object.keys(problems).length) return;

    await authApi.register({ name: form.name.trim(), email: form.email.trim(), password: form.password, batch: form.batch ? Number(form.batch) : undefined });
    navigate('/verify', { state: { email: form.email.trim(), notice: 'We sent a 6-digit code to your college email. It expires in a few minutes.' } });
  });

  const errors = { ...fieldErrors, ...local };

  return (
    <AuthCard
      title="Create your account"
      intro="PrepBoard is for students of the college. Use your college email address."
      footer={<>Already have an account? <Link to="/login">Log in</Link></>}
    >
      <form onSubmit={run} noValidate>
        <Notice kind="error">{error}</Notice>
        <Field label="Full name" autoComplete="name" value={form.name} onChange={set('name')} error={errors.name} />
        <Field label="College email" type="email" autoComplete="email" placeholder={`you@${DOMAIN}`} value={form.email} onChange={set('email')} error={errors.email} />
        <div className="field">
          <label htmlFor="batch">Graduation year (optional)</label>
          <select id="batch" value={form.batch} onChange={set('batch')} aria-invalid={errors.batch ? 'true' : undefined}>
            <option value="">Prefer not to say</option>
            {BATCH_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          {errors.batch && <p className="error">{errors.batch}</p>}
        </div>
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 8 characters, with a letter and a number."
          value={form.password}
          onChange={set('password')}
          error={errors.password}
        />
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'Creating account…' : 'Create account'}</button>
      </form>
    </AuthCard>
  );
}
