import mongoose from 'mongoose';
import { LIBRARY_LIMITS } from '../utils/libraryLimits.js';

/**
 * A private prep folder ("Revise Before TCS"). Only its owner can ever see or touch it.
 * Names are unique per owner, ignoring case, through `nameKey` (the lower-cased name).
 */
const folderSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, minlength: LIBRARY_LIMITS.folderNameMin, maxlength: LIBRARY_LIMITS.folderNameMax },
    nameKey: { type: String, required: true },
    description: { type: String, trim: true, maxlength: LIBRARY_LIMITS.folderDescriptionMax, default: '' },
  },
  { timestamps: true },
);

// Synchronous on purpose (Mongoose 9 hooks): recomputed on every save, so a rename can never leave a stale key.
folderSchema.pre('validate', function setNameKey() {
  if (typeof this.name === 'string') this.nameKey = this.name.trim().toLowerCase();
});

folderSchema.index({ owner: 1, nameKey: 1 }, { unique: true });

export const Folder = mongoose.model('Folder', folderSchema);
