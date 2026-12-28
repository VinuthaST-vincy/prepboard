import { useEffect, useState } from 'react';
import { createComment, deleteComment, listComments, reportComment, updateComment } from '../api/comments.js';
import { formatDate, roundTypeLabel } from '../lib/labels.js';
import { Checkbox, Notice, Select, TextArea, useSubmit } from './form.jsx';
import ReportForm from './ReportForm.jsx';

const MIN = 2;
const MAX = 2000;

const writer = (c) => (c.author ? `${c.author.name}${c.author.batch ? ` · batch of ${c.author.batch}` : ''}` : 'Anonymous');

/** Writing box used for asking, replying and editing. `onSend(text)` throws on failure. */
function Composer({ label, initial = '', submitLabel, onSend, onCancel, extra }) {
  const [body, setBody] = useState(initial);
  const [local, setLocal] = useState('');
  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    const text = body.trim();
    if (text.length < MIN) return setLocal(`Write at least ${MIN} characters`);
    if (text.length > MAX) return setLocal(`Keep it under ${MAX} characters`);
    setLocal('');
    await onSend(text);
    setBody('');
  });
  return (
    <form onSubmit={run} className="composer" noValidate>
      <TextArea label={label} rows={3} value={body} onChange={(e) => setBody(e.target.value)} error={local || fieldErrors.body} />
      {extra}
      <Notice kind="error">{error}</Notice>
      <button type="submit" className="btn" disabled={pending}>{pending ? 'Sending…' : submitLabel}</button>
      {onCancel && <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={pending}>Cancel</button>}
    </form>
  );
}

function Comment({ comment, postId, staff, onChanged, canReply }) {
  const [mode, setMode] = useState(null); // 'reply' | 'edit' | 'delete' | 'report'
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);

  const done = async () => {
    setMode(null);
    await onChanged();
  };
  const remove = async () => {
    setRemoving(true);
    setError('');
    try {
      await deleteComment(comment.id);
      await done();
    } catch (e) {
      setError(e.message);
      setRemoving(false);
    }
  };

  return (
    <li className="comment" id={`comment-${comment.id}`}>
      <p className="meta">
        <strong>{writer(comment)}</strong>
        {comment.isPostAuthor && <span className="badge badge-verified" title="Written by the person who wrote this post">Verified author reply</span>}
        {' · '}{formatDate(comment.createdAt)}{comment.editedAt ? ' · edited' : ''}
      </p>
      {staff && comment.authorForModeration && (
        <p className="notice info">Moderator view: {comment.authorForModeration.name} ({comment.authorForModeration.email}).</p>
      )}
      {mode === 'edit' ? (
        <Composer label="Edit your comment" initial={comment.body} submitLabel="Save changes" onSend={async (text) => { await updateComment(comment.id, { body: text }); await done(); }} onCancel={() => setMode(null)} />
      ) : (
        <p className="prose">{comment.body}</p>
      )}

      {mode !== 'edit' && (
        <div className="comment-actions">
          {canReply && <button type="button" className="btn btn-quiet" onClick={() => setMode(mode === 'reply' ? null : 'reply')}>Reply</button>}
          {comment.isMine && <button type="button" className="btn btn-quiet" onClick={() => setMode('edit')}>Edit</button>}
          {(comment.isMine || staff) && mode !== 'delete' && <button type="button" className="btn btn-quiet" onClick={() => setMode('delete')}>Delete</button>}
          {!comment.isMine && mode !== 'report' && <button type="button" className="btn btn-quiet" onClick={() => setMode('report')}>Report</button>}
        </div>
      )}

      {mode === 'delete' && (
        <div className="notice error" role="alertdialog" aria-label="Confirm deleting this comment">
          <p>Delete this comment?{comment.isMine ? '' : ' The writer will be notified.'}</p>
          <button type="button" className="btn btn-danger" onClick={remove} disabled={removing}>{removing ? 'Deleting…' : 'Yes, delete it'}</button>
          <button type="button" className="btn btn-quiet" onClick={() => setMode(null)} disabled={removing}>Cancel</button>
        </div>
      )}
      {mode === 'report' && <ReportForm label="this comment" send={(body) => reportComment(comment.id, body)} onClose={() => setMode(null)} />}
      {mode === 'reply' && (
        <Composer label="Your reply" submitLabel="Post reply" onSend={async (text) => { await createComment(postId, { body: text, parentId: comment.id }); await done(); }} onCancel={() => setMode(null)} />
      )}
      <Notice kind="error">{error}</Notice>

      {comment.replies?.length > 0 && (
        <ul className="replies" aria-label="Replies">
          {comment.replies.map((r) => <Comment key={r.id} comment={r} postId={postId} staff={staff} onChanged={onChanged} canReply={false} />)}
        </ul>
      )}
    </li>
  );
}

