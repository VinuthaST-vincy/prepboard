import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import * as authApi from '../api/auth.js';
import { AuthCard } from '../components/Layout.jsx';
import { Field, Notice, useSubmit, emailLooksValid } from '../components/form.jsx';

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [local, setLocal] = useState({});

  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    if (!emailLooksValid(email)) {
      setLocal({ email: 'Enter a valid email address' });
      return;
    }
    setLocal({});
    await authApi.forgotPassword(email.trim());
    // The server answers the same way whether or not the account exists, and so do we.
    navigate('/reset-password', { state: { email: email.trim(), notice: 'If that email has an account, a 6-digit code is on its way.' } });
  });

  return (
    <AuthCard title="Forgot your password?" intro="Enter your college email and we will send a code to reset it." footer={<Link to="/login">Back to log in</Link>}>
      <form onSubmit={run} noValidate>
        <Notice kind="error">{error}</Notice>
        <Field label="College email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={local.email ?? fieldErrors.email} />
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send code'}</button>
      </form>
    </AuthCard>
  );
}
