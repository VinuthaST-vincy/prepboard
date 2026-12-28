import { AppError } from '../utils/AppError.js';
import { Post } from '../models/Post.js';
import { Folder } from '../models/Folder.js';
import { Bookmark } from '../models/Bookmark.js';
import { LIBRARY_LIMITS } from '../utils/libraryLimits.js';
import { presentPostCard } from '../utils/postPresenter.js';
import { AUTHOR_FIELDS, CARD_SELECT } from './post.service.js';
import { attachViewerFlags } from './viewerFlags.service.js';

const present = (b) => ({
  id: String(b._id),
  postId: String(b.post),
  folderId: b.folder ? String(b.folder) : null,
  note: b.note ?? '',
  createdAt: b.createdAt,
});

const alreadySaved = () => new AppError(409, 'This post is already saved in that folder', 'BOOKMARK_EXISTS');

/** null = Unsorted. A folder that is not the viewer's is reported as not found. */
async function resolveFolder(viewer, folderId) {
  if (!folderId) return null;
  const folder = await Folder.findOne({ _id: folderId, owner: viewer._id }).select('_id').lean();
  if (!folder) throw AppError.notFound('Folder not found');
  return folder._id;
}

/**
 * Save a post into a folder (or Unsorted). Idempotent: saving it again into the same place changes
 * nothing, except that a `note` sent with it replaces the old note. Returns { bookmark, created }.
 */
export async function saveBookmark(viewer, postId, { folderId, note } = {}) {
  const post = await Post.findById(postId).select('status').lean();
  if (!post || post.status !== 'published') throw AppError.notFound('Post not found');

  const folder = await resolveFolder(viewer, folderId);

  const existing = await Bookmark.findOne({ owner: viewer._id, post: postId, folder });
  if (existing) {
    if (note !== undefined) {
      existing.note = note;
      await existing.save();
    }
    return { bookmark: present(existing), created: false };
  }

  if ((await Bookmark.countDocuments({ owner: viewer._id })) >= LIBRARY_LIMITS.maxBookmarks) {
    throw new AppError(409, `You can save at most ${LIBRARY_LIMITS.maxBookmarks} posts`, 'BOOKMARK_LIMIT');
  }

  try {
    const created = await Bookmark.create({ owner: viewer._id, post: postId, folder, note: note ?? '' });
    return { bookmark: present(created), created: true };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    // Two identical requests raced: the other one won. Report it as the already-saved bookmark.
    const winner = await Bookmark.findOne({ owner: viewer._id, post: postId, folder });
    return { bookmark: present(winner), created: false };
  }
}

/** Move a bookmark to another folder (null = Unsorted) and/or change its note. Owner only. */
export async function updateBookmark(viewer, bookmarkId, { folderId, note } = {}) {
  const bookmark = await Bookmark.findOne({ _id: bookmarkId, owner: viewer._id });
  if (!bookmark) throw AppError.notFound('Bookmark not found');

  if (folderId !== undefined) {
    const folder = await resolveFolder(viewer, folderId);
    if (String(folder ?? '') !== String(bookmark.folder ?? '')) {
      const clash = await Bookmark.findOne({ owner: viewer._id, post: bookmark.post, folder, _id: { $ne: bookmark._id } })
        .select('_id')
        .lean();
      if (clash) throw alreadySaved();
      bookmark.folder = folder;
    }
  }
  if (note !== undefined) bookmark.note = note;

  try {
    await bookmark.save();
  } catch (err) {
    if (err?.code === 11000) throw alreadySaved();
    throw err;
  }
  return present(bookmark);
}

export async function removeBookmark(viewer, bookmarkId) {
  const result = await Bookmark.deleteOne({ _id: bookmarkId, owner: viewer._id });
  if (result.deletedCount !== 1) throw AppError.notFound('Bookmark not found');
}

/**
 * The viewer's saved posts, newest saved first. `folderId` = a folder id, 'unsorted', or omitted for all.
 * A post that has been removed since it was saved still appears, as { post: null, postRemoved: true },
 * so the list never silently shrinks and `total` stays exact.
 */
export async function listBookmarks(viewer, { folderId, page = 1, limit = 20 } = {}) {
  const filter = { owner: viewer._id };
  if (folderId === 'unsorted') filter.folder = null;
  else if (folderId) filter.folder = folderId;

  const skip = (page - 1) * limit;
  const [marks, total] = await Promise.all([
    Bookmark.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Bookmark.countDocuments(filter),
  ]);

  const posts = marks.length
    ? await Post.find({ _id: { $in: marks.map((m) => m.post) }, status: 'published' })
        .select(CARD_SELECT)
        .populate('author', AUTHOR_FIELDS)
        .lean()
    : [];
  const cards = new Map(posts.map((p) => [String(p._id), presentPostCard(p, viewer)]));
  await attachViewerFlags(viewer, [...cards.values()]);

  return {
    items: marks.map((m) => ({
      id: String(m._id),
      folderId: m.folder ? String(m.folder) : null,
      note: m.note ?? '',
      createdAt: m.createdAt,
      post: cards.get(String(m.post)) ?? null,
      postRemoved: !cards.has(String(m.post)),
    })),
    page,
    limit,
    total,
    hasNext: skip + marks.length < total,
  };
}
