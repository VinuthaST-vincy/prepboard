import mongoose from 'mongoose';

/**
 * "This post helped me". One vote per student per post (unique index). Post.helpfulCount is the
 * running total and is changed only when a vote is actually created or deleted (services/helpful.service.js).
 */
const helpfulVoteSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  post: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
  createdAt: { type: Date, default: Date.now },
});

helpfulVoteSchema.index({ user: 1, post: 1 }, { unique: true });
helpfulVoteSchema.index({ post: 1 });

export const HelpfulVote = mongoose.model('HelpfulVote', helpfulVoteSchema);
