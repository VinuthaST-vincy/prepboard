// Folder, bookmark and helpful-vote rules tested with the models swapped for fakes (no database).
// Real-database behaviour (unique indexes, upserts, races) is covered by library.flow.test.js.
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { Post } = await import('../src/models/Post.js');
const { Folder } = await import('../src/models/Folder.js');
const { Bookmark } = await import('../src/models/Bookmark.js');
const { HelpfulVote } = await import('../src/models/HelpfulVote.js');
const folders = await import('../src/services/folder.service.js');
const bookmarks = await import('../src/services/bookmark.service.js');
const helpful = await import('../src/services/helpful.service.js');
const { LIBRARY_LIMITS: L } = await import('../src/utils/libraryLimits.js');

const asha = { _id: 'u-asha', id: 'u-asha', email: 'asha@rvce.edu.in', role: 'student' }; // owns post p1
const ravi = { _id: 'u-ravi', id: 'u-ravi', email: 'ravi@rvce.edu.in', role: 'student' };

// A query object that can be awaited, or chained with select/sort/skip/limit/populate/lean.
const query = (value) => {
  const q = { then: (res, rej) => Promise.resolve(value).then(res, rej), lean: async () => value };
  for (const name of ['select', 'sort', 'skip', 'limit', 'populate']) q[name] = () => q;
  return q;
};

const author = { _id: 'u-asha', name: 'Asha Rao', email: 'asha@rvce.edu.in', batch: 2027 };
const leanPost = (over = {}) => ({
  _id: 'p1', author, company: 'TCS', companySlug: 'tcs', role: 'SDE', outcome: 'selected', difficulty: 'easy', drive: 'on_campus', year: 2026,
  summary: 'summary', topics: [], isAnonymous: false, status: 'published', rounds: [], createdAt: new Date(), ...over,
});

let postsById; // id -> {author, status} for findById().select().lean()
let calls; // recorded filters / updates, keyed by name
let folderFindOne; // queue of results for Folder.findOne
let bookmarkFindOne; // queue of results for Bookmark.findOne
let created;
let createError;

beforeEach(() => {
  postsById = { p1: { _id: 'p1', author: 'u-asha', status: 'published', helpfulCount: 4 } };
  calls = { folderFindOne: [], bookmarkFindOne: [], postUpdates: [], updateMany: [], deleteMany: [], bookmarkDelete: [], folderDelete: [], voteUpsert: [], voteDelete: [] };
  folderFindOne = [];
  bookmarkFindOne = [];
  created = undefined;
  createError = undefined;

  mock.method(Post, 'findById', (id) => query(postsById[id] ?? null));
  mock.method(Post, 'updateOne', async (filter, update) => void calls.postUpdates.push({ filter, update }));
  mock.method(Folder, 'findOne', (filter) => {
    calls.folderFindOne.push(filter);
    return query(folderFindOne.length ? folderFindOne.shift() : null);
  });
  mock.method(Folder, 'deleteOne', async (filter) => void calls.folderDelete.push(filter));
  mock.method(Bookmark, 'findOne', (filter) => {
    calls.bookmarkFindOne.push(filter);
    return query(bookmarkFindOne.length ? bookmarkFindOne.shift() : null);
  });
  mock.method(Bookmark, 'updateMany', async (filter, update) => void calls.updateMany.push({ filter, update }));
  mock.method(Bookmark, 'deleteMany', async (filter) => void calls.deleteMany.push(filter));
  mock.method(Bookmark, 'deleteOne', async (filter) => {
    calls.bookmarkDelete.push(filter);
    return { deletedCount: calls.deleteResult ?? 1 };
  });
  mock.method(Bookmark, 'create', async (data) => {
    if (createError) throw createError;
    created = data;
    return { _id: 'b-new', createdAt: new Date(), ...data };
  });
  mock.method(HelpfulVote, 'find', () => query([]));
  mock.method(Bookmark, 'find', () => query([]));
});
afterEach(() => mock.restoreAll());

const dupKey = () => Object.assign(new Error('E11000'), { code: 11000 });
const fakeFolder = (over = {}) => ({
  _id: 'f1', owner: 'u-ravi', name: 'Old', description: '', createdAt: new Date(), saved: false, setCalls: [], saveError: undefined,
  set(c) { this.setCalls.push(c); Object.assign(this, c); },
  async save() { if (this.saveError) throw this.saveError; this.saved = true; },
  ...over,
});
const fakeBookmark = (over = {}) => ({
  _id: 'b1', owner: 'u-ravi', post: 'p1', folder: null, note: '', createdAt: new Date(), saved: false, saveError: undefined,
  async save() { if (this.saveError) throw this.saveError; this.saved = true; },
  ...over,
});

