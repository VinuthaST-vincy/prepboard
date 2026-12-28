import { groupFrequentQuestions } from './questionBank.js';

/**
 * Company hubs: the list is folded from per-slug counts, and one hub's statistics are computed from
 * its posts. Pure functions (no database), unit-tested. Only published posts ever reach them.
 */

/** One row per companySlug over published posts. `$first` after a newest-first sort = the latest spelling. */
export const COMPANY_GROUPS_PIPELINE = Object.freeze([
  { $match: { status: 'published' } },
  { $sort: { createdAt: -1 } },
  {
    $group: {
      _id: '$companySlug',
      name: { $first: '$company' },
      posts: { $sum: 1 },
      selected: { $sum: { $cond: [{ $eq: ['$outcome', 'selected'] }, 1, 0] } },
      latestYear: { $max: '$year' },
      latestAt: { $max: '$createdAt' },
    },
  },
]);

/**
 * Merge per-slug groups into hubs. A slug that is a merged variant (an alias) folds into its hub; a
 * hub that has a Company record shows the record's name, otherwise the newest spelling in the posts.
 * Hubs without any published post are left out of the list.
 */
export function foldCompanyGroups(groups, companies = []) {
  const canonicalOf = new Map(); // any slug -> the hub's slug
  const records = new Map(); // hub slug -> Company record
  for (const c of companies) {
    records.set(c.slug, c);
    canonicalOf.set(c.slug, c.slug);
    for (const a of c.aliasSlugs ?? []) canonicalOf.set(a, c.slug);
  }

  const hubs = new Map();
  for (const g of groups) {
    const slug = canonicalOf.get(g._id) ?? g._id;
    let hub = hubs.get(slug);
    if (!hub) {
      const record = records.get(slug);
      hub = {
        slug,
        name: record?.name ?? g.name,
        posts: 0,
        selected: 0,
        latestYear: null,
        latestAt: null,
        isMerged: Boolean(record),
        aliases: record?.aliases ?? [],
        _nameAt: null,
      };
      hubs.set(slug, hub);
    }
    hub.posts += g.posts;
    hub.selected += g.selected;
    hub.latestYear = Math.max(hub.latestYear ?? 0, g.latestYear ?? 0) || null;
    if (!hub.latestAt || (g.latestAt && g.latestAt > hub.latestAt)) hub.latestAt = g.latestAt ?? hub.latestAt;
    // Without a record, the name follows the most recently posted spelling.
    if (!hub.isMerged && g.latestAt && (!hub._nameAt || g.latestAt > hub._nameAt)) {
      hub.name = g.name;
      hub._nameAt = g.latestAt;
    }
  }
  return [...hubs.values()].map(({ _nameAt, ...hub }) => hub);
}

/** Search (name, merged variants, slug) and order a folded list; the caller pages it. */
export function filterAndSortHubs(hubs, { q, sort = 'popular' } = {}) {
  let list = hubs;
  if (q) {
    const needle = q.toLowerCase();
    list = list.filter((h) => [h.name, h.slug, ...h.aliases].some((s) => s.toLowerCase().includes(needle)));
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  return [...list].sort(sort === 'name' ? byName : (a, b) => b.posts - a.posts || byName(a, b));
}

const OUTCOMES = ['selected', 'rejected', 'waitlisted', 'not_disclosed'];
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const DRIVES = ['on_campus', 'off_campus', 'pool_campus'];

const zeroed = (keys) => Object.fromEntries(keys.map((k) => [k, 0]));
const top = (counts, n, label) =>
  [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n).map(([k, count]) => ({ [label]: k, count }));

/**
 * Statistics for one hub from its published posts (lean documents).
 * selectionRate = selected / (selected + rejected + waitlisted), as a whole percent; "not disclosed"
 * is left out because it says nothing either way. It is null until at least one result is known.
 * avgCtcLpa is the mean over SELECTED posts that state a CTC (one decimal), else null.
 */
export function computeCompanyStats(posts) {
  const outcomes = zeroed(OUTCOMES);
  const difficulty = zeroed(DIFFICULTIES);
  const drives = zeroed(DRIVES);
  const years = new Set();
  const roundCounts = new Map();
  const topicCounts = new Map();
  const ctcs = [];
  const questionRows = [];

  // `posts` arrive newest first, which groupFrequentQuestions relies on (first row = newest wording).
  for (const p of posts) {
    if (p.outcome in outcomes) outcomes[p.outcome] += 1;
    if (p.difficulty in difficulty) difficulty[p.difficulty] += 1;
    if (p.drive in drives) drives[p.drive] += 1;
    if (p.year) years.add(p.year);
    if (p.outcome === 'selected' && typeof p.ctcLpa === 'number') ctcs.push(p.ctcLpa);
    for (const t of p.topics ?? []) topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1);

    // A round type counts once per POST, however many rounds of that type it lists.
    for (const type of new Set((p.rounds ?? []).map((r) => r.type))) roundCounts.set(type, (roundCounts.get(type) ?? 0) + 1);

    for (const r of p.rounds ?? []) {
      for (const q of r.questions ?? []) {
        questionRows.push({ text: q.text, topics: q.topics, company: p.company, companySlug: p.companySlug, year: p.year, postId: p._id });
      }
    }
  }

  const known = outcomes.selected + outcomes.rejected + outcomes.waitlisted;
  return {
    postCount: posts.length,
    outcomes,
    selectionRate: known ? Math.round((outcomes.selected / known) * 100) : null,
    difficulty,
    drives,
    avgCtcLpa: ctcs.length ? Math.round((ctcs.reduce((a, b) => a + b, 0) / ctcs.length) * 10) / 10 : null,
    years: [...years].sort((a, b) => b - a),
    roundTypes: top(roundCounts, 10, 'type'),
    topTopics: top(topicCounts, 10, 'topic'),
    frequentQuestions: groupFrequentQuestions(questionRows, { minCount: 2, limit: 10 }),
  };
}
