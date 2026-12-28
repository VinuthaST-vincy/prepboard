// Comment tests that need NO database: validation, the presenter's anonymity and badge rules,
// round-id preservation on edit, the edit window and the Comment model's own rules.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const mongoose = (await import('mongoose')).default;
const { createCommentSchema, updateCommentSchema, commentListQuerySchema } = await import('../src/validators/comment.validators.js');
const { updatePostSchema } = await import('../src/validators/post.validators.js');
const { presentComment } = await import('../src/utils/commentPresenter.js');
const { reuseRoundIds } = await import('../src/utils/postRounds.js');
const { isWithinEditWindow } = await import('../src/services/comment.service.js');
const { Comment, COMMENT_LIMITS } = await import('../src/models/Comment.js');

const ID1 = '665f1c2e8f1b2a0012345678';
const ID2 = '665f1c2e8f1b2a0012345679';

describe('comment validation', () => {
  test('accepts a question on a round, a post-level question and a reply; cleans the text', () => {
    assert.equal(createCommentSchema.parse({ body: '  How hard was the DP question?  ', roundId: ID1 }).body, 'How hard was the DP question?');
    assert.deepEqual(createCommentSchema.parse({ body: 'Any tips for HR?' }), { body: 'Any tips for HR?' });
    assert.equal(createCommentSchema.safeParse({ body: 'Thanks, that helps!', parentId: ID1 }).success, true);
    assert.equal(createCommentSchema.safeParse({ body: 'Asked anonymously', isAnonymous: true }).success, true);
  });
  test('server-controlled fields can never be sent', () => {
    for (const extra of [{ byPostAuthor: true }, { status: 'removed' }, { author: ID1 }, { post: ID1 }, { parent: ID1 }, { removedBy: ID1 }, { _id: ID1 }, { isPostAuthor: true }]) {
      assert.equal(createCommentSchema.safeParse({ body: 'A valid comment', ...extra }).success, false, JSON.stringify(extra));
    }
  });
  test('body length counts cleaned text; control characters are stripped', () => {
    assert.equal(createCommentSchema.safeParse({ body: 'x' }).success, false);
    assert.equal(createCommentSchema.safeParse({ body: ' x ' }).success, false);
    assert.equal(createCommentSchema.safeParse({ body: 'xx' }).success, true);
    assert.equal(createCommentSchema.safeParse({ body: 'x'.repeat(COMMENT_LIMITS.bodyMax) }).success, true);
    assert.equal(createCommentSchema.safeParse({ body: 'x'.repeat(COMMENT_LIMITS.bodyMax + 1) }).success, false);
    assert.equal(createCommentSchema.parse({ body: 'ab\u0000c‮d' }).body, 'abcd');
  });
  test('ids must be well formed; isAnonymous must be a boolean; operators are rejected', () => {
    assert.equal(createCommentSchema.safeParse({ body: 'valid text', roundId: 'nope' }).success, false);
    assert.equal(createCommentSchema.safeParse({ body: 'valid text', parentId: '123' }).success, false);
    assert.equal(createCommentSchema.safeParse({ body: 'valid text', isAnonymous: 'yes' }).success, false);
    assert.equal(createCommentSchema.safeParse({ body: { $gt: '' } }).success, false);
    assert.equal(createCommentSchema.safeParse({ body: 'valid text', roundId: { $ne: null } }).success, false);
  });
  test('a reply cannot also name a round', () => {
    const r = createCommentSchema.safeParse({ body: 'valid text', parentId: ID1, roundId: ID2 });
    assert.equal(r.success, false);
    assert.equal(r.error.issues[0].path[0], 'roundId');
  });
  test('update takes only a body', () => {
    assert.deepEqual(updateCommentSchema.parse({ body: ' new text ' }), { body: 'new text' });
    assert.equal(updateCommentSchema.safeParse({}).success, false);
    assert.equal(updateCommentSchema.safeParse({ body: 'valid', isAnonymous: true }).success, false);
    assert.equal(updateCommentSchema.safeParse({ body: 'valid', byPostAuthor: true }).success, false);
  });
  test('list query: defaults, limits, roundId', () => {
    assert.deepEqual(commentListQuerySchema.parse({}), { page: 1, limit: 20 });
    assert.deepEqual(commentListQuerySchema.parse({ roundId: ID1, page: '2', limit: '5' }), { roundId: ID1, page: 2, limit: 5 });
    for (const bad of [{ limit: '51' }, { limit: '0' }, { page: '0' }, { roundId: 'x' }]) {
      assert.equal(commentListQuerySchema.safeParse(bad).success, false, JSON.stringify(bad));
    }
  });
});

