import { get, post, request } from './http.js';

const id = encodeURIComponent;

export const listComments = (postId, { roundId, page } = {}) => {
  const qs = new URLSearchParams();
  if (roundId) qs.set('roundId', roundId);
  if (page && Number(page) > 1) qs.set('page', String(page));
  const s = qs.toString();
  return get(`/api/posts/${id(postId)}/comments${s ? `?${s}` : ''}`);
};
export const createComment = (postId, body) => post(`/api/posts/${id(postId)}/comments`, body);
export const updateComment = (commentId, body) => request('PATCH', `/api/comments/${id(commentId)}`, body);
export const deleteComment = (commentId) => request('DELETE', `/api/comments/${id(commentId)}`);
export const reportComment = (commentId, body) => post(`/api/comments/${id(commentId)}/report`, body);
export const reportPost = (postId, body) => post(`/api/posts/${id(postId)}/report`, body);
