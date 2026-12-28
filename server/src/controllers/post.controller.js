import * as postService from '../services/post.service.js';
import { requestContext } from '../utils/requestContext.js';

export async function list(req, res) {
  res.json(await postService.listPosts(req.user, req.validatedQuery));
}

export async function mine(req, res) {
  res.json(await postService.listMyPosts(req.user, req.validatedQuery));
}

export async function create(req, res) {
  res.status(201).json({ post: await postService.createPost(req.user, req.body) });
}

export async function get(req, res) {
  res.json({ post: await postService.getPost(req.user, req.params.id) });
}

export async function update(req, res) {
  res.json({ post: await postService.updatePost(req.user, req.params.id, req.body) });
}

export async function remove(req, res) {
  await postService.removePost(req.user, req.params.id, requestContext(req));
  res.status(204).end();
}
