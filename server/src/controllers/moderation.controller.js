import * as reports from '../services/report.service.js';
import * as moderation from '../services/moderation.service.js';
import * as users from '../services/adminUser.service.js';
import { requestContext } from '../utils/requestContext.js';

// Any student: file a report. The answer holds only the reporter's own report.
export async function reportPost(req, res) {
  res.status(201).json({ report: await reports.reportPost(req.user, req.params.id, req.body) });
}
export async function reportComment(req, res) {
  res.status(201).json({ report: await reports.reportComment(req.user, req.params.commentId, req.body) });
}

// Staff
export async function listReports(req, res) {
  res.json(await reports.listReports(req.user, req.validatedQuery));
}
export async function resolveReport(req, res) {
  res.json({ result: await reports.resolveReport(req.user, req.params.reportId, req.body, requestContext(req)) });
}
export async function listRemoved(req, res) {
  res.json(await moderation.listRemoved(req.user, req.validatedQuery));
}
export async function restorePost(req, res) {
  res.json({ post: await moderation.restorePost(req.user, req.params.id, requestContext(req)) });
}
export async function restoreComment(req, res) {
  res.json({ comment: await moderation.restoreComment(req.user, req.params.commentId, requestContext(req)) });
}

// Admin only
export async function listUsers(req, res) {
  res.json(await users.listUsers(req.user, req.validatedQuery));
}
export async function changeRole(req, res) {
  res.json({ user: await users.changeRole(req.user, req.params.userId, req.body, requestContext(req)) });
}
export async function suspend(req, res) {
  res.json({ user: await users.suspendUser(req.user, req.params.userId, req.body, requestContext(req)) });
}
export async function unsuspend(req, res) {
  res.json({ user: await users.unsuspendUser(req.user, req.params.userId, requestContext(req)) });
}
