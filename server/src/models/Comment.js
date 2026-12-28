import mongoose from 'mongoose';

export const COMMENT_STATUS = Object.freeze(['published', 'removed']);

export const COMMENT_LIMITS = Object.freeze({
  bodyMin: 2,
  bodyMax: 2000,
  editWindowMs: 15 * 60 * 1000, // a comment can be edited for 15 minutes after posting
});

/**
 * One document per question, answer or reply. A thread is one level deep: a top-level comment
 * (`parent: null`) and its replies (`parent` = that comment). Top-level comments belong to a round
 * (`roundId`) or to the post as a whole (`roundId: null`); replies inherit their parent's round.
 */
const commentSchema = new mongoose.Schema(
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
    roundId: { type: mongoose.Schema.Types.ObjectId, default: null },
    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Comment', default: null },

    // The real author is ALWAYS stored; whether it is shown is decided only in utils/commentPresenter.js.
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    isAnonymous: { type: Boolean, default: false },

    // Set by the SERVER when the comment is created: true when the writer is the post's real author.
    // It drives the "Verified Author Reply" badge. Clients can never send it.
    byPostAuthor: { type: Boolean, default: false },

    body: { type: String, required: true, minlength: COMMENT_LIMITS.bodyMin, maxlength: COMMENT_LIMITS.bodyMax },

    status: { type: String, enum: COMMENT_STATUS, default: 'published' },
    editedAt: { type: Date },
    removedAt: { type: Date },
    removedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

commentSchema.index({ post: 1, parent: 1, status: 1, createdAt: 1 });
commentSchema.index({ post: 1, roundId: 1, status: 1, createdAt: 1 });
commentSchema.index({ parent: 1, status: 1, createdAt: 1 });
commentSchema.index({ author: 1, createdAt: -1 });

export const Comment = mongoose.model('Comment', commentSchema);
