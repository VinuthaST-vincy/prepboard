import { AppError } from '../utils/AppError.js';
import { Post } from '../models/Post.js';
import { Comment, COMMENT_LIMITS } from '../models/Comment.js';
import { presentComment } from '../utils/commentPresenter.js';
import { isStaff } from '../utils/postPresenter.js';
import { audit } from './audit.service.js';
import { notifyNewComment, notifyRemoval } from './notification.service.js';

const AUTHOR_FIELDS = 'name email batch department';
const REPLY_CAP = 500; // most replies returned for one page of threads
const postNotFound = () => AppError.notFound('Post not found');
const commentNotFound = () => AppError.notFound('Comment not found');

/** Only the fields the comment rules need. Removed posts look missing, except to moderators. */
async function loadPost(viewer, postId) {
  const post = await Post.findById(postId).select('author company isAnonymous status rounds._id').lean();
  if (!post || (post.status !== 'published' && !isStaff(viewer))) throw postNotFound();
  return post;
}

const populateAuthor = (query) => query.populate('author', AUTHOR_FIELDS);

export const isWithinEditWindow = (comment, now = Date.now()) =>
  now - new Date(comment.createdAt).getTime() <= COMMENT_LIMITS.editWindowMs;

// ---------------------------------------------------------------- read

export async function listComments(viewer, postId, query) {
  const post = await loadPost(viewer, postId);

  const filter = { post: post._id, parent: null, status: 'published' };
  if (query.roundId) filter.roundId = query.roundId;
  const skip = (query.page - 1) * query.limit;

  const [tops, total] = await Promise.all([
    populateAuthor(Comment.find(filter).sort({ createdAt: 1, _id: 1 }).skip(skip).limit(query.limit)).lean(),
    Comment.countDocuments(filter),
  ]);

  const repliesByParent = new Map();
  if (tops.length > 0) {
    const replies = await populateAuthor(
      Comment.find({ post: post._id, parent: { $in: tops.map((t) => t._id) }, status: 'published' })
        .sort({ createdAt: 1, _id: 1 })
        .limit(REPLY_CAP),
    ).lean();
    for (const reply of replies) {
      const key = String(reply.parent);
      if (!repliesByParent.has(key)) repliesByParent.set(key, []);
      repliesByParent.get(key).push(presentComment(reply, { post, viewer }));
    }
  }

  return {
    items: tops.map((t) => ({
      ...presentComment(t, { post, viewer }),
      replies: repliesByParent.get(String(t._id)) ?? [],
    })),
    page: query.page,
    limit: query.limit,
    total,
    hasNext: skip + tops.length < total,
  };
}

// ---------------------------------------------------------------- write

export async function createComment(viewer, postId, input) {
  const post = await loadPost(viewer, postId);
  if (post.status !== 'published') throw postNotFound(); // nobody comments on a removed post

  let roundId = null;
  let parent = null;
  let parentAuthor = null;

  if (input.parentId) {
    const parentComment = await Comment.findOne({ _id: input.parentId, post: post._id, status: 'published' }).lean();
    if (!parentComment) throw commentNotFound();
    if (parentComment.parent) throw AppError.badRequest('You can only reply to a top-level comment');
    parent = parentComment._id;
    parentAuthor = parentComment.author; // who is told about the reply
    roundId = parentComment.roundId ?? null; // replies inherit the round
  } else if (input.roundId) {
    const wanted = input.roundId.toLowerCase();
    if (!(post.rounds ?? []).some((r) => String(r._id) === wanted)) {
      throw AppError.badRequest('That round does not exist on this post');
    }
    roundId = wanted;
  }

  // Decided here, on the server, from the real post author. This is the "Verified Author Reply" badge.
  const byPostAuthor = String(post.author) === String(viewer._id);
  const created = await Comment.create({
    post: post._id,
    roundId,
    parent,
    author: viewer._id, // always the logged-in user
    isAnonymous: Boolean(input.isAnonymous),
    byPostAuthor,
    body: input.body,
  });
  await Post.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
  await notifyNewComment({ post, comment: { _id: created._id, parent, roundId, byPostAuthor }, parentAuthor, actorId: viewer._id });

  const stored = await populateAuthor(Comment.findById(created._id)).lean();
  return presentComment(stored, { post, viewer });
}

export async function updateComment(viewer, commentId, { body }) {
  const comment = await Comment.findById(commentId);
  if (!comment || comment.status !== 'published') throw commentNotFound();
  if (String(comment.author) !== String(viewer._id)) throw AppError.forbidden('Only the writer can edit this comment');
  if (!isWithinEditWindow(comment)) {
    throw new AppError(403, 'A comment can only be edited for 15 minutes after it is posted', 'EDIT_WINDOW_CLOSED');
  }

  comment.body = body;
  comment.editedAt = new Date();
  await comment.save();

  const post = await Post.findById(comment.post).select('author isAnonymous status rounds._id').lean();
  const stored = await populateAuthor(Comment.findById(commentId)).lean();
  return presentComment(stored, { post, viewer });
}

export async function removeComment(viewer, commentId, ctx) {
  const comment = await Comment.findById(commentId);
  if (!comment || comment.status !== 'published') throw commentNotFound();

  const owner = String(comment.author) === String(viewer._id);
  if (!owner && !isStaff(viewer)) throw AppError.forbidden('You cannot remove this comment');

  const now = new Date();
  comment.status = 'removed';
  comment.removedAt = now;
  comment.removedBy = viewer._id;
  await comment.save();

  // Removing a question removes its whole thread; a reply is removed on its own.
  let cascaded = 0;
  if (!comment.parent) {
    const result = await Comment.updateMany(
      { parent: comment._id, status: 'published' },
      { $set: { status: 'removed', removedAt: now, removedBy: viewer._id } },
    );
    cascaded = result?.modifiedCount ?? 0;
  }
  await Post.updateOne({ _id: comment.post }, { $inc: { commentCount: -(1 + cascaded) } });

  await audit(ctx, owner ? 'comment_deleted' : 'comment_removed_by_staff', {
    actor: viewer._id,
    email: viewer.email,
    meta: { commentId: String(comment._id), postId: String(comment.post), cascaded },
  });

  // A moderator removed someone else's comment: tell its writer (not the moderator's identity, just the fact).
  if (!owner) {
    const post = await Post.findById(comment.post).select('company').lean();
    await notifyRemoval({ type: 'comment_removed', recipient: comment.author, postId: comment.post, commentId: comment._id, company: post?.company ?? '' });
  }
}
