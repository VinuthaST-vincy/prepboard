import { isStaff } from './postPresenter.js';

/**
 * The ONLY place that turns a stored comment into what a client receives.
 *
 * Who is shown as the writer:
 *   - nobody, if the comment itself is anonymous;
 *   - nobody, if the writer is the post's author AND the post is anonymous. Without this rule, an
 *     author replying under their own anonymous post would reveal who they are;
 *   - the writer's name otherwise.
 * `isPostAuthor` is the "Verified Author Reply" badge. It is true only when the SERVER saw that the
 * writer was the post's real author, and it never reveals which person that is.
 * Moderators and admins also get `authorForModeration`. Responses are built field by field.
 *
 * `post` is a plain object with at least { isAnonymous } and, optionally, rounds: [{ _id }].
 */

const idOf = (value) => String(value?._id ?? value?.id ?? value);

export function presentComment(comment, { post, viewer }) {
  const populated =
    comment.author && typeof comment.author === 'object' && 'name' in comment.author ? comment.author : null;
  const isMine = idOf(comment.author) === idOf(viewer?._id ?? viewer?.id);

  const hideWriter = Boolean(comment.isAnonymous) || (Boolean(comment.byPostAuthor) && Boolean(post?.isAnonymous));

  const out = {
    id: idOf(comment),
    postId: idOf(comment.post),
    roundId: comment.roundId ? idOf(comment.roundId) : null,
    parentId: comment.parent ? idOf(comment.parent) : null,
    body: comment.body,
    isAnonymous: Boolean(comment.isAnonymous),
    isPostAuthor: Boolean(comment.byPostAuthor),
    isMine,
    author:
      populated && !hideWriter
        ? { id: idOf(populated), name: populated.name, batch: populated.batch ?? null }
        : null,
    createdAt: comment.createdAt,
    editedAt: comment.editedAt ?? null,
  };

  // The round may have been removed when the post was edited. The comment is kept; tell the client.
  if (out.roundId && post?.rounds) {
    out.roundMissing = !post.rounds.some((r) => idOf(r) === out.roundId);
  }

  if (populated && isStaff(viewer)) {
    out.authorForModeration = { id: idOf(populated), name: populated.name, email: populated.email, batch: populated.batch ?? null };
  }
  return out;
}
