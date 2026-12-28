/** Size limits for the personal library (folders and bookmarks). Models and validators both import these. */
export const LIBRARY_LIMITS = Object.freeze({
  maxFolders: 30,
  folderNameMin: 1,
  folderNameMax: 60,
  folderDescriptionMax: 200,
  maxBookmarks: 500, // per student, across all folders
  noteMax: 500,
});
