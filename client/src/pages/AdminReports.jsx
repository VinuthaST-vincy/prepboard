import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listReports, resolveReport } from '../api/admin.js';
import AdminNav from '../components/AdminNav.jsx';
import { Notice, TextArea } from '../components/form.jsx';
import { REPORT_REASONS } from '../components/ReportForm.jsx';
import { useBusy } from '../components/useBusy.js';
import { formatDate } from '../lib/labels.js';

const reasonLabel = (r) => REPORT_REASONS.find(([k]) => k === r)?.[1] ?? r;
const RESOLUTION = { removed: 'Content removed', already_removed: 'Content was already removed', dismissed: 'Dismissed' };
const who = (p) => (p ? `${p.name} (${p.email})` : 'unknown');

function Target({ report }) {
  const t = report.target;
  if (!t) return <p className="muted">The content no longer exists.</p>;
  return t.type === 'post' ? (
    <div>
      <p><strong>Post:</strong> <Link to={`/posts/${t.id}`}>{t.company} · {t.role}</Link> {t.status === 'removed' && <span className="badge">removed</span>}</p>
      <p className="prose">{t.summary}</p>
      <p className="meta">Written by {who(t.author)}{t.isAnonymous ? ' (posted anonymously, readers cannot see this)' : ''}</p>
    </div>
  ) : (
    <div>
      <p><strong>Comment</strong> on <Link to={`/posts/${t.postId}`}>this post</Link> {t.status === 'removed' && <span className="badge">removed</span>}</p>
      <p className="prose">{t.body}</p>
      <p className="meta">Written by {who(t.author)}{t.isAnonymous ? ' (posted anonymously, readers cannot see this)' : ''}</p>
    </div>
  );
}

function ReportCard({ report, onDone }) {
  const [mode, setMode] = useState(null); // 'remove' | 'dismiss'
  const [note, setNote] = useState('');
  const { busy, error, run } = useBusy();
  const open = report.status === 'open';

  const decide = async (action) => {
    let result;
    const ok = await run(async () => {
      result = await resolveReport(report.id, { action, ...(note.trim() ? { note: note.trim() } : {}) });
    });
    if (ok) onDone(result.result);
  };

  return (
    <li className="card report">
      <p className="meta">
        {reasonLabel(report.reason)} · reported by {who(report.reporter)} · {formatDate(report.createdAt)}
        {open && report.openReportsOnTarget > 1 && <strong> · {report.openReportsOnTarget} open reports on this item</strong>}
      </p>
      {report.detail && <p className="prose">“{report.detail}”</p>}
      <Target report={report} />

      {!open && (
        <p className="notice info">
          {RESOLUTION[report.resolution] ?? report.status}{report.resolvedAt ? ` · ${formatDate(report.resolvedAt)}` : ''}{report.note ? ` · Note: ${report.note}` : ''}
        </p>
      )}

      {open && !mode && (
        <div className="comment-actions">
          <button type="button" className="btn btn-danger" onClick={() => setMode('remove')} disabled={!report.target}>Remove content</button>
          <button type="button" className="btn" onClick={() => setMode('dismiss')}>Dismiss report</button>
        </div>
      )}
      {open && mode && (
        <div className="notice error" role="alertdialog" aria-label={mode === 'remove' ? 'Confirm removing this content' : 'Confirm dismissing this report'}>
          <p>{mode === 'remove' ? 'Remove this content? The writer is told, and it can be restored later. Every open report on it is closed.' : 'Dismiss this report? Every open report on this item is closed and nothing is removed.'}</p>
          <TextArea label="Note (optional, kept in the record)" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          <button type="button" className={mode === 'remove' ? 'btn btn-danger' : 'btn'} disabled={busy} onClick={() => decide(mode)}>
            {busy ? 'Saving…' : mode === 'remove' ? 'Yes, remove it' : 'Yes, dismiss'}
          </button>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setMode(null)}>Cancel</button>
        </div>
      )}
      <Notice kind="error">{error}</Notice>
    </li>
  );
}

export default function AdminReports() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'open';
  const targetType = params.get('targetType') ?? '';
  const page = Number(params.get('page') ?? 1) || 1;
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState('');

  useEffect(() => {
    let ignore = false;
    setState((s) => ({ ...s, status: 'loading' }));
    listReports({ status, targetType, page }).then(
      (r) => !ignore && setState({ status: 'ok', ...r }),
      (e) => !ignore && setState({ status: 'error', message: e.message }),
    );
    return () => {
      ignore = true;
    };
  }, [status, targetType, page, attempt]);

  const apply = (next) => {
    const merged = { status, targetType, ...next };
    const out = {};
    if (merged.status && merged.status !== 'open') out.status = merged.status;
    if (merged.targetType) out.targetType = merged.targetType;
    if (merged.page && Number(merged.page) > 1) out.page = String(merged.page);
    setParams(out);
  };

  return (
    <main className="page">
      <h1>Moderation</h1>
      <AdminNav />
      <div className="filters">
        <label htmlFor="rep-status">Show</label>
        <select id="rep-status" value={status} onChange={(e) => apply({ status: e.target.value, page: 1 })}>
          <option value="open">Open reports</option>
          <option value="resolved">Resolved</option>
          <option value="dismissed">Dismissed</option>
        </select>
        <label htmlFor="rep-type">About</label>
        <select id="rep-type" value={targetType} onChange={(e) => apply({ targetType: e.target.value, page: 1 })}>
          <option value="">Posts and comments</option>
          <option value="post">Posts</option>
          <option value="comment">Comments</option>
        </select>
      </div>
      {done && <p className="notice info" role="status">{done}</p>}

      {state.status === 'loading' && !state.items && <p className="muted">Loading…</p>}
      {state.status === 'error' && (
        <div className="notice error" role="alert">
          <p>Couldn't load the reports. {state.message}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {state.status === 'ok' && state.items.length === 0 && <p className="muted">{status === 'open' ? 'Nothing is waiting. The queue is clear.' : 'Nothing here.'}</p>}
      {state.items?.length > 0 && (
        <ul className="reports" aria-label="Reports">
          {state.items.map((r) => (
            <ReportCard
              key={r.id}
              report={r}
              onDone={(res) => {
                setDone(`${RESOLUTION[res.resolution] ?? 'Done'}. ${res.resolvedReports} ${res.resolvedReports === 1 ? 'report' : 'reports'} closed.`);
                setAttempt((n) => n + 1);
              }}
            />
          ))}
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
