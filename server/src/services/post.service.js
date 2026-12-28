import { AppError } from '../utils/AppError.js';
import { Post } from '../models/Post.js';
import { buildListQuery } from '../utils/postQuery.js';
import { reuseRoundIds } from '../utils/postRounds.js';
import { presentPostCard, presentPostDetail, isStaff } from '../utils/postPresenter.js';
import { audit } from './audit.service.js';
import { attachViewerFlags } from './viewerFlags.service.js';
import { resolveCompanySlugs } from './company.service.js';
import { notifyRemoval } from './notification.service.js';

export const AUTHOR_FIELDS = 'name email batch department';
// The feed shows cards: leave out the long text. The post page loads everything.
export const CARD_SELECT = '-overallTips -rounds.description -rounds.tips -rounds.questions';
const notFound = () => AppError.notFound('Post not found');

const loadOne = (id) => Post.findById(id).populate('author', AUTHOR_FIELDS).lean();
/** A post page: the presented post plus the viewer's own state (helpful? which folders?). */
const detailFor = async (post, viewer) => {
  const detail = presentPostDetail(post, viewer);
  await attachViewerFlags(viewer, [detail], { withBookmarks: true });
  return detail;
};
const isAuthor = (post, viewer) => String(post.author?._id ?? post.author) === String(viewer._id);

/** Shared by the feed and "my posts". */
async function listWith(viewer, query, { author } = {}) {
  // A company filter also matches every variant merged into the same hub ("TCS" finds "TCS Digital" posts).
  const companySlugs = query.company ? await resolveCompanySlugs(query.company) : undefined;
  const { filter, sort, skip, limit, page } = buildListQuery(query, { author, companySlugs });
  const [posts, total] = await Promise.all([
    Post.find(filter)
      .select(CARD_SELECT)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('author', AUTHOR_FIELDS)
      .lean(),
    Post.countDocuments(filter),
  ]);
  const items = await attachViewerFlags(viewer, posts.map((p) => presentPostCard(p, viewer)));
  return {
    items,
    page,
    limit,
    total,
    hasNext: skip + posts.length < total,
  };
}

export const listPosts = (viewer, query) => listWith(viewer, query);
export const listMyPosts = (viewer, query) => listWith(viewer, query, { author: viewer._id });

export async function createPost(viewer, input) {
  // `author` comes from the session, never from the request body.
  const created = await Post.create({ ...input, author: viewer._id });
  return detailFor(await loadOne(created._id), viewer);
}

export async function getPost(viewer, id) {
  const post = await loadOne(id);
  // Removed posts look like they never existed, except to moderators.
  if (!post || (post.status !== 'published' && !isStaff(viewer))) throw notFound();
  return detailFor(post, viewer);
}

export async function updatePost(viewer, id, changes) {
  const post = await Post.findById(id);
  if (!post || post.status !== 'published') throw notFound();
  if (String(post.author) !== String(viewer._id)) throw AppError.forbidden('Only the author can edit this post');

  // `changes` already passed strict validation: no server-controlled field can be in it.
  // Rounds keep their ids when the client sends them back, so each round's Q&A thread stays attached.
  const { rounds, ...rest } = changes;
  post.set(rounds ? { ...rest, rounds: reuseRoundIds(post.rounds, rounds) } : rest);
  post.editedAt = new Date();
  await post.save(); // runs validators and re-derives companySlug and topics
  return detailFor(await loadOne(id), viewer);
}

export async function removePost(viewer, id, ctx) {
  const post = await Post.findById(id);
  if (!post || post.status !== 'published') throw notFound();

  const owner = isAuthor(post, viewer);
  if (!owner && !isStaff(viewer)) throw AppError.forbidden('You cannot remove this post');

  // Soft delete: the post disappears from every response but stays for audit and later restore.
  post.status = 'removed';
  post.removedAt = new Date();
  post.removedBy = viewer._id;
  await post.save();

  await audit(ctx, owner ? 'post_deleted' : 'post_removed_by_staff', {
    actor: viewer._id,
    email: viewer.email,
    meta: { postId: String(post._id) },
  });

  // A moderator removed someone else's post: tell its author.
  if (!owner) await notifyRemoval({ type: 'post_removed', recipient: post.author, postId: post._id, company: post.company });
}
