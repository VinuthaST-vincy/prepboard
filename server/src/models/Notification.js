import mongoose from 'mongoose';

export const NOTIFICATION_TYPES = Object.freeze(['new_question', 'reply_to_you', 'post_removed', 'comment_removed', 'post_restored', 'comment_restored']);
export const NOTIFICATION_RETENTION_DAYS = 90;

/**
 * One in-app notification for one student (`recipient`). Private: every read and write is scoped to
 * the recipient.
 *
 * It deliberately has NO field for "who caused it". Notifications are built from facts the recipient
 * is allowed to know (which post, which comment, whether the POST AUTHOR replied), never from the
 * identity of the actor, so an anonymous comment or an anonymous post can never be unmasked here.
 */
const notificationSchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: NOTIFICATION_TYPES, required: true },
  post: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
  comment: { type: mongoose.Schema.Types.ObjectId, ref: 'Comment', default: null },
  roundId: { type: mongoose.Schema.Types.ObjectId, default: null },
  company: { type: String, default: '', maxlength: 60 }, // copied from the post so the message needs no lookup
  byPostAuthor: { type: Boolean, default: false }, // a reply from the post's author: the "Verified Author Reply"
  readAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
});

notificationSchema.index({ recipient: 1, createdAt: -1 });
notificationSchema.index({ recipient: 1, readAt: 1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 });

export const Notification = mongoose.model('Notification', notificationSchema);
