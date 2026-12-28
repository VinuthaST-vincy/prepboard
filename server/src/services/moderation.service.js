import { AppError } from '../utils/AppError.js';
import { excerpt } from '../utils/text.js';
import { Post } from '../models/Post.js';
import { Comment } from '../models/Comment.js';
import { audit } from './audit.service.js';
import { notifyRemoval } from './notification.service.js';

const NAME_EMAIL = 'name email';
const person = (u) => (u && typeof u === 'object' && 'name' in u ? { id: String(u._id), name: u.name, email: u.email } : null);
const idOf = (v) => String(v?._id ?? v);

/**
 * Only a STAFF removal can be undone. If the writer deleted their own post or comment, that was their
 * choice and stays final. `removedBy` is stored on every removal; a missing one (never happens for new
 * data) is treated as "not restorable" rather than guessed.
 */
const removedByStaff = (doc) => Boolean(doc.removedBy) && idOf(doc.removedBy) !== idOf(doc.author);

/** Removed posts or comments, newest removal first, so staff can find what to restore. */
export async function listRemoved(_viewer, { type = 'posts', page = 1, limit = 20 } = {}) {
  const skip = (page - 1) * limit;
  const filter = { status: 'removed' };
  const isPosts = type === 'posts';
  const Model = isPosts ? Post : Comment;
  const select = isPosts ? 'company role summary author removedAt removedBy isAnonymous' : 'body post author removedAt removedBy isAnonymous';

  const [docs, total] = await Promise.all([
    Model.find(filter).sort({ removedAt: -1, _id: -1 }).skip(skip).limit(limit).select(select).populate('author', NAME_EMAIL).lean(),
    Model.countDocuments(filter),
  ]);

  const items = docs.map((d) => {
    const byStaff = removedByStaff(d);
    const base = { id: String(d._id), removedAt: d.removedAt ?? null, removedByStaff: byStaff, canRestore: byStaff, isAnonymous: Boolean(d.isAnonymous), author: person(d.author) };
    return isPosts
      ? { ...base, company: d.company, role: d.role, summary: excerpt(d.summary) }
      : { ...base, postId: String(d.post), body: excerpt(d.body) };
  });
  return { items, type, page, limit, total, hasNext: skip + docs.length < total };
}

const notRestorable = (what) =>
  new AppError(403, `The writer deleted this ${what} themselves, so it cannot be restored`, 'NOT_RESTORABLE');

export async function restorePost(viewer, postId, ctx) {
  const post = await Post.findById(postId);
  if (!post) throw AppError.notFound('Post not found');
  if (post.status !== 'removed') throw new AppError(409, 'This post is not removed', 'NOT_REMOVED');
  if (!removedByStaff(post)) throw notRestorable('post');

  post.status = 'published';
  post.removedAt = undefined;
  post.removedBy = undefined;
  await post.save();

  await audit(ctx, 'post_restored', { actor: viewer._id, email: viewer.email, meta: { postId: String(post._id) } });
  await notifyRemoval({ type: 'post_restored', recipient: post.author, postId: post._id, company: post.company });
  return { id: String(post._id), status: 'published' };
}

/**
 * Restoring a question brings back the replies that were removed WITH it (same moderator, same moment),
 * not replies their writers had deleted earlier. A reply can only come back if its question is published.
 */
export async function restoreComment(viewer, commentId, ctx) {
  const comment = await Comment.findById(commentId);
  if (!comment) throw AppError.notFound('Comment not found');
  if (comment.status !== 'removed') throw new AppError(409, 'This comment is not removed', 'NOT_REMOVED');
  if (!removedByStaff(comment)) throw notRestorable('comment');

  const post = await Post.findById(comment.post).select('status company').lean();
  if (!post || post.status !== 'published') throw new AppError(409, 'The post is removed; restore the post first', 'POST_REMOVED');
  if (comment.parent) {
    const parent = await Comment.findById(comment.parent).select('status').lean();
    if (!parent || parent.status !== 'published') throw new AppError(409, 'Restore the question first', 'PARENT_REMOVED');
  }

  const { removedAt, removedBy } = comment; // remembered before they are cleared: they identify the cascade
  comment.status = 'published';
  comment.removedAt = undefined;
  comment.removedBy = undefined;
  await comment.save();

  let restoredReplies = 0;
  if (!comment.parent) {
    const result = await Comment.updateMany(
      { parent: comment._id, status: 'removed', removedBy, removedAt },
      { $set: { status: 'published' }, $unset: { removedAt: '', removedBy: '' } },
    );
    restoredReplies = result?.modifiedCount ?? 0;
  }
  await Post.updateOne({ _id: comment.post }, { $inc: { commentCount: 1 + restoredReplies } });

  await audit(ctx, 'comment_restored', {
    actor: viewer._id,
    email: viewer.email,
    meta: { commentId: String(comment._id), postId: String(comment.post), restoredReplies },
  });
  await notifyRemoval({ type: 'comment_restored', recipient: comment.author, postId: comment.post, commentId: comment._id, company: post.company ?? '' });
  return { id: String(comment._id), status: 'published', restoredReplies };
}
