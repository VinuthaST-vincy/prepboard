import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listRemoved, restoreComment, restorePost } from '../api/admin.js';
import AdminNav from '../components/AdminNav.jsx';
import { Notice } from '../components/form.jsx';
import { useBusy } from '../components/useBusy.js';
import { formatDate } from '../lib/labels.js';

function Row({ item, type, onRestored }) {
  const { busy, error, run } = useBusy();
  const restore = async () => {
    const ok = await run(() => (type === 'posts' ? restorePost(item.id) : restoreComment(item.id)));
    if (ok) onRestored();
  };
  const author = item.author ? `${item.author.name} (${item.author.email})` : 'unknown';
  return (
    <li className="card">
      {type === 'posts' ? (
        <p><strong><Link to={`/posts/${item.id}`}>{item.company} · {item.role}</Link></strong></p>
      ) : (
        <p><strong>Comment</strong> on <Link to={`/posts/${item.postId}`}>this post</Link></p>
      )}
      <p className="prose">{type === 'posts' ? item.summary : item.body}</p>
      <p className="meta">By {author}{item.isAnonymous ? ' (anonymous to readers)' : ''} · removed {item.removedAt ? formatDate(item.removedAt) : ''} by {item.removedByStaff ? 'staff' : 'the writer'}</p>
      {item.canRestore ? (
        <button type="button" className="btn" disabled={busy} onClick={restore}>{busy ? 'Restoring…' : 'Restore'}</button>
      ) : (
        <p className="notice info">The writer deleted this themselves, so it cannot be restored.</p>
      )}
      <Notice kind="error">{error}</Notice>
    </li>
  );
}

export default function AdminRemoved() {
  const [params, setParams] = useSearchParams();
  const type = params.get('type') === 'comments' ? 'comments' : 'posts';
  const page = Number(params.get('page') ?? 1) || 1;
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState('');

  useEffect(() => {
    let ignore = false;
    setState((s) => (s.view === type ? { ...s, status: 'loading' } : { status: 'loading' }));
    listRemoved({ type, page }).then(
      (r) => !ignore && setState({ status: 'ok', ...r, view: type }),
      (e) => !ignore && setState({ status: 'error', message: e.message }),
    );
    return () => {
      ignore = true;
    };
  }, [type, page, attempt]);

  const go = (next) => setParams({ ...(next.type === 'comments' ? { type: 'comments' } : {}), ...(next.page > 1 ? { page: String(next.page) } : {}) });
  const rows = state.view === type ? state.items : undefined; // never draw one kind's rows with the other's layout

  return (
    <main className="page">
      <h1>Moderation</h1>
      <AdminNav />
      <div className="actions" role="group" aria-label="Kind">
        <button type="button" className="btn btn-quiet" aria-pressed={type === 'posts'} onClick={() => go({ type: 'posts' })}>Posts</button>
        <button type="button" className="btn btn-quiet" aria-pressed={type === 'comments'} onClick={() => go({ type: 'comments' })}>Comments</button>
      </div>
      {done && <p className="notice info" role="status">{done}</p>}
      {state.status === 'loading' && !rows && <p className="muted">Loading…</p>}
      {state.status === 'error' && (
        <div className="notice error" role="alert">
          <p>Couldn't load the removed content. {state.message}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {state.status === 'ok' && rows?.length === 0 && <p className="muted">Nothing has been removed.</p>}
      {rows?.length > 0 && (
        <ul className="removed" aria-label="Removed content">
          {rows.map((item) => (
            <Row key={item.id} item={item} type={type} onRestored={() => { setDone(type === 'posts' ? 'Post restored. The writer has been told.' : 'Comment restored.'); setAttempt((n) => n + 1); }} />
          ))}
        </ul>
      )}
      {state.status === 'ok' && (page > 1 || state.hasNext) && (
        <nav className="pager" aria-label="Pages">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => go({ type, page: page - 1 })}>Previous</button>
          <span>Page {page}</span>
          <button type="button" className="btn" disabled={!state.hasNext} onClick={() => go({ type, page: page + 1 })}>Next</button>
        </nav>
      )}
    </main>
  );
}
