import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const v = await import('../src/validators/library.validators.js');
const { Folder } = await import('../src/models/Folder.js');
const { Bookmark } = await import('../src/models/Bookmark.js');
const { HelpfulVote } = await import('../src/models/HelpfulVote.js');
const { LIBRARY_LIMITS: L } = await import('../src/utils/libraryLimits.js');

const ID = '665f1c2e8f1b2a0012345678';
const ok = (schema, data) => schema.safeParse(data).success;

describe('folder validators', () => {
  test('create: name required, cleaned, length-checked', () => {
    assert.equal(ok(v.createFolderSchema, { name: 'Revise Before TCS' }), true);
    assert.equal(ok(v.createFolderSchema, { name: 'DBMS', description: 'Joins, normalisation, ACID' }), true);
    for (const bad of [{}, { name: '' }, { name: '   ' }, { name: 'x'.repeat(L.folderNameMax + 1) }, { name: 5 }, { name: 'ok', description: 'd'.repeat(L.folderDescriptionMax + 1) }]) {
      assert.equal(ok(v.createFolderSchema, bad), false, JSON.stringify(bad).slice(0, 50));
    }
    assert.equal(v.createFolderSchema.parse({ name: '  Revise​  ' }).name, 'Revise'); // trimmed, invisible characters removed
  });
  test('create: owner and other server fields are rejected, not ignored', () => {
    for (const extra of [{ owner: ID }, { nameKey: 'x' }, { bookmarkCount: 9 }, { id: ID }]) {
      assert.equal(ok(v.createFolderSchema, { name: 'Valid', ...extra }), false);
    }
  });
  test('update: at least one field; partial; no extras', () => {
    assert.equal(ok(v.updateFolderSchema, {}), false);
    assert.equal(ok(v.updateFolderSchema, { name: 'New name' }), true);
    assert.equal(ok(v.updateFolderSchema, { description: '' }), true); // clearing the description is allowed
    assert.equal(ok(v.updateFolderSchema, { owner: ID }), false);
    assert.deepEqual(Object.keys(v.updateFolderSchema.parse({ name: 'Only name' })), ['name']); // no defaults sneak in
  });
});

describe('bookmark validators', () => {
  test('save: folderId optional or null (Unsorted); note optional', () => {
    assert.equal(ok(v.saveBookmarkSchema, {}), true);
    assert.equal(ok(v.saveBookmarkSchema, { folderId: null }), true);
    assert.equal(ok(v.saveBookmarkSchema, { folderId: ID, note: 'Revise the joins' }), true);
    for (const bad of [{ folderId: 'nope' }, { folderId: { $ne: null } }, { note: 'n'.repeat(L.noteMax + 1) }, { owner: ID }, { post: ID }, { folder: ID }]) {
      assert.equal(ok(v.saveBookmarkSchema, bad), false, JSON.stringify(bad).slice(0, 50));
    }
  });
  test('update: needs a field; folderId null moves to Unsorted; an empty note clears it', () => {
    assert.equal(ok(v.updateBookmarkSchema, {}), false);
    assert.equal(ok(v.updateBookmarkSchema, { folderId: null }), true);
    assert.equal(ok(v.updateBookmarkSchema, { note: '' }), true);
    assert.equal(ok(v.updateBookmarkSchema, { post: ID }), false); // a bookmark can never be re-pointed at another post
  });
  test('list query: folderId is an id or "unsorted"; paging is bounded and defaulted', () => {
    assert.deepEqual(v.bookmarkListQuerySchema.parse({}), { page: 1, limit: 20 });
    assert.equal(v.bookmarkListQuerySchema.parse({ folderId: 'unsorted' }).folderId, 'unsorted');
    assert.equal(ok(v.bookmarkListQuerySchema, { folderId: ID }), true);
    for (const bad of [{ folderId: 'all' }, { limit: 51 }, { limit: 0 }, { page: 0 }, { page: 201 }]) {
      assert.equal(ok(v.bookmarkListQuerySchema, bad), false, JSON.stringify(bad));
    }
  });
});

describe('models', () => {
  // Async validate(): that is what save() runs, and it is the one that runs the pre('validate') hook.
  test('Folder: nameKey is derived (lower-case) and refreshed on every validate', async () => {
    const f = new Folder({ owner: ID, name: '  Revise Before TCS ' });
    await f.validate();
    assert.equal(f.nameKey, 'revise before tcs');
    f.name = 'DBMS Joins';
    await f.validate();
    assert.equal(f.nameKey, 'dbms joins');
  });
  test('Folder: owner and name are required; limits enforced', async () => {
    await assert.rejects(new Folder({}).validate(), (e) => Boolean(e.errors.owner && e.errors.name));
    await assert.rejects(new Folder({ owner: ID, name: 'x'.repeat(L.folderNameMax + 1) }).validate(), (e) => Boolean(e.errors.name));
  });
  test('Folder: unique index is per owner on nameKey', () => {
    const idx = Folder.schema.indexes().find(([, o]) => o.unique);
    assert.deepEqual(idx[0], { owner: 1, nameKey: 1 });
  });
  test('Bookmark: defaults to Unsorted with an empty note; unique per owner+post+folder', () => {
    const b = new Bookmark({ owner: ID, post: ID });
    assert.equal(b.validateSync(), undefined);
    assert.equal(b.folder, null);
    assert.equal(b.note, '');
    assert.deepEqual(Bookmark.schema.indexes().find(([, o]) => o.unique)[0], { owner: 1, post: 1, folder: 1 });
    assert.ok(new Bookmark({}).validateSync().errors.owner);
  });
  test('HelpfulVote: one per user and post', () => {
    assert.deepEqual(HelpfulVote.schema.indexes().find(([, o]) => o.unique)[0], { user: 1, post: 1 });
    assert.ok(new HelpfulVote({}).validateSync().errors.user);
  });
});
