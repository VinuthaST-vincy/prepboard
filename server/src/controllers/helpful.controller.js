import * as helpfulService from '../services/helpful.service.js';

export async function mark(req, res) {
  res.json(await helpfulService.markHelpful(req.user, req.params.id));
}

export async function unmark(req, res) {
  res.json(await helpfulService.unmarkHelpful(req.user, req.params.id));
}
