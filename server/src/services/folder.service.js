import { AppError } from '../utils/AppError.js';
import { Folder } from '../models/Folder.js';
import { Bookmark } from '../models/Bookmark.js';
import { LIBRARY_LIMITS } from '../utils/libraryLimits.js';

const folderNotFound = () => AppError.notFound('Folder not found');
const nameTaken = () => new AppError(409, 'You already have a folder with that name', 'FOLDER_EXISTS');

const presentFolder = (folder, bookmarkCount = 0) => ({
  id: String(folder._id),
  name: folder.name,
  description: folder.description ?? '',
  bookmarkCount,
  createdAt: folder.createdAt,
});

/** The viewer's folders (A-Z) with how many posts each holds, plus how many are Unsorted. */
export async function listFolders(viewer) {
  const [folders, marks] = await Promise.all([
    Folder.find({ owner: viewer._id }).sort({ nameKey: 1 }).lean(),
    // At most 500 rows per student (LIBRARY_LIMITS.maxBookmarks), so counting here is cheap and simple.
    Bookmark.find({ owner: viewer._id }).select('folder').lean(),
  ]);
  const counts = new Map();
  let unsortedCount = 0;
  for (const m of marks) {
    if (!m.folder) unsortedCount += 1;
    else counts.set(String(m.folder), (counts.get(String(m.folder)) ?? 0) + 1);
  }
  return { items: folders.map((f) => presentFolder(f, counts.get(String(f._id)) ?? 0)), unsortedCount };
}

export async function createFolder(viewer, input) {
  if ((await Folder.countDocuments({ owner: viewer._id })) >= LIBRARY_LIMITS.maxFolders) {
    throw new AppError(409, `You can have at most ${LIBRARY_LIMITS.maxFolders} folders`, 'FOLDER_LIMIT');
  }
  try {
    // `owner` comes from the session, never from the request.
    return presentFolder(await Folder.create({ ...input, owner: viewer._id }));
  } catch (err) {
    if (err?.code === 11000) throw nameTaken(); // same name (ignoring case), or two requests raced
    throw err;
  }
}

/** Someone else's folder looks exactly like a folder that does not exist. */
async function ownFolder(viewer, id) {
  const folder = await Folder.findOne({ _id: id, owner: viewer._id });
  if (!folder) throw folderNotFound();
  return folder;
}

export async function updateFolder(viewer, id, changes) {
  const folder = await ownFolder(viewer, id);
  folder.set(changes);
  try {
    await folder.save(); // the pre-validate hook refreshes nameKey
  } catch (err) {
    if (err?.code === 11000) throw nameTaken();
    throw err;
  }
  const bookmarkCount = await Bookmark.countDocuments({ owner: viewer._id, folder: folder._id });
  return presentFolder(folder, bookmarkCount);
}

/**
 * Deleting a folder never deletes the student's saved posts: they move to Unsorted. A post that is
 * ALREADY in Unsorted is not duplicated (the unique index would refuse it), so that copy is dropped.
 */
export async function deleteFolder(viewer, id) {
  const folder = await ownFolder(viewer, id);

  const inside = await Bookmark.find({ owner: viewer._id, folder: folder._id }).select('_id post').lean();
  let movedToUnsorted = 0;
  let mergedDuplicates = 0;

  if (inside.length) {
    const alreadyUnsorted = await Bookmark.find({ owner: viewer._id, folder: null, post: { $in: inside.map((b) => b.post) } })
      .select('post')
      .lean();
    const have = new Set(alreadyUnsorted.map((b) => String(b.post)));
    const moveIds = inside.filter((b) => !have.has(String(b.post))).map((b) => b._id);
    const dropIds = inside.filter((b) => have.has(String(b.post))).map((b) => b._id);

    if (moveIds.length) await Bookmark.updateMany({ _id: { $in: moveIds } }, { $set: { folder: null } });
    if (dropIds.length) await Bookmark.deleteMany({ _id: { $in: dropIds } });
    movedToUnsorted = moveIds.length;
    mergedDuplicates = dropIds.length;
  }

  await Folder.deleteOne({ _id: folder._id });
  return { movedToUnsorted, mergedDuplicates };
}
