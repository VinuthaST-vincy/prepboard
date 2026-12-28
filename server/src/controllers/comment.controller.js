import * as commentService from '../services/comment.service.js';
import { requestContext } from '../utils/requestContext.js';

export async function list(req, res) {
  res.json(await commentService.listComments(req.user, req.params.id, req.validatedQuery));
}

export async function create(req, res) {
  res.status(201).json({ comment: await commentService.createComment(req.user, req.params.id, req.body) });
}

export async function update(req, res) {
  res.json({ comment: await commentService.updateComment(req.user, req.params.commentId, req.body) });
}

export async function remove(req, res) {
  await commentService.removeComment(req.user, req.params.commentId, requestContext(req));
  res.status(204).end();
}
