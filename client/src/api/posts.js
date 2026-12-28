import { get, post, request } from './http.js';

export const FEED_PARAMS = ['q', 'company', 'outcome', 'difficulty', 'drive', 'roundType', 'year', 'topic', 'sort', 'page'];

/** ?a=1&b=2 from an object, leaving out empty values (the server rejects empty strings) and page 1. */
export function buildQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const key of FEED_PARAMS) {
    const v = params[key];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    if (key === 'page' && Number(v) === 1) continue;
    qs.set(key, String(v).trim());
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export const listPosts = (params) => get(`/api/posts${buildQuery(params)}`);
export const listMyPosts = (params) => get(`/api/posts/mine${buildQuery(params)}`);
export const getPost = (id) => get(`/api/posts/${encodeURIComponent(id)}`);
export const createPost = (body) => post('/api/posts', body);
export const updatePost = (id, body) => request('PATCH', `/api/posts/${encodeURIComponent(id)}`, body);
export const deletePost = (id) => request('DELETE', `/api/posts/${encodeURIComponent(id)}`);
