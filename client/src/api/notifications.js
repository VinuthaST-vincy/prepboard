import { get, request } from './http.js';

const id = encodeURIComponent;

export const CHANGED_EVENT = 'prepboard:notifications-changed';
/** Tells the header bell to look again (after reading or deleting here). */
export const announceChange = () => window.dispatchEvent(new Event(CHANGED_EVENT));

export const unreadCount = () => get('/api/notifications/unread-count');
export const listNotifications = ({ unread, page } = {}) => {
  const qs = new URLSearchParams();
  if (unread) qs.set('unread', 'true');
  if (page && Number(page) > 1) qs.set('page', String(page));
  const s = qs.toString();
  return get(`/api/notifications${s ? `?${s}` : ''}`);
};
export const markRead = (nid) => request('PATCH', `/api/notifications/${id(nid)}/read`, {});
export const markAllRead = () => request('POST', '/api/notifications/read-all', {});
export const removeNotification = (nid) => request('DELETE', `/api/notifications/${id(nid)}`);
