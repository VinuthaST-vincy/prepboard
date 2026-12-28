/**
 * The question bank: every interview question from every PUBLISHED post, searchable and countable.
 * Pure functions only (pipeline builders and grouping), so they are unit-tested without a database.
 *
 * Privacy rule: nothing here ever selects or returns an author. A question is shown with its company,
 * year, round and post id, never with the person who wrote the post (anonymous posts stay anonymous).
 */

export const FREQUENT_SCAN_CAP = 5000; // most questions looked at when counting repeats (campus scale is far below this)

export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * "Same question" key: case, punctuation and extra spaces are ignored, so "Explain ACID properties?"
 * and "explain  ACID properties" count as one. + and # are kept ("C++" is not "C"). This is
 * deliberately simple: different wording is a different question.
 */
export function questionKey(text) {
  return String(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s+#]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Stages shared by the list and the frequency count: filter posts, then flatten to one row per question. */
function flattenStages({ companySlugs, roundType, topic, q, year } = {}) {
  const post = { status: 'published' };
  if (companySlugs?.length) post.companySlug = companySlugs.length === 1 ? companySlugs[0] : { $in: companySlugs };
  if (year) post.year = year;

  const stages = [{ $match: post }, { $unwind: '$rounds' }];
  if (roundType) stages.push({ $match: { 'rounds.type': roundType } });
  stages.push({ $unwind: '$rounds.questions' });
  if (topic) stages.push({ $match: { 'rounds.questions.topics': topic } });
  // The search text is escaped: it is matched literally, never as a pattern the client controls.
  if (q) stages.push({ $match: { 'rounds.questions.text': { $regex: escapeRegex(q), $options: 'i' } } });
  stages.push({ $sort: { createdAt: -1, _id: -1, 'rounds.questions._id': -1 } });
  return stages;
}

/** One page of individual questions, newest first, plus the total. No author field anywhere. */
export function buildQuestionPipeline(filters, { skip, limit }) {
  return [
    ...flattenStages(filters),
    {
      $facet: {
        items: [
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              _id: 0,
              id: '$rounds.questions._id',
              text: '$rounds.questions.text',
              topics: '$rounds.questions.topics',
              roundType: '$rounds.type',
              roundId: '$rounds._id',
              postId: '$_id',
              company: 1,
              companySlug: 1,
              year: 1,
              outcome: 1,
              difficulty: 1,
              createdAt: 1,
            },
          },
        ],
        total: [{ $count: 'n' }],
      },
    },
  ];
}

/** The rows the repeat-counter works on (newest first, capped). */
export function buildFrequentPipeline(filters) {
  return [
    ...flattenStages(filters),
    { $limit: FREQUENT_SCAN_CAP },
    { $project: { _id: 0, text: '$rounds.questions.text', topics: '$rounds.questions.topics', company: 1, companySlug: 1, year: 1, postId: '$_id' } },
  ];
}

const topByCount = (counts, n) =>
  [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n);

/**
 * Group rows (newest first) by questionKey. `count` is the number of DIFFERENT posts that asked it,
 * so one post listing the same question twice does not inflate it. Returns the most-asked first.
 */
export function groupFrequentQuestions(rows, { minCount = 2, limit = 20 } = {}) {
  const groups = new Map();
  for (const row of rows) {
    const key = questionKey(row.text);
    if (!key) continue;
    let g = groups.get(key);
    if (!g) {
      g = { text: row.text, posts: new Set(), companies: new Map(), topics: new Map(), lastYear: 0 }; // first row seen = newest wording
      groups.set(key, g);
    }
    const postId = String(row.postId);
    g.posts.add(postId);
    g.lastYear = Math.max(g.lastYear, row.year ?? 0);
    if (row.companySlug) {
      const c = g.companies.get(row.companySlug) ?? { name: row.company, posts: new Set() };
      c.posts.add(postId);
      g.companies.set(row.companySlug, c);
    }
    for (const t of row.topics ?? []) g.topics.set(t, (g.topics.get(t) ?? 0) + 1);
  }

  return [...groups.values()]
    .filter((g) => g.posts.size >= minCount)
    .map((g) => ({
      text: g.text,
      count: g.posts.size,
      lastYear: g.lastYear || null,
      companies: topByCount(new Map([...g.companies].map(([slug, c]) => [slug, c.posts.size])), 5).map(([slug, count]) => ({
        slug,
        name: g.companies.get(slug).name,
        count,
      })),
      topics: topByCount(g.topics, 8).map(([topic]) => topic),
      postIds: [...g.posts].slice(0, 5),
    }))
    .sort((a, b) => b.count - a.count || (b.lastYear ?? 0) - (a.lastYear ?? 0) || a.text.localeCompare(b.text))
    .slice(0, limit);
}
