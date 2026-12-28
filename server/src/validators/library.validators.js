import { z } from 'zod';
import { text, objectIdString } from './common.js';
import { LIBRARY_LIMITS as L } from '../utils/libraryLimits.js';

// No .default() here (see post.validators.js): defaults live in the models.

const folderName = text(L.folderNameMax, { min: L.folderNameMin, label: 'Folder name' });
const folderDescription = text(L.folderDescriptionMax, { label: 'Description' });
const note = text(L.noteMax, { label: 'Note' });

const hasAtLeastOneField = (value) => Object.keys(value).length > 0;
const NEEDS_A_FIELD = { message: 'Send at least one field to change' };

export const createFolderSchema = z.strictObject({ name: folderName, description: folderDescription.optional() });

export const updateFolderSchema = z
  .strictObject({ name: folderName, description: folderDescription })
  .partial()
  .refine(hasAtLeastOneField, NEEDS_A_FIELD);

// folderId: omitted or null = "Unsorted".
export const saveBookmarkSchema = z.strictObject({ folderId: objectIdString.nullable().optional(), note: note.optional() });

export const updateBookmarkSchema = z
  .strictObject({ folderId: objectIdString.nullable(), note })
  .partial()
  .refine(hasAtLeastOneField, NEEDS_A_FIELD);

export const bookmarkListQuerySchema = z.object({
  folderId: z.union([objectIdString, z.literal('unsorted')]).optional(), // omitted = everything
  page: z.coerce.number().int().min(1).max(200).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
