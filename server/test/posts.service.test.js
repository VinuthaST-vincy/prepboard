// The post service's rules (who may edit, delete, see) tested with the Post model swapped for fakes,
// so no database is needed. The real-database behaviour is covered by posts.flow.test.js.
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { Post } = await import('../src/models/Post.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const { HelpfulVote } = await import('../src/models/HelpfulVote.js');
const { Bookmark } = await import('../src/models/Bookmark.js');
const { Company } = await import('../src/models/Company.js');
const { Notification } = await import('../src/models/Notification.js');
const svc = await import('../src/services/post.service.js');

const asha = { _id: 'u-asha', id: 'u-asha', email: 'asha@rvce.edu.in', role: 'student' };
const ravi = { _id: 'u-ravi', id: 'u-ravi', email: 'ravi@rvce.edu.in', role: 'student' };
const mod = { _id: 'u-mod', id: 'u-mod', email: 'spc@rvce.edu.in', role: 'moderator' };
const ctx = { ip: '1.2.3.4', userAgent: 'test' };

const author = { _id: 'u-asha', name: 'Asha Rao', email: 'asha@rvce.edu.in', batch: 2027 };
const leanPost = (over = {}) => ({
  _id: 'p1', author, company: 'TCS', companySlug: 'tcs', role: 'SDE', outcome: 'selected', difficulty: 'easy', drive: 'on_campus', year: 2026,
  summary: 'summary', topics: [], isAnonymous: false, status: 'published', rounds: [], createdAt: new Date(), ...over,
});

let docs; // id -> mutable fake document returned by `await Post.findById(id)`
let leans; // id -> lean document returned by `Post.findById(id).populate().lean()`
let auditCalls;
let findCall;
let votes; // rows HelpfulVote.find returns (the viewer's own votes)
let marks; // rows Bookmark.find returns (the viewer's own bookmarks)
let flagFilters;
let notified;

beforeEach(() => {
  docs = {};
  leans = {};
  auditCalls = [];
  findCall = undefined;
  votes = [];
  marks = [];
  flagFilters = {};
  notified = [];

  mock.method(Post, 'findById', (id) => {
    const q = {
      populate: () => q,
      lean: async () => leans[id] ?? null,
      then: (res, rej) => Promise.resolve(docs[id] ?? null).then(res, rej),
    };
    return q;
  });
  mock.method(Post, 'create', async (data) => {
    docs.created = data;
    leans.created = leanPost({ _id: 'created', author, ...data, author });
    return { _id: 'created' };
  });
  mock.method(Post, 'find', (filter) => {
    findCall = { filter, calls: [] };
    const q = {};
    for (const name of ['select', 'sort', 'skip', 'limit', 'populate']) {
      q[name] = (...args) => {
        findCall.calls.push([name, ...args]);
        return q;
      };
    }
    q.lean = async () => [leanPost({ _id: 'a' }), leanPost({ _id: 'b', isAnonymous: true })];
    return q;
  });
  mock.method(Post, 'countDocuments', async () => 45);
  const rows = (name, getRows) => (filter) => {
    flagFilters[name] = filter;
    const q = { select: () => q, lean: async () => getRows() };
    return q;
  };
  mock.method(HelpfulVote, 'find', rows('votes', () => votes));
  mock.method(Bookmark, 'find', rows('marks', () => marks));
  mock.method(Notification, 'insertMany', async (entries) => void notified.push(...entries));
  mock.method(AuditLog, 'create', async (entry) => void auditCalls.push(entry));
});
afterEach(() => mock.restoreAll());

const fakeDoc = (over = {}) => ({
  _id: 'p1', author: 'u-asha', status: 'published', saved: false, setCalls: [],
  set(changes) { this.setCalls.push(changes); Object.assign(this, changes); },
  async save() { this.saved = true; },
  ...over,
});

describe('createPost', () => {
  test('the author is always the logged-in user', async () => {
    leans.created = leanPost({ _id: 'created' });
    const out = await svc.createPost(asha, { company: 'TCS', author: 'u-someone-else' });
    assert.equal(docs.created.author, 'u-asha');
    assert.equal(out.isMine, true);
  });
});

describe('listPosts', () => {
  test('builds the query, hides long text, paginates and anonymises', async () => {
    const out = await svc.listPosts(ravi, { outcome: 'selected', page: 2, limit: 20 });
    assert.deepEqual(findCall.filter, { status: 'published', outcome: 'selected' });
    const call = (name) => findCall.calls.find((c) => c[0] === name);
    assert.equal(call('skip')[1], 20);
    assert.equal(call('limit')[1], 20);
    assert.match(call('select')[1], /-rounds\.questions/);
    assert.equal(out.total, 45);
    assert.equal(out.hasNext, true); // 20 + 2 returned < 45
    assert.equal(out.items.length, 2);
    assert.equal(out.items[1].author, null); // the anonymous one
  });
  test('"my posts" adds the viewer id as the author filter, nothing else can', async () => {
    await svc.listMyPosts(asha, { page: 1, limit: 20 });
    assert.equal(findCall.filter.author, 'u-asha');
  });
});

describe('getPost', () => {
  test('missing -> 404', async () => {
    await assert.rejects(svc.getPost(ravi, 'nope'), { statusCode: 404 });
  });
  test('removed posts are 404 for students (even the author) but visible to moderators', async () => {
    leans.p1 = leanPost({ status: 'removed' });
    await assert.rejects(svc.getPost(ravi, 'p1'), { statusCode: 404 });
    await assert.rejects(svc.getPost(asha, 'p1'), { statusCode: 404 });
    const out = await svc.getPost(mod, 'p1');
    assert.equal(out.status, 'removed');
  });
});

describe('updatePost', () => {
  test('author edit: applies changes, stamps editedAt, saves', async () => {
    docs.p1 = fakeDoc();
    leans.p1 = leanPost({ role: 'Lead' });
    const out = await svc.updatePost(asha, 'p1', { role: 'Lead' });
    assert.deepEqual(docs.p1.setCalls, [{ role: 'Lead' }]);
    assert.ok(docs.p1.editedAt instanceof Date);
    assert.equal(docs.p1.saved, true);
    assert.equal(out.role, 'Lead');
  });
  test('editing rounds keeps the ids of rounds sent back with their id (so Q&A threads stay attached)', async () => {
    const R1 = 'a'.repeat(23) + '1';
    docs.p1 = fakeDoc({ rounds: [{ _id: R1 }] });
    leans.p1 = leanPost();
    await svc.updatePost(asha, 'p1', { rounds: [{ id: R1, type: 'technical' }, { type: 'hr' }] });
    const [kept, added] = docs.p1.setCalls[0].rounds;
    assert.equal(kept._id, R1);
    assert.equal('id' in kept, false);
    assert.equal(added._id, undefined); // brand-new round gets a fresh id from Mongoose
  });
  test('an edit without rounds does not touch the rounds', async () => {
    docs.p1 = fakeDoc({ rounds: [{ _id: 'x' }] });
    leans.p1 = leanPost();
    await svc.updatePost(asha, 'p1', { role: 'Lead' });
    assert.deepEqual(docs.p1.setCalls, [{ role: 'Lead' }]);
  });
  test('another student -> 403 and nothing is saved', async () => {
    docs.p1 = fakeDoc();
    await assert.rejects(svc.updatePost(ravi, 'p1', { role: 'Hacked' }), { statusCode: 403 });
    assert.equal(docs.p1.saved, false);
    assert.deepEqual(docs.p1.setCalls, []);
  });
  test('a moderator cannot edit someone else\'s post either', async () => {
    docs.p1 = fakeDoc();
    await assert.rejects(svc.updatePost(mod, 'p1', { role: 'Edited' }), { statusCode: 403 });
    assert.equal(docs.p1.saved, false);
  });
  test('missing or removed -> 404 (checked before ownership, so it reveals nothing)', async () => {
    await assert.rejects(svc.updatePost(asha, 'nope', { role: 'x' }), { statusCode: 404 });
    docs.p1 = fakeDoc({ status: 'removed' });
    await assert.rejects(svc.updatePost(asha, 'p1', { role: 'x' }), { statusCode: 404 });
    assert.equal(docs.p1.saved, false);
  });
});

describe('removePost', () => {
  test('author: soft delete + audit "post_deleted"', async () => {
    docs.p1 = fakeDoc();
    await svc.removePost(asha, 'p1', ctx);
    assert.equal(docs.p1.status, 'removed');
    assert.equal(docs.p1.removedBy, 'u-asha');
    assert.ok(docs.p1.removedAt instanceof Date);
    assert.equal(docs.p1.saved, true);
    assert.equal(auditCalls.length, 1);
    assert.equal(auditCalls[0].action, 'post_deleted');
    assert.equal(auditCalls[0].meta.postId, 'p1');
  });
  test('moderator on someone else\'s post: soft delete + audit "post_removed_by_staff"', async () => {
    docs.p1 = fakeDoc();
    await svc.removePost(mod, 'p1', ctx);
    assert.equal(docs.p1.status, 'removed');
    assert.equal(docs.p1.removedBy, 'u-mod');
    assert.equal(auditCalls[0].action, 'post_removed_by_staff');
    assert.equal(auditCalls[0].actor, 'u-mod');
  });
  test('a moderator removal tells the author, without saying who; the author\'s own deletion tells nobody', async () => {
    docs.p1 = fakeDoc({ company: 'TCS' });
    await svc.removePost(mod, 'p1', ctx);
    assert.deepEqual(notified, [{ recipient: 'u-asha', type: 'post_removed', post: 'p1', comment: null, company: 'TCS' }]);
    assert.equal(JSON.stringify(notified).includes('u-mod'), false);

    notified.length = 0;
    docs.p1 = fakeDoc({ company: 'TCS' });
    await svc.removePost(asha, 'p1', ctx);
    assert.deepEqual(notified, []);
  });
  test('a failed removal (not yours) notifies nobody', async () => {
    docs.p1 = fakeDoc();
    await assert.rejects(svc.removePost(ravi, 'p1', ctx), { statusCode: 403 });
    assert.deepEqual(notified, []);
  });
  test('another student -> 403, post untouched, nothing audited', async () => {
    docs.p1 = fakeDoc();
    await assert.rejects(svc.removePost(ravi, 'p1', ctx), { statusCode: 403 });
    assert.equal(docs.p1.status, 'published');
    assert.equal(docs.p1.saved, false);
    assert.equal(auditCalls.length, 0);
  });
  test('missing or already removed -> 404', async () => {
    await assert.rejects(svc.removePost(asha, 'nope', ctx), { statusCode: 404 });
    docs.p1 = fakeDoc({ status: 'removed' });
    await assert.rejects(svc.removePost(asha, 'p1', ctx), { statusCode: 404 });
  });
});

describe('viewer flags on posts (isHelpful, isBookmarked, myBookmarks)', () => {
  test('the feed marks the viewer\'s own votes and bookmarks, using only their own rows', async () => {
    mock.method(Post, 'find', () => {
      const q = { select: () => q, sort: () => q, skip: () => q, limit: () => q, populate: () => q, lean: async () => [leanPost({ _id: 'p1' }), leanPost({ _id: 'p2' })] };
      return q;
    });
    votes = [{ post: 'p2' }];
    marks = [{ _id: 'b1', post: 'p1', folder: null }];
    const out = await svc.listPosts(asha, { page: 1, limit: 20 });
    assert.deepEqual(out.items.map((p) => [p.id, p.isHelpful, p.isBookmarked]), [['p1', false, true], ['p2', true, false]]);
    assert.equal(out.items[0].myBookmarks, undefined); // cards stay compact
    assert.equal(flagFilters.votes.user, 'u-asha'); // only the viewer's rows are ever read
    assert.equal(flagFilters.marks.owner, 'u-asha');
    assert.deepEqual(flagFilters.votes.post.$in, ['p1', 'p2']);
  });
  test('the post page also lists which folders it is saved in', async () => {
    leans.p1 = leanPost();
    marks = [{ _id: 'b1', post: 'p1', folder: 'f1' }, { _id: 'b2', post: 'p1', folder: null }];
    const out = await svc.getPost(ravi, 'p1');
    assert.equal(out.isBookmarked, true);
    assert.equal(out.isHelpful, false);
    assert.deepEqual(out.myBookmarks, [{ id: 'b1', folderId: 'f1' }, { id: 'b2', folderId: null }]);
  });
  test('an empty page makes no extra queries', async () => {
    mock.method(Post, 'find', () => {
      const q = { select: () => q, sort: () => q, skip: () => q, limit: () => q, populate: () => q, lean: async () => [] };
      return q;
    });
    await svc.listPosts(asha, { page: 1, limit: 20 });
    assert.deepEqual(flagFilters, {});
  });
});

describe('feed company filter and merged hubs', () => {
  const hubQuery = (record) => {
    const q = { lean: async () => record, then: (res, rej) => Promise.resolve(record).then(res, rej) };
    return q;
  };
  test('a company filter matches every variant merged into the same hub', async () => {
    mock.method(Company, 'findOne', () => hubQuery({ slug: 'tcs', aliasSlugs: ['tcs-digital'] }));
    await svc.listPosts(asha, { company: 'TCS Digital', page: 1, limit: 20 });
    assert.deepEqual(findCall.filter.companySlug, { $in: ['tcs', 'tcs-digital'] });
  });
  test('with no merge record the filter is just the company\'s own slug', async () => {
    mock.method(Company, 'findOne', () => hubQuery(null));
    await svc.listPosts(asha, { company: 'L&T Infotech', page: 1, limit: 20 });
    assert.equal(findCall.filter.companySlug, 'l-and-t-infotech');
  });
  test('no company filter: no hub lookup at all', async () => {
    mock.method(Company, 'findOne', () => { throw new Error('must not be called'); });
    await svc.listPosts(asha, { page: 1, limit: 20 });
    assert.equal('companySlug' in findCall.filter, false);
  });
});
