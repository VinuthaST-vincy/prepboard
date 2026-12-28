import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { announceChange, listNotifications, markAllRead, markRead, removeNotification } from '../api/notifications.js';
import { Notice } from '../components/form.jsx';
import { formatDate } from '../lib/labels.js';

export default function Notifications() {
  const [params, setParams] = useSearchParams();
  const unreadOnly = params.get('unread') === 'true';
  const page = Number(params.get('page') ?? 1) || 1;
  const [state, setState] = useState({ status: 'loading', items: [] });
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let ignore = false;
    setState((s) => ({ ...s, status: 'loading' }));
    listNotifications({ unread: unreadOnly, page }).then(
      (r) => !ignore && setState({ status: 'ok', items: r.items, hasNext: r.hasNext, unreadCount: r.unreadCount }),
      (e) => !ignore && setState({ status: 'error', items: [], message: e.message }),
    );
    return () => {
      ignore = true;
    };
  }, [unreadOnly, page, attempt]);

  const act = async (work) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
      announceChange();
      setAttempt((n) => n + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const setFilter = (only) => setParams(only ? { unread: 'true' } : {});
  const goTo = (p) => setParams({ ...(unreadOnly ? { unread: 'true' } : {}), ...(p > 1 ? { page: String(p) } : {}) });
  // Opening the post marks the notification read, quietly: a failure must not stop the click.
  const opened = (n) => {
    if (!n.read) markRead(n.id).then(announceChange, () => {});
  };

  return (
    <main className="page">
      <h1>Notifications</h1>
      <div className="actions">
        <button type="button" className="btn btn-quiet" aria-pressed={!unreadOnly} onClick={() => setFilter(false)}>All</button>
        <button type="button" className="btn btn-quiet" aria-pressed={unreadOnly} onClick={() => setFilter(true)}>Unread only</button>
        <button type="button" className="btn" disabled={busy || !state.unreadCount} onClick={() => act(markAllRead)}>Mark all as read</button>
      </div>
      <Notice kind="error">{error}</Notice>

      {state.status === 'loading' && state.items.length === 0 && <p className="muted">Loading…</p>}
      {state.status === 'error' && (
        <div className="notice error" role="alert">
          <p>Couldn't load your notifications. {state.message}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {state.status === 'ok' && state.items.length === 0 && (
        <p className="muted">{unreadOnly ? 'You are all caught up.' : 'Nothing yet. You will see replies to your comments and questions on your posts here.'}</p>
      )}
      {state.items.length > 0 && (
        <ul className="notifications" aria-label="Notifications">
          {state.items.map((n) => (
            <li key={n.id} className={`card notification${n.read ? '' : ' unread'}`}>
              <p>
                {!n.read && <span className="badge">New</span>}{' '}
                {n.postId ? <Link to={`/posts/${n.postId}`} onClick={() => opened(n)}>{n.message}</Link> : n.message}
              </p>
              <p className="meta">{formatDate(n.createdAt)}</p>
              <div className="comment-actions">
                {!n.read && <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => act(() => markRead(n.id))}>Mark as read</button>}
                <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => act(() => removeNotification(n.id))}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {state.status === 'ok' && (page > 1 || state.hasNext) && (
        <nav className="pager" aria-label="Pages">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => goTo(page - 1)}>Previous</button>
          <span>Page {page}</span>
          <button type="button" className="btn" disabled={!state.hasNext} onClick={() => goTo(page + 1)}>Next</button>
        </nav>
      )}
    </main>
  );
}
