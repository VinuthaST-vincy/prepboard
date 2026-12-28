import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { changeRole, listUsers, suspendUser, unsuspendUser } from '../api/admin.js';
import AdminNav from '../components/AdminNav.jsx';
import { Notice, TextArea } from '../components/form.jsx';
import { useBusy } from '../components/useBusy.js';
import { formatDate } from '../lib/labels.js';

function Person({ person, onChanged }) {
  const [suspending, setSuspending] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, error, run } = useBusy();
  const isAdmin = person.role === 'admin';
  const act = async (work) => {
    if (await run(work)) {
      setSuspending(false);
      setReason('');
      onChanged();
    }
  };

  return (
    <li className="card person">
      <p>
        <strong>{person.name}</strong> <span className="badge">{person.role}</span>
        {person.isSuspended && <span className="badge badge-warn">suspended</span>}
        {!person.isVerified && <span className="badge">email not verified</span>}
      </p>
      <p className="meta">{person.email}{person.batch ? ` · batch of ${person.batch}` : ''} · joined {formatDate(person.createdAt)}{person.lastLoginAt ? ` · last login ${formatDate(person.lastLoginAt)}` : ''}</p>
      {person.isSuspended && <p className="meta">Suspended {person.suspendedAt ? formatDate(person.suspendedAt) : ''}{person.suspendedReason ? `: ${person.suspendedReason}` : ''}</p>}

      {isAdmin ? (
        <p className="muted">Admin accounts are managed in the server settings.</p>
      ) : (
        <div className="comment-actions">
          {person.role === 'student' ? (
            <button type="button" className="btn" disabled={busy} onClick={() => act(() => changeRole(person.id, 'moderator'))}>Make moderator</button>
          ) : (
            <button type="button" className="btn" disabled={busy} onClick={() => act(() => changeRole(person.id, 'student'))}>Make student</button>
          )}
          {person.isSuspended ? (
            <button type="button" className="btn" disabled={busy} onClick={() => act(() => unsuspendUser(person.id))}>Unsuspend</button>
          ) : (
            !suspending && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setSuspending(true)}>Suspend</button>
          )}
        </div>
      )}
      {suspending && (
        <div className="notice error" role="alertdialog" aria-label={`Confirm suspending ${person.name}`}>
          <p>Suspend {person.name}? They are logged out and cannot sign in until you unsuspend them.</p>
          <TextArea label="Reason (optional, kept in the record)" rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => act(() => suspendUser(person.id, reason.trim() ? { reason: reason.trim() } : {}))}>{busy ? 'Saving…' : 'Yes, suspend'}</button>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setSuspending(false)}>Cancel</button>
        </div>
      )}
      <Notice kind="error">{error}</Notice>
    </li>
  );
}

export default function AdminPeople() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const role = params.get('role') ?? '';
  const suspended = params.get('suspended') ?? '';
  const page = Number(params.get('page') ?? 1) || 1;
  const [text, setText] = useState(q);
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => setText(q), [q]);
  useEffect(() => {
    let ignore = false;
    setState((s) => ({ ...s, status: 'loading' }));
    listUsers({ q, role, suspended, page }).then(
      (r) => !ignore && setState({ status: 'ok', ...r }),
      (e) => !ignore && setState({ status: 'error', message: e.message }),
    );
    return () => {
      ignore = true;
    };
  }, [q, role, suspended, page, attempt]);

  const apply = (next) => {
    const merged = { q, role, suspended, ...next };
    const out = {};
    for (const [k, v] of Object.entries(merged)) if (v && String(v).trim() && !(k === 'page' && Number(v) <= 1)) out[k] = String(v).trim();
    setParams(out);
  };

  return (
    <main className="page">
      <h1>Moderation</h1>
      <AdminNav />
      <form className="filters" role="search" onSubmit={(e) => { e.preventDefault(); apply({ q: text, page: '' }); }}>
        <label htmlFor="ppl-q">Search by name or email</label>
        <input id="ppl-q" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn">Search</button>
        <label htmlFor="ppl-role">Role</label>
        <select id="ppl-role" value={role} onChange={(e) => apply({ role: e.target.value, page: '' })}>
          <option value="">Everyone</option>
          <option value="student">Students</option>
          <option value="moderator">Moderators</option>
          <option value="admin">Admins</option>
        </select>
        <label htmlFor="ppl-susp">Status</label>
        <select id="ppl-susp" value={suspended} onChange={(e) => apply({ suspended: e.target.value, page: '' })}>
          <option value="">Any</option>
          <option value="true">Suspended</option>
          <option value="false">Not suspended</option>
        </select>
      </form>

      {state.status === 'loading' && !state.items && <p className="muted">Loading…</p>}
      {state.status === 'error' && (
        <div className="notice error" role="alert">
          <p>Couldn't load the people. {state.message}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {state.status === 'ok' && state.items.length === 0 && <p className="muted">No one matches.</p>}
      {state.items?.length > 0 && (
        <ul className="people" aria-label="People">
          {state.items.map((p) => <Person key={p.id} person={p} onChanged={() => setAttempt((n) => n + 1)} />)}
        </ul>
      )}
      {state.status === 'ok' && (page > 1 || state.hasNext) && (
        <nav className="pager" aria-label="Pages">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => apply({ page: page - 1 })}>Previous</button>
          <span>Page {page}</span>
          <button type="button" className="btn" disabled={!state.hasNext} onClick={() => apply({ page: page + 1 })}>Next</button>
        </nav>
      )}
    </main>
  );
}
