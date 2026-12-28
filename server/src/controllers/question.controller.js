import * as questionService from '../services/question.service.js';

export async function list(req, res) {
  res.json(await questionService.listQuestions(req.user, req.validatedQuery));
}

export async function frequent(req, res) {
  res.json(await questionService.frequentQuestions(req.user, req.validatedQuery));
}
