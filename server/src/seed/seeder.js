import { User } from '../models/User.js';
import { Post } from '../models/Post.js';
import { Comment } from '../models/Comment.js';
import { HelpfulVote } from '../models/HelpfulVote.js';
import { Bookmark } from '../models/Bookmark.js';
import { Folder } from '../models/Folder.js';
import { Notification } from '../models/Notification.js';
import { Report } from '../models/Report.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { hashPassword } from '../utils/password.js';
import { createPostSchema } from '../validators/post.validators.js';
import { createPost } from '../services/post.service.js';
import { createComment } from '../services/comment.service.js';
import { markHelpful } from '../services/helpful.service.js';
import { USERS, POSTS, COMMENTS, HELPFUL, SEED_PASSWORD, seedEmail } from './data.js';

const seedEmails = () => USERS.map((u) => seedEmail(u.key));

/**
 * Removes ONLY what belongs to the demo accounts (found by their exact emails): their posts, comments,
 * votes, folders, bookmarks, notifications, reports and sessions, plus everything attached to their
 * posts. Real students' data is never touched. Returns how many demo users were removed.
 */
export async function clearSeed() {
  const users = await User.find({ email: { $in: seedEmails() } }).select('_id').lean();
  const ids = users.map((u) => u._id);
  if (!ids.length) return 0;
  const postIds = (await Post.find({ author: { $in: ids } }).select('_id').lean()).map((p) => p._id);

  await Promise.all([
    Comment.deleteMany({ $or: [{ author: { $in: ids } }, { post: { $in: postIds } }] }),
    HelpfulVote.deleteMany({ $or: [{ user: { $in: ids } }, { post: { $in: postIds } }] }),
    Bookmark.deleteMany({ $or: [{ owner: { $in: ids } }, { post: { $in: postIds } }] }),
    Folder.deleteMany({ owner: { $in: ids } }),
    Report.deleteMany({ $or: [{ reporter: { $in: ids } }, { post: { $in: postIds } }] }),
    Notification.deleteMany({ $or: [{ recipient: { $in: ids } }, { post: { $in: postIds } }] }),
    RefreshToken.deleteMany({ user: { $in: ids } }),
  ]);
  await Post.deleteMany({ _id: { $in: postIds } });
  await User.deleteMany({ _id: { $in: ids } });
  return ids.length;
}

/** Checks every demo post against the real input schema, so the seed can never drift from the API rules. */
export function validateSeedData() {
  for (const p of POSTS) {
    const parsed = createPostSchema.safeParse(p.input);
    if (!parsed.success) throw new Error(`Seed post "${p.key}" is invalid: ${JSON.stringify(parsed.error.issues[0])}`);
  }
}

/**
 * Creates the demo accounts, posts, questions, replies and helpful votes, going through the same
 * services as the API (so counters, notifications and anonymity behave exactly as in real use).
 * Re-running first clears the previous demo data, so it is safe to run repeatedly.
 */
export async function runSeed() {
  validateSeedData();
  const removed = await clearSeed();

  const passwordHash = await hashPassword(SEED_PASSWORD);
  const users = {};
  for (const u of USERS) {
    users[u.key] = await User.create({
      name: u.name,
      email: seedEmail(u.key),
      passwordHash,
      batch: u.batch,
      isVerified: true,
      role: u.role ?? 'student',
      roleLocked: Boolean(u.role),
    });
  }

  const posts = {};
  for (const p of POSTS) {
    const created = await createPost(users[p.by], createPostSchema.parse(p.input));
    posts[p.key] = created;
  }

  let comments = 0;
  for (const c of COMMENTS) {
    const post = posts[c.post];
    const roundId = c.round === undefined ? undefined : post.rounds[c.round].id;
    const question = await createComment(users[c.by], post.id, { body: c.body, ...(roundId ? { roundId } : {}) });
    comments += 1;
    for (const r of c.replies) {
      await createComment(users[r.by], post.id, { body: r.body, parentId: question.id });
      comments += 1;
    }
  }

  for (const [who, postKey] of HELPFUL) await markHelpful(users[who], posts[postKey].id);

  return { removedPreviousUsers: removed, users: USERS.length, posts: POSTS.length, comments, helpfulVotes: HELPFUL.length };
}
