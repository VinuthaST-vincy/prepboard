import { HelpfulVote } from '../models/HelpfulVote.js';
import { Bookmark } from '../models/Bookmark.js';

/**
 * Adds the viewer's own state to already-presented posts, with TWO queries for the whole page
 * (never one per post):
 *   isHelpful     did I mark it helpful?
 *   isBookmarked  have I saved it anywhere?
 * With { withBookmarks: true } (the post page) also `myBookmarks: [{ id, folderId }]`, so the client
 * can show which folders it is in and remove it from one.
 * Mutates and returns `posts`. Only the viewer's own rows are read, so nothing about anyone else leaks.
 */
export async function attachViewerFlags(viewer, posts, { withBookmarks = false } = {}) {
  if (!posts.length) return posts;
  const ids = posts.map((p) => p.id);

  const [votes, marks] = await Promise.all([
    HelpfulVote.find({ user: viewer._id, post: { $in: ids } }).select('post').lean(),
    Bookmark.find({ owner: viewer._id, post: { $in: ids } }).select('post folder').lean(),
  ]);

  const voted = new Set(votes.map((v) => String(v.post)));
  const marksByPost = new Map();
  for (const m of marks) {
    const key = String(m.post);
    if (!marksByPost.has(key)) marksByPost.set(key, []);
    marksByPost.get(key).push({ id: String(m._id), folderId: m.folder ? String(m.folder) : null });
  }

  for (const post of posts) {
    post.isHelpful = voted.has(post.id);
    post.isBookmarked = marksByPost.has(post.id);
    if (withBookmarks) post.myBookmarks = marksByPost.get(post.id) ?? [];
  }
  return posts;
}
