import { Link } from 'react-router-dom';
import { difficultyLabel, driveLabel, formatDate, outcomeLabel, roundTypeLabel } from '../lib/labels.js';

/** Who to show as the writer. The server already hid anonymous authors; this only words it. */
export function authorLine(post) {
  if (post.author) return `${post.author.name}${post.author.batch ? ` · batch of ${post.author.batch}` : ''}`;
  return post.isMine ? 'You (posted anonymously)' : 'Anonymous';
}

export const packageText = (ctcLpa) => (typeof ctcLpa === 'number' ? `${ctcLpa} LPA` : '');

/** Small coloured tag for the outcome. The words carry the meaning; colour is only a hint. */
export function OutcomeBadge({ outcome }) {
  return <span className={`badge outcome-${outcome}`}>{outcomeLabel(outcome)}</span>;
}

/** Clicking a topic finds every post that mentions it. */
export function TopicChips({ topics }) {
  if (!topics?.length) return null;
  return (
    <ul className="chips" aria-label="Topics">
      {topics.map((t) => (
        <li key={t}><Link to={`/?topic=${encodeURIComponent(t)}`}>{t}</Link></li>
      ))}
    </ul>
  );
}

export default function PostCard({ post }) {
  const meta = [post.year, driveLabel(post.drive), `${difficultyLabel(post.difficulty)} difficulty`, packageText(post.ctcLpa)].filter(Boolean);
  return (
    <article className="card post-card">
      <header>
        <h2><Link to={`/posts/${post.id}`}>{post.company} <span className="role">· {post.role}</span></Link></h2>
        <OutcomeBadge outcome={post.outcome} />
      </header>
      <p className="meta">{meta.join(' · ')}</p>
      <p className="summary">{post.summary}</p>
      <p className="meta">
        {post.roundsCount} {post.roundsCount === 1 ? 'round' : 'rounds'}
        {post.roundTypes?.length ? `: ${post.roundTypes.map(roundTypeLabel).join(', ')}` : ''}
      </p>
      <TopicChips topics={post.topics} />
      <footer className="meta">
        <span>{authorLine(post)} · {formatDate(post.createdAt)}</span>
        <span>{post.helpfulCount} found helpful · {post.commentCount} {post.commentCount === 1 ? 'comment' : 'comments'}</span>
      </footer>
    </article>
  );
}
