import mongoose from 'mongoose';
import { LIBRARY_LIMITS } from '../utils/libraryLimits.js';

/**
 * One saved post in one place. `folder: null` means "Unsorted". The same post can sit in several
 * folders (one bookmark per folder), but only once per folder: the unique index enforces it.
 * Private to `owner`. If the post is later removed the bookmark stays and the list shows a placeholder.
 */
const bookmarkSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    post: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
    folder: { type: mongoose.Schema.Types.ObjectId, ref: 'Folder', default: null },
    note: { type: String, trim: true, maxlength: LIBRARY_LIMITS.noteMax, default: '' },
  },
  { timestamps: true },
);

bookmarkSchema.index({ owner: 1, post: 1, folder: 1 }, { unique: true });
bookmarkSchema.index({ owner: 1, folder: 1, createdAt: -1 });

export const Bookmark = mongoose.model('Bookmark', bookmarkSchema);
