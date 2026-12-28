import { AppError } from '../utils/AppError.js';
import { excerpt } from '../utils/text.js';
import { Post } from '../models/Post.js';
import { Comment } from '../models/Comment.js';
import { Report } from '../models/Report.js';
import { audit } from './audit.service.js';
import { removePost } from './post.service.js';
import { removeComment } from './comment.service.js';

const NAME_EMAIL = 'name email';
const postNotFound = () => AppError.notFound('Post not found');
const commentNotFound = () => AppError.notFound('Comment not found');
const alreadyReported = () => new AppError(409, 'You have already reported this', 'ALREADY_REPORTED');

// What the reporter gets back: nothing about anyone else, no counts.
const presentFiled = (r) => ({ id: String(r._id), reason: r.reason, status: r.status, createdAt: r.createdAt });

async function file(viewer, { targetType, post, comment = null, reason, detail }) {
  try {
    // `reporter` is the session user, never taken from the request.
    return presentFiled(await Report.create({ reporter: viewer._id, targetType, post, comment, reason, detail: detail ?? '' }));
  } catch (err) {
    if (err?.code === 11000) throw alreadyReported(); // the unique index: one report per student per target
    throw err;
  }
}

export async function reportPost(viewer, postId, input) {
  const post = await Post.findById(postId).select('author status').lean();
  if (!post || post.status !== 'published') throw postNotFound();
  if (String(post.author) === String(viewer._id)) throw AppError.forbidden('You cannot report your own post');
  return file(viewer, { targetType: 'post', post: post._id, reason: input.reason, detail: input.detail });
}

export async function reportComment(viewer, commentId, input) {
  const comment = await Comment.findOne({ _id: commentId, status: 'published' }).select('author post').lean();
  if (!comment) throw commentNotFound();
  const post = await Post.findById(comment.post).select('status').lean();
  if (!post || post.status !== 'published') throw commentNotFound(); // a comment on a removed post is gone too
  if (String(comment.author) === String(viewer._id)) throw AppError.forbidden('You cannot report your own comment');
  return file(viewer, { targetType: 'comment', post: comment.post, comment: comment._id, reason: input.reason, detail: input.detail });
}

// ---------------------------------------------------------------- staff (the routes enforce the role)

const person = (u) => (u && typeof u === 'object' && 'name' in u ? { id: String(u._id), name: u.name, email: u.email } : null);

function presentTarget(report, post, comment) {
  if (report.targetType === 'post') {
    if (!post) return null;
    return { type: 'post', id: String(post._id), company: post.company, role: post.role, summary: excerpt(post.summary), status: post.status, isAnonymous: Boolean(post.isAnonymous), author: person(post.author) };
  }
  if (!comment) return null;
  return { type: 'comment', id: String(comment._id), postId: String(comment.post), body: excerpt(comment.body), status: comment.status, isAnonymous: Boolean(comment.isAnonymous), author: person(comment.author) };
}

/**
 * The moderator queue. Open reports come oldest first (so nothing waits forever); resolved and
 * dismissed ones newest first. Staff see who reported and who wrote the content (needed to act on
 * abuse, and the same information staff already get as `authorForModeration`).
 */
export async function listReports(_viewer, { status = 'open', targetType, page = 1, limit = 20 } = {}) {
  const filter = { status };
  if (targetType) filter.targetType = targetType;
  const sort = status === 'open' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 };
  const skip = (page - 1) * limit;

  const [reports, total] = await Promise.all([
    Report.find(filter).sort(sort).skip(skip).limit(limit).populate('reporter', NAME_EMAIL).lean(),
    Report.countDocuments(filter),
  ]);

  const postIds = reports.filter((r) => r.targetType === 'post').map((r) => r.post);
  const commentIds = reports.filter((r) => r.targetType === 'comment').map((r) => r.comment);

  const [posts, comments, openOnTargets] = reports.length
    ? await Promise.all([
        postIds.length ? Post.find({ _id: { $in: postIds } }).select('company role summary status author isAnonymous').populate('author', NAME_EMAIL).lean() : [],
        commentIds.length ? Comment.find({ _id: { $in: commentIds } }).select('body status author post isAnonymous').populate('author', NAME_EMAIL).lean() : [],
        Report.find({ status: 'open', $or: [{ targetType: 'post', post: { $in: postIds } }, { targetType: 'comment', comment: { $in: commentIds } }] })
          .select('targetType post comment')
          .lean(),
      ])
    : [[], [], []];

  const postById = new Map(posts.map((p) => [String(p._id), p]));
  const commentById = new Map(comments.map((c) => [String(c._id), c]));
  const openCount = new Map();
  for (const r of openOnTargets) {
    const key = r.targetType === 'post' ? `post:${r.post}` : `comment:${r.comment}`;
    openCount.set(key, (openCount.get(key) ?? 0) + 1);
  }

  const items = reports.map((r) => ({
    id: String(r._id),
    targetType: r.targetType,
    reason: r.reason,
    detail: r.detail ?? '',
    status: r.status,
    createdAt: r.createdAt,
    reporter: person(r.reporter),
    openReportsOnTarget: openCount.get(r.targetType === 'post' ? `post:${r.post}` : `comment:${r.comment}`) ?? 0,
    target: presentTarget(r, postById.get(String(r.post)), commentById.get(String(r.comment))),
    resolution: r.resolution ?? null,
    resolvedAt: r.resolvedAt ?? null,
    note: r.note ?? '',
  }));
  return { items, page, limit, total, hasNext: skip + reports.length < total };
}

/**
 * Decide a report. `remove` takes the content down (soft delete, the writer is told, audited) and
 * `dismiss` closes it. Either way EVERY open report on the same target is closed together, so the
 * queue never shows a decided case again. If the content is already gone, the reports are just closed.
 */
export async function resolveReport(viewer, reportId, { action, note }, ctx) {
  const report = await Report.findById(reportId);
  if (!report) throw AppError.notFound('Report not found');
  if (report.status !== 'open') throw new AppError(409, 'This report has already been resolved', 'ALREADY_RESOLVED');

  let resolution = 'dismissed';
  if (action === 'remove') {
    const isPost = report.targetType === 'post';
    const target = isPost
      ? await Post.findById(report.post).select('status').lean()
      : await Comment.findById(report.comment).select('status').lean();
    if (target?.status === 'published') {
      await (isPost ? removePost(viewer, report.post, ctx) : removeComment(viewer, report.comment, ctx));
      resolution = 'removed';
    } else {
      resolution = 'already_removed';
    }
  }

  const result = await Report.updateMany(
    { status: 'open', targetType: report.targetType, post: report.post, comment: report.comment },
    { $set: { status: action === 'remove' ? 'resolved' : 'dismissed', resolution, resolvedBy: viewer._id, resolvedAt: new Date(), note: note ?? '' } },
  );
  const resolved = result?.modifiedCount ?? 0;

  await audit(ctx, 'report_resolved', {
    actor: viewer._id,
    email: viewer.email,
    meta: { reportId: String(report._id), action, resolution, targetType: report.targetType, postId: String(report.post), commentId: report.comment ? String(report.comment) : null, reports: resolved },
  });
  return { action, resolution, resolvedReports: resolved };
}
