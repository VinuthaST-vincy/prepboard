/**
 * The ONLY place that turns a stored notification into what a client receives. Built field by field.
 * It never contains a person: no name, email or id of whoever wrote or removed something.
 *
 * `message` is plain text for convenience; clients must render it (and `company`) as text, never as HTML.
 */
const idOf = (value) => (value == null ? null : String(value._id ?? value));

function messageFor(n) {
  // "TCS post", or just "post" when the company is unknown, so a message is never "your an post" or "undefined".
  const post = n.company ? `${n.company} post` : 'post';
  switch (n.type) {
    case 'new_question':
      return `New question on your ${post}`;
    case 'reply_to_you':
      return n.byPostAuthor ? `The author replied to your question on the ${post}` : `Someone replied to your comment on the ${post}`;
    case 'post_removed':
      return `A moderator removed your ${post}`;
    case 'comment_removed':
      return `A moderator removed your comment on the ${post}`;
    case 'post_restored':
      return `A moderator restored your ${post}`;
    case 'comment_restored':
      return `A moderator restored your comment on the ${post}`;
    default:
      return 'You have a new notification';
  }
}

export function presentNotification(n) {
  return {
    id: idOf(n),
    type: n.type,
    message: messageFor(n),
    postId: idOf(n.post),
    commentId: idOf(n.comment),
    roundId: idOf(n.roundId),
    company: n.company ?? '',
    byPostAuthor: Boolean(n.byPostAuthor),
    read: Boolean(n.readAt),
    createdAt: n.createdAt,
  };
}
