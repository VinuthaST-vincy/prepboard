import mongoose from 'mongoose';

export const REPORT_REASONS = Object.freeze(['spam', 'abusive', 'misleading', 'privacy', 'other']);
export const REPORT_STATUS = Object.freeze(['open', 'resolved', 'dismissed']);
export const REPORT_RESOLUTIONS = Object.freeze(['removed', 'already_removed', 'dismissed']);
export const REPORT_LIMITS = Object.freeze({ detailMax: 500, noteMax: 300, otherDetailMin: 5 });

/**
 * A student's report of a post or a comment. Visible ONLY to staff (moderator/admin): neither the
 * author of the reported content nor other students ever see that a report exists, who made it, or
 * how many there are.
 *
 * `post` is always set (for a comment it is the comment's post), `comment` only for comment reports.
 * One report per student per target (unique index), so nobody can flood the queue by repeating it.
 */
const reportSchema = new mongoose.Schema(
  {
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['post', 'comment'], required: true },
    post: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
    comment: { type: mongoose.Schema.Types.ObjectId, ref: 'Comment', default: null },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    detail: { type: String, trim: true, maxlength: REPORT_LIMITS.detailMax, default: '' },

    status: { type: String, enum: REPORT_STATUS, default: 'open' },
    resolution: { type: String, enum: REPORT_RESOLUTIONS, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
    note: { type: String, trim: true, maxlength: REPORT_LIMITS.noteMax, default: '' },
  },
  { timestamps: true },
);

reportSchema.index({ reporter: 1, targetType: 1, post: 1, comment: 1 }, { unique: true });
reportSchema.index({ status: 1, createdAt: 1 });
reportSchema.index({ post: 1, comment: 1, status: 1 });

export const Report = mongoose.model('Report', reportSchema);
