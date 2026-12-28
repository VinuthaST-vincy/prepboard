import { AppError } from '../utils/AppError.js';
import { Post } from '../models/Post.js';
import { HelpfulVote } from '../models/HelpfulVote.js';

const notFound = () => AppError.notFound('Post not found');

async function loadPublished(postId) {
  const post = await Post.findById(postId).select('author status').lean();
  if (!post || post.status !== 'published') throw notFound();
  return post;
}

const currentCount = async (postId) => (await Post.findById(postId).select('helpfulCount').lean())?.helpfulCount ?? 0;

/**
 * Marking twice is harmless: the unique index means the vote exists once, and the counter moves
 * ONLY when this call actually created it (upsertedCount === 1). So a double click, a retry or two
 * racing requests can never inflate the total.
 */
export async function markHelpful(viewer, postId) {
  const post = await loadPublished(postId);
  if (String(post.author) === String(viewer._id)) throw AppError.forbidden('You cannot mark your own post as helpful');

  let created = false;
  try {
    const result = await HelpfulVote.updateOne(
      { user: viewer._id, post: postId },
      { $setOnInsert: { createdAt: new Date() } },
      { upsert: true },
    );
    created = result.upsertedCount === 1;
  } catch (err) {
    // Two identical requests raced on the unique index: the other one created the vote, so this one
    // is simply "already voted" and must not touch the counter.
    if (err?.code !== 11000) throw err;
  }
  if (created) await Post.updateOne({ _id: postId }, { $inc: { helpfulCount: 1 } });
  return { postId: String(postId), isHelpful: true, helpfulCount: await currentCount(postId) };
}

/** Removing a vote that does not exist is harmless too; the counter moves only when a vote was deleted. */
export async function unmarkHelpful(viewer, postId) {
  await loadPublished(postId);
  const result = await HelpfulVote.deleteOne({ user: viewer._id, post: postId });
  // `$gt: 0` is a second guard: the count can never go negative.
  if (result.deletedCount === 1) await Post.updateOne({ _id: postId, helpfulCount: { $gt: 0 } }, { $inc: { helpfulCount: -1 } });
  return { postId: String(postId), isHelpful: false, helpfulCount: await currentCount(postId) };
}
