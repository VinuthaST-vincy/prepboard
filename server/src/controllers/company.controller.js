import * as companyService from '../services/company.service.js';
import { requestContext } from '../utils/requestContext.js';

export async function list(req, res) {
  res.json(await companyService.listCompanies(req.user, req.validatedQuery));
}

export async function get(req, res) {
  res.json(await companyService.getCompanyHub(req.user, req.params.slug));
}

export async function create(req, res) {
  res.status(201).json({ company: await companyService.createCompany(req.user, req.body, requestContext(req)) });
}

export async function update(req, res) {
  res.json({ company: await companyService.updateCompany(req.user, req.params.slug, req.body, requestContext(req)) });
}

export async function remove(req, res) {
  await companyService.deleteCompany(req.user, req.params.slug, requestContext(req));
  res.status(204).end();
}
