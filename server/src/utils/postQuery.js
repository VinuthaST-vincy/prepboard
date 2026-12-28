import { slugify } from './text.js';

const SORTS = {
  latest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  helpful: { helpfulCount: -1, createdAt: -1, _id: -1 },
};

/**
 * Turn a validated list query into a MongoDB filter, sort and paging values.
 * Pure function: no database access, so it is fully unit-tested.
 *
 * Deliberately NOT supported: filtering by author. An "author" filter would let anyone unmask
 * anonymous posts by guessing user ids. Only the "mine" endpoint passes { author } (the viewer's own id).
 */
export function buildListQuery(query, { author, companySlugs } = {}) {
  const filter = { status: 'published' };

  if (author) filter.author = author;
  if (query.q) filter.$text = { $search: query.q };
  // `companySlugs` = every slug of the company's merged hub (resolved by the service); without it, the name's own slug.
  if (companySlugs?.length) filter.companySlug = companySlugs.length === 1 ? companySlugs[0] : { $in: companySlugs };
  else if (query.company) filter.companySlug = slugify(query.company);
  if (query.outcome) filter.outcome = query.outcome;
  if (query.difficulty) filter.difficulty = query.difficulty;
  if (query.drive) filter.drive = query.drive;
  if (query.year) filter.year = query.year;
  if (query.topic) filter.topics = query.topic;
  if (query.roundType) filter['rounds.type'] = query.roundType;

  // With a search text, results are ranked by relevance unless the client asks for another order.
  const sortName = query.sort ?? (query.q ? 'relevance' : 'latest');
  let sort;
  if (sortName === 'relevance') {
    // $meta sort needs a $text query; fall back to newest-first if there isn't one.
    sort = query.q ? { score: { $meta: 'textScore' }, createdAt: -1, _id: -1 } : SORTS.latest;
  } else {
    sort = SORTS[sortName];
  }

  const page = query.page ?? 1;
  const limit = query.limit ?? 20;
  return { filter, sort, skip: (page - 1) * limit, limit, page };
}
