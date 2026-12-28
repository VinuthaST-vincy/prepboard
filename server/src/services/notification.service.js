import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { Notification } from '../models/Notification.js';
import { presentNotification } from '../utils/notificationPresenter.js';

const notFound = () => AppError.notFound('Notification not found');
const same = (a, b) => String(a) === String(b);

// ------------------------------------------------------------------ creating (best effort)

/**
 * Notifications are a courtesy, never a requirement: creating one must not make the action that
 * caused it fail. Errors are logged and swallowed (like the audit log).
 */
async function insert(entries) {
  if (!entries.length) return;
  try {
    await Notification.insertMany(entries, { ordered: false });
  } catch (err) {
    logger.error({ err }, 'Creating notifications failed');
  }
}

/**
 * Someone commented on a post:
 *   a reply            -> tells the writer of the question that was replied to
 *   a new question     -> tells the post's author
 * Never tells people about their own actions. One comment produces at most one notification.
 * The recipient is decided from stored ids only; nothing about the actor is copied into the entry.
 */
export async function notifyNewComment({ post, comment, parentAuthor, actorId }) {
  const isReply = Boolean(comment.parent);
  const recipient = isReply ? parentAuthor : post.author;
  if (!recipient || same(recipient, actorId)) return;

  await insert([
    {
      recipient,
      type: isReply ? 'reply_to_you' : 'new_question',
      post: post._id,
      comment: comment._id,
      roundId: comment.roundId ?? null,
      company: post.company ?? '',
      byPostAuthor: Boolean(comment.byPostAuthor),
    },
  ]);
}

/** A moderator removed someone's post or comment: tell the person it belonged to. */
export async function notifyRemoval({ type, recipient, postId, commentId = null, company = '' }) {
  if (!recipient) return;
  await insert([{ recipient, type, post: postId, comment: commentId, company }]);
}

// ------------------------------------------------------------------ reading and managing (own only)

/** Newest first. `unreadCount` is always the total unread, whatever filter or page is shown. */
export async function listNotifications(viewer, { unread, page = 1, limit = 20 } = {}) {
  const filter = { recipient: viewer._id };
  if (unread) filter.readAt = null;

  const skip = (page - 1) * limit;
  const [rows, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ recipient: viewer._id, readAt: null }),
  ]);
  return { items: rows.map(presentNotification), unreadCount, page, limit, total, hasNext: skip + rows.length < total };
}

export async function unreadCount(viewer) {
  return { unreadCount: await Notification.countDocuments({ recipient: viewer._id, readAt: null }) };
}

/** Idempotent: reading it again keeps the ORIGINAL read time. Someone else's notification is "not found". */
export async function markRead(viewer, id) {
  const notification = await Notification.findOne({ _id: id, recipient: viewer._id });
  if (!notification) throw notFound();
  if (!notification.readAt) {
    notification.readAt = new Date();
    await notification.save();
  }
  return presentNotification(notification);
}

export async function markAllRead(viewer) {
  const result = await Notification.updateMany({ recipient: viewer._id, readAt: null }, { $set: { readAt: new Date() } });
  return { updated: result?.modifiedCount ?? 0 };
}

export async function removeNotification(viewer, id) {
  const result = await Notification.deleteOne({ _id: id, recipient: viewer._id });
  if (result.deletedCount !== 1) throw notFound();
}
