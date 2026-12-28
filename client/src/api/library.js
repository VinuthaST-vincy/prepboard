import { get, request } from './http.js';

const id = encodeURIComponent;

export const markHelpful = (postId) => request('PUT', `/api/posts/${id(postId)}/helpful`, {});
export const unmarkHelpful = (postId) => request('DELETE', `/api/posts/${id(postId)}/helpful`);

export const savePost = (postId, body = {}) => request('PUT', `/api/posts/${id(postId)}/bookmark`, body);
export const listBookmarks = ({ folderId, page } = {}) => {
  const qs = new URLSearchParams();
  if (folderId) qs.set('folderId', folderId);
  if (page && Number(page) > 1) qs.set('page', String(page));
  const s = qs.toString();
  return get(`/api/bookmarks${s ? `?${s}` : ''}`);
};
export const updateBookmark = (bookmarkId, body) => request('PATCH', `/api/bookmarks/${id(bookmarkId)}`, body);
export const deleteBookmark = (bookmarkId) => request('DELETE', `/api/bookmarks/${id(bookmarkId)}`);

export const listFolders = () => get('/api/folders');
export const createFolder = (body) => request('POST', '/api/folders', body);
export const updateFolder = (folderId, body) => request('PATCH', `/api/folders/${id(folderId)}`, body);
export const deleteFolder = (folderId) => request('DELETE', `/api/folders/${id(folderId)}`);
