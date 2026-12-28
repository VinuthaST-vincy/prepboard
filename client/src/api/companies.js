import { get } from './http.js';

const qsOf = (params, keys) => {
  const qs = new URLSearchParams();
  for (const k of keys) {
    const v = params?.[k];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    if (k === 'page' && Number(v) === 1) continue;
    qs.set(k, String(v).trim());
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
};

export const COMPANY_PARAMS = ['q', 'sort', 'page'];
export const QUESTION_PARAMS = ['q', 'company', 'roundType', 'topic', 'year', 'page'];

export const listCompanies = (params) => get(`/api/companies${qsOf(params, COMPANY_PARAMS)}`);
export const getCompany = (slug) => get(`/api/companies/${encodeURIComponent(slug)}`);
export const listQuestions = (params) => get(`/api/questions${qsOf(params, QUESTION_PARAMS)}`);
export const frequentQuestions = (params) => get(`/api/questions/frequent${qsOf(params, QUESTION_PARAMS.filter((k) => k !== 'page' && k !== 'q'))}`);
