import * as notificationService from '../services/notification.service.js';

export async function list(req, res) {
  res.json(await notificationService.listNotifications(req.user, req.validatedQuery));
}

export async function unreadCount(req, res) {
  res.json(await notificationService.unreadCount(req.user));
}

export async function markRead(req, res) {
  res.json({ notification: await notificationService.markRead(req.user, req.params.id) });
}

export async function markAllRead(req, res) {
  res.json(await notificationService.markAllRead(req.user));
}

export async function remove(req, res) {
  await notificationService.removeNotification(req.user, req.params.id);
  res.status(204).end();
}