/** Questions and answers under a post, optionally about one round. */
export default function Discussion({ post, staff = false }) {
  const [roundId, setRoundId] = useState('');
  const [state, setState] = useState({ status: 'loading', items: [], page: 1, hasNext: false });
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState({ busy: false, error: '' });
  const [askRound, setAskRound] = useState('');
  const [askAnon, setAskAnon] = useState(false);
  const removed = post.status === 'removed';

  useEffect(() => {
    let ignore = false;
    setState((s) => ({ ...s, status: 'loading' }));
    listComments(post.id, { roundId }).then(
      (r) => !ignore && setState({ status: 'ok', items: r.items, page: r.page, hasNext: r.hasNext, total: r.total }),
      (e) => !ignore && setState({ status: 'error', items: [], page: 1, hasNext: false, message: e.message }),
    );
    return () => {
      ignore = true;
    };
  }, [post.id, roundId, attempt]);

  const reload = async () => setAttempt((n) => n + 1);

  const loadMore = async () => {
    if (more.busy) return;
    setMore({ busy: true, error: '' });
    try {
      const r = await listComments(post.id, { roundId, page: state.page + 1 });
      setState((s) => ({ ...s, items: [...s.items, ...r.items.filter((x) => !s.items.some((y) => y.id === x.id))], page: r.page, hasNext: r.hasNext }));
      setMore({ busy: false, error: '' });
    } catch (e) {
      setMore({ busy: false, error: e.message });
    }
  };

  const ask = async (text) => {
    await createComment(post.id, { body: text, ...(askRound ? { roundId: askRound } : {}), ...(askAnon ? { isAnonymous: true } : {}) });
    setAskAnon(false);
    await reload();
  };

  return (
    <section className="card discussion" aria-labelledby="discussion-title">
      <h2 id="discussion-title">Questions and answers</h2>
      <Select label="Show" value={roundId} onChange={(e) => setRoundId(e.target.value)}>
        <option value="">Everything</option>
        {post.rounds.map((r, i) => <option key={r.id} value={r.id}>Round {i + 1}: {roundTypeLabel(r.type)}</option>)}
      </Select>

      {!removed && (
        <Composer
          label="Ask a question or share an answer"
          submitLabel="Post"
          onSend={ask}
          extra={
            <>
              <Select label="About" value={askRound} onChange={(e) => setAskRound(e.target.value)}>
                <option value="">The whole post</option>
                {post.rounds.map((r, i) => <option key={r.id} value={r.id}>Round {i + 1}: {roundTypeLabel(r.type)}</option>)}
              </Select>
              <Checkbox label="Post this comment anonymously" checked={askAnon} onChange={(e) => setAskAnon(e.target.checked)} />
            </>
          }
        />
      )}

      {state.status === 'loading' && state.items.length === 0 && <p className="muted">Loading…</p>}
      {state.status === 'error' && (
        <div className="notice error" role="alert">
          <p>Couldn't load the discussion. {state.message}</p>
          <button type="button" className="btn" onClick={reload}>Try again</button>
        </div>
      )}
      {state.status === 'ok' && state.items.length === 0 && <p className="muted">No questions yet. Be the first to ask.</p>}
      {state.items.length > 0 && (
        <ul className="comments" aria-label="Comments">
          {state.items.map((c) => <Comment key={c.id} comment={c} postId={post.id} staff={staff} onChanged={reload} canReply={!removed} />)}
        </ul>
      )}
      {state.hasNext && <button type="button" className="btn" onClick={loadMore} disabled={more.busy}>{more.busy ? 'Loading…' : 'Show more'}</button>}
      <Notice kind="error">{more.error}</Notice>
    </section>
  );
}
