/**
 * The ONLY place that turns a stored post into what a client receives.
 *
 * Anonymity rule, in one place so it cannot be bypassed by a new endpoint:
 *   - everyone sees `author: null` on an anonymous post,
 *   - the author gets `isMine: true`,
 *   - moderators and admins additionally get `authorForModeration` (needed to act on abuse).
 * Responses are built field by field. A post is never spread or serialised directly.
 *
 * Works on plain objects (use .lean() queries); `post.author` is a populated user or a bare id.
 */

const idOf = (value) => String(value?._id ?? value?.id ?? value);
export const isStaff = (viewer) => viewer?.role === 'moderator' || viewer?.role === 'admin';

function authorInfo(post, viewer) {
  const populated = post.author && typeof post.author === 'object' && 'name' in post.author ? post.author : null;
  const isMine = idOf(post.author) === idOf(viewer?._id ?? viewer?.id);

  const out = { isMine, author: null };

  if (populated && !post.isAnonymous) {
    out.author = {
      id: idOf(populated),
      name: populated.name,
      batch: populated.batch ?? null,
      department: populated.department ?? null,
    };
  }
  if (populated && isStaff(viewer)) {
    out.authorForModeration = {
      id: idOf(populated),
      name: populated.name,
      email: populated.email,
      batch: populated.batch ?? null,
    };
  }
  return out;
}

const uniqueInOrder = (list) => [...new Set(list)];

/** Compact version for the feed. */
export function presentPostCard(post, viewer) {
  return {
    id: idOf(post),
    company: post.company,
    companySlug: post.companySlug,
    role: post.role,
    outcome: post.outcome,
    difficulty: post.difficulty,
    drive: post.drive,
    year: post.year,
    ctcLpa: post.ctcLpa ?? null,
    summary: post.summary,
    topics: post.topics ?? [],
    roundsCount: post.rounds?.length ?? 0,
    roundTypes: uniqueInOrder((post.rounds ?? []).map((r) => r.type)),
    helpfulCount: post.helpfulCount ?? 0,
    commentCount: post.commentCount ?? 0,
    isAnonymous: Boolean(post.isAnonymous),
    createdAt: post.createdAt,
    editedAt: post.editedAt ?? null,
    ...authorInfo(post, viewer),
  };
}

/** Full version for the post page: the card plus every round and question. */
export function presentPostDetail(post, viewer) {
  const detail = {
    ...presentPostCard(post, viewer),
    overallTips: post.overallTips ?? '',
    rounds: (post.rounds ?? []).map((r, index) => ({
      id: idOf(r),
      index,
      type: r.type,
      title: r.title ?? null,
      difficulty: r.difficulty ?? null,
      durationMin: r.durationMin ?? null,
      description: r.description ?? '',
      tips: r.tips ?? '',
      questions: (r.questions ?? []).map((q) => ({ id: idOf(q), text: q.text, topics: q.topics ?? [] })),
    })),
  };
  if (isStaff(viewer)) detail.status = post.status;
  return detail;
}
