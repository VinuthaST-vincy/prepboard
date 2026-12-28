import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { deletePost, getPost } from '../api/posts.js';
import { difficultyLabel, driveLabel, formatDate, roundTypeLabel } from '../lib/labels.js';
import { Notice } from '../components/form.jsx';
import Discussion from '../components/Discussion.jsx';
import PostActions from '../components/PostActions.jsx';
import { OutcomeBadge, TopicChips, authorLine, packageText } from '../components/PostCard.jsx';

// Text from students is shown as text, with line breaks kept (CSS white-space: pre-wrap), never as HTML.

function Round({ round, number }) {
  return (
    <section className="card round" aria-labelledby={`round-${number}`}>
      <h3 id={`round-${number}`}>
        Round {number}: {roundTypeLabel(round.type)}{round.title ? ` · ${round.title}` : ''}
      </h3>
      <p className="meta">
        {[round.difficulty && `${difficultyLabel(round.difficulty)} difficulty`, round.durationMin && `${round.durationMin} minutes`].filter(Boolean).join(' · ')}
      </p>
      {round.description && <p className="prose">{round.description}</p>}
      {round.questions.length > 0 && (
        <>
          <h4>Questions asked</h4>
          <ol className="questions">
            {round.questions.map((q) => (
              <li key={q.id}>
                <span className="prose">{q.text}</span>
                <TopicChips topics={q.topics} />
              </li>
            ))}
          </ol>
        </>
      )}
      {round.tips && (
        <>
          <h4>Tips for this round</h4>
          <p className="prose">{round.tips}</p>
        </>
      )}
    </section>
  );
}

export default function PostDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    let ignore = false;
    setState({ status: 'loading' });
    getPost(id).then(
      ({ post }) => !ignore && setState({ status: 'ok', post }),
      (error) => !ignore && setState({ status: error.status === 404 ? 'missing' : 'error', message: error.message }),
    );
    return () => {
      ignore = true;
    };
  }, [id, attempt]);

  if (state.status === 'loading') return <main className="page"><p className="muted">Loading…</p></main>;
  if (state.status === 'missing') {
    return (
      <main className="center-screen">
        <h1>Post not found</h1>
        <p>It may have been removed.</p>
        <p><Link to="/">Back to all experiences</Link></p>
      </main>
    );
  }
  if (state.status === 'error') {
    return (
      <main className="center-screen">
        <h1>Couldn't load this post</h1>
        <p>{state.message}</p>
        <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
      </main>
    );
  }

  const { post } = state;
  const isRemoved = post.status === 'removed'; // only staff are ever sent a removed post
  const staffView = Boolean(post.authorForModeration);
  const canRemove = !isRemoved && (post.isMine || staffView);

  const remove = async () => {
    setRemoving(true);
    setActionError('');
    try {
      await deletePost(post.id);
      navigate(post.isMine ? '/my-posts' : '/', { replace: true, state: { notice: 'The post was removed.' } });
    } catch (error) {
      setActionError(error.message);
      setRemoving(false);
    }
  };

  return (
    <main className="page">
      <p><Link to="/">← All experiences</Link></p>
      {isRemoved && <Notice kind="error">This post has been removed. Only moderators can see it.</Notice>}

      <article>
        <header className="post-head">
          <h1>{post.company} <span className="role">· {post.role}</span></h1>
          <OutcomeBadge outcome={post.outcome} />
        </header>
        <p className="meta">
          {[post.year, driveLabel(post.drive), `${difficultyLabel(post.difficulty)} difficulty`, packageText(post.ctcLpa)].filter(Boolean).join(' · ')}
        </p>
        <p className="meta">
          {authorLine(post)} · {formatDate(post.createdAt)}{post.editedAt ? ` · edited ${formatDate(post.editedAt)}` : ''}
        </p>
        {staffView && (
          <p className="notice info">
            Moderator view: written by {post.authorForModeration.name} ({post.authorForModeration.email}).
            {post.isAnonymous ? ' Other students see this post as anonymous.' : ''}
          </p>
        )}

        <h2>Summary</h2>
        <p className="prose">{post.summary}</p>
        <TopicChips topics={post.topics} />

        <h2>The rounds</h2>
        {post.rounds.map((r, i) => <Round key={r.id} round={r} number={i + 1} />)}

        {post.overallTips && (
          <section className="card">
            <h2>Overall tips</h2>
            <p className="prose">{post.overallTips}</p>
          </section>
        )}
      </article>

      {!isRemoved && <PostActions post={post} />}
      <Discussion post={post} staff={staffView} />

      {canRemove && (
        <section className="actions" aria-label="Post actions">
          {post.isMine && !confirming && <Link to={`/posts/${post.id}/edit`} className="btn">Edit post</Link>}
          {!confirming && (
            <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)}>
              {post.isMine ? 'Delete post' : 'Remove post (moderator)'}
            </button>
          )}
          {confirming && (
            <div className="notice error" role="alertdialog" aria-label="Confirm removal">
              <p>
                {post.isMine
                  ? 'Delete this post? Other students will no longer see it, and you cannot bring it back yourself.'
                  : "Remove this post for everyone? The writer will be notified. You can restore it later from the moderation tools."}
              </p>
              <button type="button" className="btn btn-danger" onClick={remove} disabled={removing}>{removing ? 'Removing…' : 'Yes, remove it'}</button>
              <button type="button" className="btn btn-quiet" onClick={() => setConfirming(false)} disabled={removing}>Cancel</button>
            </div>
          )}
          <Notice kind="error">{actionError}</Notice>
        </section>
      )}
    </main>
  );
}
