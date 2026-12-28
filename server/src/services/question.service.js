import { Post } from '../models/Post.js';
import { buildQuestionPipeline, buildFrequentPipeline, groupFrequentQuestions, FREQUENT_SCAN_CAP } from '../utils/questionBank.js';
import { resolveCompanySlugs } from './company.service.js';

// Built field by field, never spread: a question is shown WITHOUT any author information.
const present = (r) => ({
  id: String(r.id),
  text: r.text,
  topics: r.topics ?? [],
  roundType: r.roundType,
  roundId: String(r.roundId),
  postId: String(r.postId),
  company: r.company,
  companySlug: r.companySlug,
  year: r.year,
  outcome: r.outcome,
  difficulty: r.difficulty,
  createdAt: r.createdAt,
});

const filtersOf = async (query) => ({
  companySlugs: query.company ? await resolveCompanySlugs(query.company) : undefined,
  roundType: query.roundType,
  topic: query.topic,
  year: query.year,
  q: query.q,
});

/** Every question from every published post, newest first, filtered and paged. */
export async function listQuestions(_viewer, query) {
  const page = query.page ?? 1;
  const limit = query.limit ?? 20;
  const skip = (page - 1) * limit;

  const [result] = await Post.aggregate(buildQuestionPipeline(await filtersOf(query), { skip, limit }));
  const total = result?.total?.[0]?.n ?? 0;
  const items = (result?.items ?? []).map(present);
  return { items, page, limit, total, hasNext: skip + items.length < total };
}

/** Questions that several different posts asked, most-asked first (see utils/questionBank.js for "same question"). */
export async function frequentQuestions(_viewer, query) {
  const rows = await Post.aggregate(buildFrequentPipeline(await filtersOf(query)));
  return {
    items: groupFrequentQuestions(rows, { minCount: query.minCount ?? 2, limit: query.limit ?? 20 }),
    scanned: rows.length,
    truncated: rows.length >= FREQUENT_SCAN_CAP,
  };
}
