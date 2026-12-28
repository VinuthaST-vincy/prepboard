import { get, request } from './http.js';

const id = encodeURIComponent;
// Values the server assumes anyway are left out, so the same view always has the same address.
const DEFAULTS = { status: 'open', type: 'posts' };
const qs = (params, keys) => {
  const q = new URLSearchParams();
  for (const k of keys) {
    const v = params?.[k];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    if (k === 'page' && Number(v) === 1) continue;
    if (DEFAULTS[k] === String(v).trim()) continue;
    q.set(k, String(v).trim());
  }
  const s = q.toString();
  return s ? `?${s}` : '';
};

export const listReports = (p) => get(`/api/admin/reports${qs(p, ['status', 'targetType', 'page'])}`);
export const resolveReport = (reportId, body) => request('POST', `/api/admin/reports/${id(reportId)}/resolve`, body);
export const listRemoved = (p) => get(`/api/admin/removed${qs(p, ['type', 'page'])}`);
export const restorePost = (postId) => request('POST', `/api/admin/posts/${id(postId)}/restore`, {});
export const restoreComment = (commentId) => request('POST', `/api/admin/comments/${id(commentId)}/restore`, {});

export const listUsers = (p) => get(`/api/admin/users${qs(p, ['q', 'role', 'suspended', 'page'])}`);
export const changeRole = (userId, role) => request('PATCH', `/api/admin/users/${id(userId)}/role`, { role });
export const suspendUser = (userId, body = {}) => request('POST', `/api/admin/users/${id(userId)}/suspend`, body);
export const unsuspendUser = (userId) => request('POST', `/api/admin/users/${id(userId)}/unsuspend`, {});