describe('presenter: who is shown, and the Verified Author badge', () => {
  const writer = { _id: 'u-writer', name: 'Ravi Kumar', email: 'ravi@rvce.edu.in', batch: 2027 };
  const comment = (over = {}) => ({
    _id: 'c1', post: 'p1', roundId: 'r1', parent: null, author: writer, isAnonymous: false, byPostAuthor: false,
    body: 'How hard was the DP question?', status: 'published', createdAt: new Date(), ...over,
  });
  const post = (over = {}) => ({ _id: 'p1', isAnonymous: false, rounds: [{ _id: 'r1' }], ...over });
  const student = { _id: 'u-other', role: 'student' };
  const postAuthor = { _id: 'u-postauthor', role: 'student' };
  const moderator = { _id: 'u-mod', role: 'moderator' };

  test('ordinary comment: name shown, no email, no badge', () => {
    const out = presentComment(comment(), { post: post(), viewer: student });
    assert.equal(out.author.name, 'Ravi Kumar');
    assert.equal(out.isPostAuthor, false);
    assert.equal(out.isMine, false);
    assert.equal(JSON.stringify(out).includes('ravi@rvce.edu.in'), false);
    assert.equal(out.authorForModeration, undefined);
  });
  test('the post author\'s comment on a public post: name AND the badge', () => {
    const out = presentComment(comment({ byPostAuthor: true }), { post: post(), viewer: student });
    assert.equal(out.isPostAuthor, true);
    assert.equal(out.author.name, 'Ravi Kumar');
  });
  test('an anonymous comment is hidden from everyone but its writer\'s own isMine flag and moderators', () => {
    const c = comment({ isAnonymous: true });
    for (const viewer of [student, postAuthor]) {
      const out = presentComment(c, { post: post(), viewer });
      assert.equal(out.author, null);
      assert.equal(out.isAnonymous, true);
      assert.equal(out.isMine, false);
      assert.equal(/Ravi|ravi@|u-writer/.test(JSON.stringify(out)), false);
    }
    const own = presentComment(c, { post: post(), viewer: { _id: 'u-writer', role: 'student' } });
    assert.equal(own.isMine, true);
    assert.equal(own.author, null);
    const staff = presentComment(c, { post: post(), viewer: moderator });
    assert.equal(staff.author, null);
    assert.equal(staff.authorForModeration.email, 'ravi@rvce.edu.in');
  });
  test('ANONYMOUS POST: the author replying shows the badge but NOT their name', () => {
    const out = presentComment(comment({ byPostAuthor: true }), { post: post({ isAnonymous: true }), viewer: student });
    assert.equal(out.isPostAuthor, true);
    assert.equal(out.author, null);
    assert.equal(/Ravi|ravi@|u-writer/.test(JSON.stringify(out)), false);
  });
  test('anonymous post: other people\'s comments keep their normal visibility', () => {
    const out = presentComment(comment(), { post: post({ isAnonymous: true }), viewer: student });
    assert.equal(out.author.name, 'Ravi Kumar');
    assert.equal(out.isPostAuthor, false);
  });
  test('if the post later becomes anonymous, the author\'s older replies are hidden too', () => {
    const c = comment({ byPostAuthor: true });
    assert.equal(presentComment(c, { post: post({ isAnonymous: false }), viewer: student }).author.name, 'Ravi Kumar');
    assert.equal(presentComment(c, { post: post({ isAnonymous: true }), viewer: student }).author, null);
  });
  test('NO COMBINATION leaks a hidden writer to a non-moderator', () => {
    const viewers = [student, postAuthor, { _id: 'u-writer', role: 'student' }];
    for (const isAnonymous of [true, false]) for (const byPostAuthor of [true, false]) for (const postAnon of [true, false]) {
      const hidden = isAnonymous || (byPostAuthor && postAnon);
      for (const viewer of viewers) {
        const out = presentComment(comment({ isAnonymous, byPostAuthor }), { post: post({ isAnonymous: postAnon }), viewer });
        const json = JSON.stringify(out);
        if (hidden) {
          assert.equal(out.author, null, `author shown: anon=${isAnonymous} byPA=${byPostAuthor} postAnon=${postAnon}`);
          assert.equal(/Ravi|ravi@|u-writer/.test(json), false, 'writer details leaked');
        } else {
          assert.equal(out.author.name, 'Ravi Kumar');
        }
        assert.equal(json.includes('ravi@rvce.edu.in'), false, 'email must never reach non-moderators');
      }
      assert.ok(presentComment(comment({ isAnonymous, byPostAuthor }), { post: post({ isAnonymous: postAnon }), viewer: moderator }).authorForModeration);
    }
  });
  test('an unpopulated or deleted writer never leaks and never crashes', () => {
    assert.equal(presentComment(comment({ author: 'u-writer' }), { post: post(), viewer: student }).author, null);
    assert.equal(presentComment(comment({ author: null }), { post: post(), viewer: student }).author, null);
  });
  test('internal fields never appear', () => {
    const json = JSON.stringify(presentComment(comment({ removedBy: 'x', __v: 2, status: 'published', removedAt: new Date() }), { post: post(), viewer: student }));
    for (const key of ['removedBy', '__v', 'removedAt', 'byPostAuthor', '"status"', '"_id"']) assert.equal(json.includes(key), false, key);
  });
  test('roundMissing tells the client when a comment\'s round was removed by an edit', () => {
    assert.equal(presentComment(comment({ roundId: 'r1' }), { post: post(), viewer: student }).roundMissing, false);
    assert.equal(presentComment(comment({ roundId: 'r-gone' }), { post: post(), viewer: student }).roundMissing, true);
    assert.equal(presentComment(comment({ roundId: null }), { post: post(), viewer: student }).roundMissing, undefined);
  });
  test('ids are exposed as strings, replies point at their parent', () => {
    const out = presentComment(comment({ parent: 'c0' }), { post: post(), viewer: student });
    assert.deepEqual([out.id, out.postId, out.roundId, out.parentId], ['c1', 'p1', 'r1', 'c0']);
  });
});

