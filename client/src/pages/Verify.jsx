import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import * as authApi from '../api/auth.js';
import { AuthCard } from '../components/Layout.jsx';
import { useCooldown } from '../components/useCooldown.js';
import { Field, Notice, useSubmit, emailLooksValid, codeLooksValid } from '../components/form.jsx';

export default function Verify() {
  const { verifyEmail } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email ?? '');
  const [code, setCode] = useState('');
  const [local, setLocal] = useState({});
  const [info, setInfo] = useState(location.state?.notice ?? '');
  const cooldown = useCooldown(60);

  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    const problems = {};
    if (!emailLooksValid(email)) problems.email = 'Enter a valid email address';
    if (!codeLooksValid(code)) problems.code = 'Enter the 6-digit code';
    setLocal(problems);
    if (Object.keys(problems).length) return;
    await verifyEmail(email.trim(), code.trim());
    navigate('/', { replace: true });
  });

  const resend = useSubmit(async () => {
    if (!emailLooksValid(email)) {
      setLocal({ email: 'Enter a valid email address' });
      return;
    }
    await authApi.resendVerification(email.trim());
    setInfo('If that email can receive a code, a new one has been sent.');
    cooldown.start();
  });

  const errors = { ...fieldErrors, ...local };

  return (
    <AuthCard
      title="Verify your email"
      intro="Enter the 6-digit code we emailed you."
      footer={<Link to="/login">Back to log in</Link>}
    >
      <Notice kind="info">{info}</Notice>
      <form onSubmit={run} noValidate>
        <Notice kind="error">{error || resend.error}</Notice>
        <Field label="College email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Field
          label="6-digit code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          error={errors.code}
        />
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'Verifying…' : 'Verify and continue'}</button>
      </form>
      <button type="button" className="btn btn-quiet" onClick={resend.run} disabled={resend.pending || cooldown.left > 0}>
        {cooldown.left > 0 ? `Send a new code in ${cooldown.left}s` : 'Send a new code'}
      </button>
    </AuthCard>
  );
}