describe('folders', () => {
  test('listFolders: counts per folder and Unsorted, only the viewer\'s rows', async () => {
    let folderFilter;
    let markFilter;
    mock.method(Folder, 'find', (f) => ((folderFilter = f), query([{ _id: 'f1', name: 'DBMS', description: '', createdAt: 1 }, { _id: 'f2', name: 'TCS', description: 'x', createdAt: 2 }])));
    mock.method(Bookmark, 'find', (f) => ((markFilter = f), query([{ folder: 'f1' }, { folder: 'f1' }, { folder: null }, { folder: null }, { folder: null }])));
    const out = await folders.listFolders(ravi);
    assert.deepEqual(folderFilter, { owner: 'u-ravi' });
    assert.deepEqual(markFilter, { owner: 'u-ravi' });
    assert.deepEqual(out.items.map((f) => [f.name, f.bookmarkCount]), [['DBMS', 2], ['TCS', 0]]);
    assert.equal(out.unsortedCount, 3);
  });

  test('createFolder: the owner is the session user, whatever the input says', async () => {
    mock.method(Folder, 'countDocuments', async () => 0);
    let data;
    mock.method(Folder, 'create', async (d) => ((data = d), { _id: 'f9', createdAt: new Date(), ...d }));
    const out = await folders.createFolder(ravi, { name: 'Revise Before TCS', owner: 'u-evil' });
    assert.equal(data.owner, 'u-ravi');
    assert.equal(out.name, 'Revise Before TCS');
    assert.equal(out.bookmarkCount, 0);
  });
  test('createFolder: at the limit -> 409 FOLDER_LIMIT; duplicate name -> 409 FOLDER_EXISTS', async () => {
    mock.method(Folder, 'countDocuments', async () => L.maxFolders);
    await assert.rejects(folders.createFolder(ravi, { name: 'One more' }), { statusCode: 409, code: 'FOLDER_LIMIT' });
    mock.restoreAll();
    mock.method(Folder, 'countDocuments', async () => 3);
    mock.method(Folder, 'create', async () => { throw dupKey(); });
    await assert.rejects(folders.createFolder(ravi, { name: 'Dup' }), { statusCode: 409, code: 'FOLDER_EXISTS' });
    mock.restoreAll();
    mock.method(Folder, 'countDocuments', async () => 3);
    mock.method(Folder, 'create', async () => { throw new Error('boom'); });
    await assert.rejects(folders.createFolder(ravi, { name: 'x1' }), { message: 'boom' }); // other errors are not disguised
  });

  test('updateFolder: owner only (another student\'s folder is simply "not found")', async () => {
    await assert.rejects(folders.updateFolder(asha, 'f1', { name: 'Hacked' }), { statusCode: 404 });
    assert.deepEqual(calls.folderFindOne[0], { _id: 'f1', owner: 'u-asha' }); // the owner is part of the query itself
  });
  test('updateFolder: applies the change, saves, reports the count; duplicate name -> 409', async () => {
    const doc = fakeFolder();
    folderFindOne.push(doc);
    mock.method(Bookmark, 'countDocuments', async () => 7);
    const out = await folders.updateFolder(ravi, 'f1', { name: 'Renamed' });
    assert.deepEqual(doc.setCalls, [{ name: 'Renamed' }]);
    assert.equal(doc.saved, true);
    assert.equal(out.bookmarkCount, 7);

    const clash = fakeFolder({ saveError: dupKey() });
    folderFindOne.push(clash);
    await assert.rejects(folders.updateFolder(ravi, 'f1', { name: 'Taken' }), { statusCode: 409, code: 'FOLDER_EXISTS' });
  });

  test('deleteFolder: owner only; nothing deleted for someone else', async () => {
    await assert.rejects(folders.deleteFolder(asha, 'f1'), { statusCode: 404 });
    assert.equal(calls.folderDelete.length, 0);
    assert.equal(calls.updateMany.length, 0);
  });
  test('deleteFolder: saved posts MOVE to Unsorted; a post already in Unsorted is merged, not duplicated', async () => {
    folderFindOne.push(fakeFolder());
    let step = 0;
    mock.method(Bookmark, 'find', (filter) => {
      step += 1;
      if (step === 1) {
        assert.deepEqual(filter, { owner: 'u-ravi', folder: 'f1' });
        return query([{ _id: 'b1', post: 'p1' }, { _id: 'b2', post: 'p2' }, { _id: 'b3', post: 'p3' }]);
      }
      assert.equal(filter.folder, null);
      assert.deepEqual(filter.post.$in, ['p1', 'p2', 'p3']);
      return query([{ post: 'p2' }]); // p2 is already Unsorted
    });
    const out = await folders.deleteFolder(ravi, 'f1');
    assert.deepEqual(out, { movedToUnsorted: 2, mergedDuplicates: 1 });
    assert.deepEqual(calls.updateMany[0].filter._id.$in, ['b1', 'b3']);
    assert.deepEqual(calls.updateMany[0].update, { $set: { folder: null } });
    assert.deepEqual(calls.deleteMany[0]._id.$in, ['b2']);
    assert.deepEqual(calls.folderDelete[0], { _id: 'f1' });
  });
  test('deleteFolder: an empty folder is just deleted', async () => {
    folderFindOne.push(fakeFolder());
    const out = await folders.deleteFolder(ravi, 'f1');
    assert.deepEqual(out, { movedToUnsorted: 0, mergedDuplicates: 0 });
    assert.equal(calls.updateMany.length + calls.deleteMany.length, 0);
    assert.equal(calls.folderDelete.length, 1);
  });
});

