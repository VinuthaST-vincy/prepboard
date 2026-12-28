import * as bookmarkService from '../services/bookmark.service.js';

export async function list(req, res) {
  res.json(await bookmarkService.listBookmarks(req.user, req.validatedQuery));
}

/** PUT /api/posts/:id/bookmark: 201 when newly saved, 200 when it was already there. */
export async function save(req, res) {
  const { bookmark, created } = await bookmarkService.saveBookmark(req.user, req.params.id, req.body);
  res.status(created ? 201 : 200).json({ bookmark });
}

export async function update(req, res) {
  res.json({ bookmark: await bookmarkService.updateBookmark(req.user, req.params.bookmarkId, req.body) });
}

export async function remove(req, res) {
  await bookmarkService.removeBookmark(req.user, req.params.bookmarkId);
  res.status(204).end();
}