describe('round ids survive an edit', () => {
  const existing = [{ _id: ID1 }, { _id: ID2 }];

  test('a round sent back with its id keeps it; the id field itself is removed', () => {
    const out = reuseRoundIds(existing, [{ id: ID2, type: 'hr' }, { id: ID1, type: 'technical' }]);
    assert.deepEqual(out, [{ _id: ID2, type: 'hr' }, { _id: ID1, type: 'technical' }]);
  });
  test('matching ignores letter case', () => {
    assert.equal(reuseRoundIds(existing, [{ id: ID1.toUpperCase(), type: 'hr' }])[0]._id, ID1);
  });
  test('rounds without an id, or with an unknown id, are new rounds', () => {
    const out = reuseRoundIds(existing, [{ type: 'hr' }, { id: '000000000000000000000000', type: 'coding' }]);
    assert.equal(out[0]._id, undefined);
    assert.equal(out[1]._id, undefined);
    assert.equal('id' in out[1], false);
  });
  test('two incoming rounds cannot both claim the same existing round', () => {
    const out = reuseRoundIds(existing, [{ id: ID1, type: 'hr' }, { id: ID1, type: 'technical' }]);
    assert.equal(out[0]._id, ID1);
    assert.equal(out[1]._id, undefined);
  });
  test('works when there were no rounds, and does not change its input', () => {
    assert.deepEqual(reuseRoundIds([], [{ id: ID1, type: 'hr' }]), [{ type: 'hr' }]);
    const input = [{ id: ID1, type: 'hr' }];
    reuseRoundIds(existing, input);
    assert.deepEqual(input, [{ id: ID1, type: 'hr' }]);
  });
  test('the edit schema accepts ids; a malformed id is rejected', () => {
    const round = { type: 'hr', description: 'A proper description.' };
    assert.equal(updatePostSchema.safeParse({ rounds: [{ ...round, id: ID1 }] }).success, true);
    assert.equal(updatePostSchema.safeParse({ rounds: [{ ...round, id: 'nope' }] }).success, false);
  });
});

describe('edit window', () => {
  const at = (msAgo) => ({ createdAt: new Date(Date.now() - msAgo) });
  test('open for 15 minutes, closed after', () => {
    assert.equal(isWithinEditWindow(at(0)), true);
    assert.equal(isWithinEditWindow(at(10 * 60 * 1000)), true);
    assert.equal(isWithinEditWindow(at(COMMENT_LIMITS.editWindowMs)), true);
    assert.equal(isWithinEditWindow(at(COMMENT_LIMITS.editWindowMs + 1000)), false);
    assert.equal(isWithinEditWindow(at(24 * 60 * 60 * 1000)), false);
  });
});

describe('Comment model (no database)', () => {
  const base = () => ({ post: new mongoose.Types.ObjectId(), author: new mongoose.Types.ObjectId(), body: 'A valid question?' });

  test('defaults', async () => {
    const doc = new Comment(base());
    await doc.validate();
    assert.equal(doc.status, 'published');
    assert.equal(doc.parent, null);
    assert.equal(doc.roundId, null);
    assert.equal(doc.byPostAuthor, false);
    assert.equal(doc.isAnonymous, false);
  });
  test('requires post, author and a body of 2 to 2000 characters', async () => {
    await assert.rejects(new Comment({ ...base(), post: undefined }).validate());
    await assert.rejects(new Comment({ ...base(), author: undefined }).validate());
    await assert.rejects(new Comment({ ...base(), body: 'x' }).validate());
    await assert.rejects(new Comment({ ...base(), body: 'x'.repeat(2001) }).validate());
    await assert.rejects(new Comment({ ...base(), status: 'hidden' }).validate());
  });
});