describe('saveBookmark', () => {
  test('missing or removed post -> 404', async () => {
    await assert.rejects(bookmarks.saveBookmark(ravi, 'nope', {}), { statusCode: 404 });
    postsById.p1.status = 'removed';
    await assert.rejects(bookmarks.saveBookmark(ravi, 'p1', {}), { statusCode: 404 });
    assert.equal(created, undefined);
  });
  test('a folder that is not the viewer\'s -> 404 (looked up WITH the owner)', async () => {
    await assert.rejects(bookmarks.saveBookmark(ravi, 'p1', { folderId: 'f-other' }), { statusCode: 404 });
    assert.deepEqual(calls.folderFindOne[0], { _id: 'f-other', owner: 'u-ravi' });
    assert.equal(created, undefined);
  });
  test('saves into Unsorted by default; owner comes from the session; created = true', async () => {
    mock.method(Bookmark, 'countDocuments', async () => 0);
    const out = await bookmarks.saveBookmark(ravi, 'p1', {});
    assert.equal(out.created, true);
    assert.deepEqual(created, { owner: 'u-ravi', post: 'p1', folder: null, note: '' });
    assert.deepEqual(calls.bookmarkFindOne[0], { owner: 'u-ravi', post: 'p1', folder: null });
  });
  test('saves into one of the viewer\'s folders, with a note', async () => {
    mock.method(Bookmark, 'countDocuments', async () => 0);
    folderFindOne.push({ _id: 'f1' });
    const out = await bookmarks.saveBookmark(ravi, 'p1', { folderId: 'f1', note: 'Revise joins' });
    assert.equal(created.folder, 'f1');
    assert.equal(out.bookmark.note, 'Revise joins');
  });
  test('saving again is idempotent: no second row; a new note replaces the old', async () => {
    const existing = fakeBookmark({ note: 'old' });
    bookmarkFindOne.push(existing);
    const out = await bookmarks.saveBookmark(ravi, 'p1', { note: 'new' });
    assert.equal(out.created, false);
    assert.equal(created, undefined);
    assert.equal(existing.note, 'new');
    assert.equal(existing.saved, true);

    const again = fakeBookmark({ note: 'keep me' });
    bookmarkFindOne.push(again);
    await bookmarks.saveBookmark(ravi, 'p1', {}); // no note sent: the note is untouched
    assert.equal(again.note, 'keep me');
    assert.equal(again.saved, false);
  });
  test('at the limit -> 409 BOOKMARK_LIMIT', async () => {
    mock.method(Bookmark, 'countDocuments', async () => L.maxBookmarks);
    await assert.rejects(bookmarks.saveBookmark(ravi, 'p1', {}), { statusCode: 409, code: 'BOOKMARK_LIMIT' });
    assert.equal(created, undefined);
  });
  test('two identical requests racing: the loser reports the winner\'s bookmark instead of failing', async () => {
    mock.method(Bookmark, 'countDocuments', async () => 0);
    createError = dupKey();
    bookmarkFindOne.push(null, fakeBookmark({ _id: 'b-winner' })); // first lookup: nothing; after the race: the winner
    const out = await bookmarks.saveBookmark(ravi, 'p1', {});
    assert.equal(out.created, false);
    assert.equal(out.bookmark.id, 'b-winner');
  });
  test('bookmarking your own post, or an anonymous post, is allowed (it is private)', async () => {
    mock.method(Bookmark, 'countDocuments', async () => 0);
    postsById.p1.isAnonymous = true;
    assert.equal((await bookmarks.saveBookmark(asha, 'p1', {})).created, true);
  });
});

describe('updateBookmark', () => {
  test('owner only: looked up WITH the owner, 404 otherwise', async () => {
    await assert.rejects(bookmarks.updateBookmark(asha, 'b1', { note: 'Hacked' }), { statusCode: 404 });
    assert.deepEqual(calls.bookmarkFindOne[0], { _id: 'b1', owner: 'u-asha' });
  });
  test('move to another of my folders', async () => {
    const doc = fakeBookmark({ folder: null });
    bookmarkFindOne.push(doc, null); // the bookmark, then "no clash"
    folderFindOne.push({ _id: 'f2' });
    const out = await bookmarks.updateBookmark(ravi, 'b1', { folderId: 'f2' });
    assert.equal(doc.folder, 'f2');
    assert.equal(doc.saved, true);
    assert.equal(out.folderId, 'f2');
    assert.deepEqual(calls.bookmarkFindOne[1], { owner: 'u-ravi', post: 'p1', folder: 'f2', _id: { $ne: 'b1' } });
  });
  test('move to a folder that already holds this post -> 409 BOOKMARK_EXISTS, nothing changes', async () => {
    const doc = fakeBookmark({ folder: 'f1' });
    bookmarkFindOne.push(doc, { _id: 'b-other' });
    folderFindOne.push({ _id: 'f2' });
    await assert.rejects(bookmarks.updateBookmark(ravi, 'b1', { folderId: 'f2' }), { statusCode: 409, code: 'BOOKMARK_EXISTS' });
    assert.equal(doc.folder, 'f1');
    assert.equal(doc.saved, false);
  });
  test('move to a folder that is not mine -> 404', async () => {
    bookmarkFindOne.push(fakeBookmark());
    await assert.rejects(bookmarks.updateBookmark(ravi, 'b1', { folderId: 'f-other' }), { statusCode: 404 });
  });
  test('folderId null moves to Unsorted; a note-only change does no folder or clash lookups', async () => {
    const doc = fakeBookmark({ folder: 'f1' });
    bookmarkFindOne.push(doc, null);
    await bookmarks.updateBookmark(ravi, 'b1', { folderId: null });
    assert.equal(doc.folder, null);

    const noteOnly = fakeBookmark();
    bookmarkFindOne.push(noteOnly);
    const before = calls.folderFindOne.length;
    await bookmarks.updateBookmark(ravi, 'b1', { note: 'just a note' });
    assert.equal(noteOnly.note, 'just a note');
    assert.equal(calls.folderFindOne.length, before);
  });
  test('a race on the unique index at save time -> 409', async () => {
    bookmarkFindOne.push(fakeBookmark({ saveError: dupKey() }));
    await assert.rejects(bookmarks.updateBookmark(ravi, 'b1', { note: 'x1' }), { statusCode: 409 });
  });
});

describe('removeBookmark', () => {
  test('deletes only the viewer\'s own; someone else\'s is a 404', async () => {
    await bookmarks.removeBookmark(ravi, 'b1');
    assert.deepEqual(calls.bookmarkDelete[0], { _id: 'b1', owner: 'u-ravi' });
    calls.deleteResult = 0;
    await assert.rejects(bookmarks.removeBookmark(asha, 'b1'), { statusCode: 404 });
  });
});

describe('listBookmarks', () => {
  const setup = (marks, posts, total) => {
    const filters = [];
    mock.method(Bookmark, 'find', (f) => (filters.push(f), query(marks)));
    mock.method(Bookmark, 'countDocuments', async () => total);
    mock.method(Post, 'find', (f) => ((calls.postFilter = f), query(posts)));
    return filters;
  };

  test('filters: everything, one folder, or Unsorted — always scoped to the viewer', async () => {
    let filters = setup([], [], 0);
    await bookmarks.listBookmarks(ravi, {});
    assert.deepEqual(filters[0], { owner: 'u-ravi' });
    mock.restoreAll();
    filters = setup([], [], 0);
    await bookmarks.listBookmarks(ravi, { folderId: 'f1' });
    assert.deepEqual(filters[0], { owner: 'u-ravi', folder: 'f1' });
    mock.restoreAll();
    filters = setup([], [], 0);
    await bookmarks.listBookmarks(ravi, { folderId: 'unsorted' });
    assert.deepEqual(filters[0], { owner: 'u-ravi', folder: null });
  });
  test('items carry the post card; a removed post becomes a placeholder; total stays exact', async () => {
    const marks = [
      { _id: 'b1', post: 'p1', folder: 'f1', note: 'n1', createdAt: 1 },
      { _id: 'b2', post: 'p2', folder: null, note: '', createdAt: 2 },
    ];
    setup(marks, [leanPost({ _id: 'p1' })], 45); // p2 is gone (removed), so Post.find returns only p1
    const out = await bookmarks.listBookmarks(ravi, { page: 1, limit: 2 });
    assert.equal(calls.postFilter.status, 'published'); // removed posts are never fetched
    assert.equal(out.total, 45);
    assert.equal(out.hasNext, true);
    assert.equal(out.items[0].post.company, 'TCS');
    assert.equal(out.items[0].postRemoved, false);
    assert.equal(out.items[0].folderId, 'f1');
    assert.equal(out.items[1].post, null);
    assert.equal(out.items[1].postRemoved, true);
    assert.equal(out.items[1].note, '');
  });
  test('an anonymous post stays anonymous in someone\'s bookmarks', async () => {
    setup([{ _id: 'b1', post: 'p1', folder: null, createdAt: 1 }], [leanPost({ isAnonymous: true })], 1);
    const out = await bookmarks.listBookmarks(ravi, {});
    assert.equal(out.items[0].post.author, null);
    assert.equal(JSON.stringify(out).includes('Asha'), false);
  });
});

describe('helpful votes', () => {
  test('missing or removed post -> 404', async () => {
    await assert.rejects(helpful.markHelpful(ravi, 'nope'), { statusCode: 404 });
    postsById.p1.status = 'removed';
    await assert.rejects(helpful.markHelpful(ravi, 'p1'), { statusCode: 404 });
    await assert.rejects(helpful.unmarkHelpful(ravi, 'p1'), { statusCode: 404 });
  });
  test('you cannot vote for your own post', async () => {
    mock.method(HelpfulVote, 'updateOne', async () => { throw new Error('must not be reached'); });
    await assert.rejects(helpful.markHelpful(asha, 'p1'), { statusCode: 403 });
    assert.equal(calls.postUpdates.length, 0);
  });
  test('a NEW vote raises the counter by exactly one', async () => {
    mock.method(HelpfulVote, 'updateOne', async (filter, update, opts) => {
      calls.voteUpsert.push({ filter, update, opts });
      return { upsertedCount: 1 };
    });
    const out = await helpful.markHelpful(ravi, 'p1');
    assert.deepEqual(calls.voteUpsert[0].filter, { user: 'u-ravi', post: 'p1' });
    assert.equal(calls.voteUpsert[0].opts.upsert, true);
    assert.deepEqual(calls.postUpdates, [{ filter: { _id: 'p1' }, update: { $inc: { helpfulCount: 1 } } }]);
    assert.equal(out.isHelpful, true);
  });
  test('voting AGAIN changes nothing: the counter does not move', async () => {
    mock.method(HelpfulVote, 'updateOne', async () => ({ upsertedCount: 0 }));
    const out = await helpful.markHelpful(ravi, 'p1');
    assert.equal(calls.postUpdates.length, 0);
    assert.equal(out.isHelpful, true);
    assert.equal(out.helpfulCount, 4);
  });
  test('two requests racing on the unique index: the loser is "already voted", the counter does not move', async () => {
    mock.method(HelpfulVote, 'updateOne', async () => { throw dupKey(); });
    const out = await helpful.markHelpful(ravi, 'p1');
    assert.equal(calls.postUpdates.length, 0);
    assert.equal(out.isHelpful, true);
    mock.restoreAll();
    mock.method(Post, 'findById', (id) => query(postsById[id]));
    mock.method(HelpfulVote, 'updateOne', async () => { throw new Error('boom'); });
    await assert.rejects(helpful.markHelpful(ravi, 'p1'), { message: 'boom' }); // other errors are not swallowed
  });
  test('removing a vote lowers the counter by one, never below zero', async () => {
    mock.method(HelpfulVote, 'deleteOne', async (filter) => (calls.voteDelete.push(filter), { deletedCount: 1 }));
    const out = await helpful.unmarkHelpful(ravi, 'p1');
    assert.deepEqual(calls.voteDelete[0], { user: 'u-ravi', post: 'p1' });
    assert.deepEqual(calls.postUpdates, [{ filter: { _id: 'p1', helpfulCount: { $gt: 0 } }, update: { $inc: { helpfulCount: -1 } } }]);
    assert.equal(out.isHelpful, false);
  });
  test('removing a vote that does not exist changes nothing', async () => {
    mock.method(HelpfulVote, 'deleteOne', async () => ({ deletedCount: 0 }));
    await helpful.unmarkHelpful(ravi, 'p1');
    assert.equal(calls.postUpdates.length, 0);
  });
});
