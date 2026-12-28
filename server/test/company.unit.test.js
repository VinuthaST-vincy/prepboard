import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const qb = await import('../src/utils/questionBank.js');
const cs = await import('../src/utils/companyStats.js');
const { Company, deriveAliases } = await import('../src/models/Company.js');
const v = await import('../src/validators/company.validators.js');
const { buildListQuery } = await import('../src/utils/postQuery.js');
const { validateSlug } = await import('../src/middleware/validateSlug.js');

const ok = (schema, data) => schema.safeParse(data).success;

describe('questionKey and escapeRegex', () => {
  test('case, punctuation and spacing do not make a different question; + and # are kept', () => {
    assert.equal(qb.questionKey('Explain  ACID properties?'), 'explain acid properties');
    assert.equal(qb.questionKey('explain acid properties.'), 'explain acid properties');
    assert.equal(qb.questionKey('What is C++?'), 'what is c++');
    assert.notEqual(qb.questionKey('C++'), qb.questionKey('C'));
    assert.equal(qb.questionKey('  ?!  '), '');
  });
  test('escapeRegex neutralises every pattern character', () => {
    const nasty = '.*+?^${}()|[]\\';
    assert.equal(new RegExp(qb.escapeRegex(nasty)).test(nasty), true);
    assert.equal(new RegExp(`^${qb.escapeRegex('a.c')}$`).test('abc'), false); // the dot is a dot, not "any character"
    assert.doesNotThrow(() => new RegExp(qb.escapeRegex('(((')));
  });
});

describe('groupFrequentQuestions', () => {
  const row = (text, postId, over = {}) => ({ text, postId, company: 'TCS', companySlug: 'tcs', year: 2025, topics: ['dbms'], ...over });

  test('counts DIFFERENT posts, not repeats inside one post', () => {
    const out = qb.groupFrequentQuestions([row('Explain ACID?', 'p1'), row('explain acid', 'p1'), row('Explain ACID', 'p2')]);
    assert.equal(out.length, 1);
    assert.equal(out[0].count, 2);
  });
  test('keeps the newest wording (first row), companies, topics and the latest year', () => {
    const out = qb.groupFrequentQuestions([
      row('Explain ACID properties', 'p1', { year: 2026, company: 'TCS Digital', companySlug: 'tcs-digital', topics: ['dbms', 'sql'] }),
      row('explain acid properties?', 'p2', { year: 2024 }),
      row('Explain ACID properties', 'p3', { year: 2025 }),
    ]);
    assert.equal(out[0].text, 'Explain ACID properties');
    assert.equal(out[0].lastYear, 2026);
    assert.deepEqual(out[0].companies, [{ slug: 'tcs', name: 'TCS', count: 2 }, { slug: 'tcs-digital', name: 'TCS Digital', count: 1 }]);
    assert.deepEqual(out[0].topics, ['dbms', 'sql']);
    assert.deepEqual(out[0].postIds, ['p1', 'p2', 'p3']);
  });
  test('minCount hides one-offs; most asked first; limit applies', () => {
    const rows = [row('A question', 'p1'), row('Another one', 'p1'), row('Another one', 'p2'), row('Third one', 'p1'), row('Third one', 'p2'), row('Third one', 'p3')];
    assert.deepEqual(qb.groupFrequentQuestions(rows).map((g) => [g.text, g.count]), [['Third one', 3], ['Another one', 2]]);
    assert.equal(qb.groupFrequentQuestions(rows, { minCount: 1 }).length, 3);
    assert.equal(qb.groupFrequentQuestions(rows, { minCount: 1, limit: 1 }).length, 1);
    assert.deepEqual(qb.groupFrequentQuestions([row('!!!', 'p1'), row('???', 'p2')], { minCount: 1 }), []); // empty keys are ignored
  });
});

describe('question bank pipelines', () => {
  const stageKeys = (p) => p.map((s) => Object.keys(s)[0]);

  test('no filters: published posts only, flattened, newest first, paged with a total', () => {
    const p = qb.buildQuestionPipeline({}, { skip: 40, limit: 20 });
    assert.deepEqual(stageKeys(p), ['$match', '$unwind', '$unwind', '$sort', '$facet']);
    assert.deepEqual(p[0].$match, { status: 'published' });
    assert.deepEqual(p.at(-1).$facet.items.slice(0, 2), [{ $skip: 40 }, { $limit: 20 }]);
    assert.deepEqual(p.at(-1).$facet.total, [{ $count: 'n' }]);
  });
  test('every filter becomes its own stage; a merged hub matches all its slugs', () => {
    const p = qb.buildQuestionPipeline({ companySlugs: ['tcs', 'tcs-digital'], year: 2026, roundType: 'technical', topic: 'dbms', q: 'c++ (stl)' }, { skip: 0, limit: 5 });
    assert.deepEqual(p[0].$match, { status: 'published', companySlug: { $in: ['tcs', 'tcs-digital'] }, year: 2026 });
    const matches = p.filter((s) => s.$match).map((s) => s.$match);
    assert.deepEqual(matches[1], { 'rounds.type': 'technical' });
    assert.deepEqual(matches[2], { 'rounds.questions.topics': 'dbms' });
    assert.equal(matches[3]['rounds.questions.text'].$regex, 'c\\+\\+ \\(stl\\)'); // escaped, literal
    assert.equal(qb.buildQuestionPipeline({ companySlugs: ['tcs'] }, { skip: 0, limit: 1 })[0].$match.companySlug, 'tcs');
  });
  test('the round filter runs before the questions are unwound; the topic and text filters after', () => {
    const keys = qb.buildQuestionPipeline({ roundType: 'hr', topic: 'x', q: 'y' }, { skip: 0, limit: 1 }).map((s) => JSON.stringify(s).slice(0, 40));
    const at = (needle) => keys.findIndex((k) => k.includes(needle));
    assert.ok(at('"rounds.type"') < at('"$unwind":"$rounds.questions"'));
    assert.ok(at('"$unwind":"$rounds.questions"') < at('questions.topics'));
  });
  test('NO pipeline ever selects an author (anonymity)', () => {
    const all = JSON.stringify([qb.buildQuestionPipeline({ q: 'x', topic: 'y' }, { skip: 0, limit: 5 }), qb.buildFrequentPipeline({})]);
    assert.equal(/author/i.test(all), false);
  });
  test('the frequency pipeline is capped', () => {
    const p = qb.buildFrequentPipeline({});
    assert.deepEqual(p.find((s) => s.$limit), { $limit: qb.FREQUENT_SCAN_CAP });
  });
});

describe('foldCompanyGroups and filterAndSortHubs', () => {
  const d = (n) => new Date(`2026-0${n}-01`);
  const groups = [
    { _id: 'tcs', name: 'TCS', posts: 3, selected: 1, latestYear: 2025, latestAt: d(2) },
    { _id: 'tcs-digital', name: 'TCS Digital', posts: 2, selected: 2, latestYear: 2026, latestAt: d(3) },
    { _id: 'infosys', name: 'Infosys', posts: 1, selected: 0, latestYear: 2024, latestAt: d(1) },
  ];
  const tata = { slug: 'tcs', name: 'Tata Consultancy Services', aliases: ['TCS Digital'], aliasSlugs: ['tcs-digital'] };

  test('without merge records every slug is its own hub', () => {
    const hubs = cs.foldCompanyGroups(groups, []);
    assert.deepEqual(hubs.map((h) => [h.slug, h.posts, h.isMerged]).sort(), [['infosys', 1, false], ['tcs', 3, false], ['tcs-digital', 2, false]]);
  });
  test('a merge record folds its variants into one hub with summed counts and the record\'s name', () => {
    const hubs = cs.foldCompanyGroups(groups, [tata]);
    assert.equal(hubs.length, 2);
    const hub = hubs.find((h) => h.slug === 'tcs');
    assert.deepEqual([hub.name, hub.posts, hub.selected, hub.latestYear, hub.isMerged, hub.aliases], ['Tata Consultancy Services', 5, 3, 2026, true, ['TCS Digital']]);
    assert.equal(hub.latestAt.getTime(), d(3).getTime());
    assert.equal('_nameAt' in hub, false);
  });
  test('a hub whose only posts use a variant\'s slug still appears, under the hub\'s slug', () => {
    const hubs = cs.foldCompanyGroups([groups[1]], [tata]);
    assert.deepEqual(hubs.map((h) => [h.slug, h.name, h.posts]), [['tcs', 'Tata Consultancy Services', 2]]);
  });
  test('search matches names, merged variants and slugs; sorting is popular (default) or by name', () => {
    const hubs = cs.foldCompanyGroups(groups, [tata]);
    assert.deepEqual(cs.filterAndSortHubs(hubs, { q: 'tata' }).map((h) => h.slug), ['tcs']);
    assert.deepEqual(cs.filterAndSortHubs(hubs, { q: 'DIGITAL' }).map((h) => h.slug), ['tcs']);
    assert.deepEqual(cs.filterAndSortHubs(hubs, { q: 'infy' }), []);
    assert.deepEqual(cs.filterAndSortHubs(hubs).map((h) => h.slug), ['tcs', 'infosys']);
    assert.deepEqual(cs.filterAndSortHubs(hubs, { sort: 'name' }).map((h) => h.slug), ['infosys', 'tcs']);
  });
  test('the groups pipeline counts published posts only', () => {
    assert.deepEqual(cs.COMPANY_GROUPS_PIPELINE[0], { $match: { status: 'published' } });
  });
});

describe('computeCompanyStats', () => {
  const posts = [
    { _id: 'p1', company: 'TCS Digital', companySlug: 'tcs-digital', outcome: 'selected', difficulty: 'medium', drive: 'on_campus', year: 2026, ctcLpa: 7, topics: ['dbms', 'dsa'],
      rounds: [{ type: 'technical', questions: [{ text: 'Explain ACID properties', topics: ['dbms'] }, { text: 'Reverse a linked list', topics: ['dsa'] }] }, { type: 'technical', questions: [] }, { type: 'hr', questions: [] }] },
    { _id: 'p2', company: 'TCS', companySlug: 'tcs', outcome: 'rejected', difficulty: 'hard', drive: 'on_campus', year: 2025, topics: ['dbms'],
      rounds: [{ type: 'technical', questions: [{ text: 'explain ACID properties?', topics: ['dbms'] }] }] },
    { _id: 'p3', company: 'TCS', companySlug: 'tcs', outcome: 'selected', difficulty: 'easy', drive: 'off_campus', year: 2025, ctcLpa: 5, topics: [], rounds: [{ type: 'online_assessment' }] },
    { _id: 'p4', company: 'TCS', companySlug: 'tcs', outcome: 'not_disclosed', year: 2024 },
  ];

  test('counts, selection rate, average CTC, years', () => {
    const s = cs.computeCompanyStats(posts);
    assert.equal(s.postCount, 4);
    assert.deepEqual(s.outcomes, { selected: 2, rejected: 1, waitlisted: 0, not_disclosed: 1 });
    assert.equal(s.selectionRate, 67); // 2 of the 3 known results; "not disclosed" is left out
    assert.deepEqual(s.difficulty, { easy: 1, medium: 1, hard: 1 });
    assert.deepEqual(s.drives, { on_campus: 2, off_campus: 1, pool_campus: 0 });
    assert.equal(s.avgCtcLpa, 6); // (7 + 5) / 2
    assert.deepEqual(s.years, [2026, 2025, 2024]);
  });
  test('a round type counts once per post; topics count posts', () => {
    const s = cs.computeCompanyStats(posts);
    assert.deepEqual(s.roundTypes, [{ type: 'technical', count: 2 }, { type: 'hr', count: 1 }, { type: 'online_assessment', count: 1 }]);
    assert.deepEqual(s.topTopics, [{ topic: 'dbms', count: 2 }, { topic: 'dsa', count: 1 }]);
  });
  test('frequent questions: only repeats, across spelling variants and slugs', () => {
    const [q, ...rest] = cs.computeCompanyStats(posts).frequentQuestions;
    assert.equal(rest.length, 0); // "Reverse a linked list" was asked once
    assert.deepEqual([q.text, q.count], ['Explain ACID properties', 2]);
    assert.deepEqual(q.companies.map((c) => c.slug), ['tcs', 'tcs-digital']);
  });
  test('no posts, or no known results: rates are null, not 0 or NaN', () => {
    const empty = cs.computeCompanyStats([]);
    assert.deepEqual([empty.postCount, empty.selectionRate, empty.avgCtcLpa, empty.years], [0, null, null, []]);
    const noResults = cs.computeCompanyStats([{ _id: 'x', outcome: 'not_disclosed', rounds: [] }]);
    assert.equal(noResults.selectionRate, null);
  });
  test('CTC of rejected posts is ignored', () => {
    assert.equal(cs.computeCompanyStats([{ _id: 'x', outcome: 'rejected', ctcLpa: 40, rounds: [] }]).avgCtcLpa, null);
  });
});

describe('Company model', () => {
  test('deriveAliases: trims, de-duplicates by slug, never repeats the hub\'s own slug, drops empties', () => {
    assert.deepEqual(deriveAliases('tata-consultancy-services', ['TCS Digital', 'tcs digital', 'Tata Consultancy Services', '  TCS  ', '!!!']), {
      aliases: ['TCS Digital', 'TCS'],
      aliasSlugs: ['tcs-digital', 'tcs'],
    });
  });
  test('slug and aliasSlugs are derived on validate; the slug never changes after that', async () => {
    const c = new Company({ name: 'Tata Consultancy Services', aliases: ['TCS Digital', 'TCS'] });
    await c.validate();
    assert.equal(c.slug, 'tata-consultancy-services');
    assert.deepEqual(c.aliasSlugs, ['tcs-digital', 'tcs']);
    c.name = 'Tata Consultancy';
    c.aliases = ['TCS'];
    await c.validate();
    assert.equal(c.slug, 'tata-consultancy-services');
    assert.deepEqual(c.aliasSlugs, ['tcs']);
  });
  test('name is required and bounded; slug is immutable in the schema; slug is uniquely indexed', async () => {
    await assert.rejects(new Company({}).validate(), (e) => Boolean(e.errors.name));
    assert.equal(Company.schema.path('slug').options.immutable, true);
    assert.deepEqual(Company.schema.indexes().find(([, o]) => o.unique)[0], { slug: 1 });
  });
});

describe('validators', () => {
  test('create: name needs letters or digits; at most 10 aliases; no server fields', () => {
    assert.equal(ok(v.createCompanySchema, { name: 'TCS' }), true);
    assert.equal(ok(v.createCompanySchema, { name: 'TCS', aliases: ['TCS Digital', 'Tata Consultancy Services'] }), true);
    for (const bad of [{}, { name: '!!' }, { name: 'A' }, { name: 'x'.repeat(61) }, { name: 'TCS', aliases: ['!!'] }, { name: 'TCS', aliases: Array.from({ length: 11 }, (_, i) => `Alias ${i}`) },
      { name: 'TCS', slug: 'tcs' }, { name: 'TCS', aliasSlugs: ['x'] }, { name: 'TCS', createdBy: 'x' }, { name: { $gt: '' } }]) {
      assert.equal(ok(v.createCompanySchema, bad), false, JSON.stringify(bad).slice(0, 60));
    }
  });
  test('update: at least one field; partial; no defaults sneak in', () => {
    assert.equal(ok(v.updateCompanySchema, {}), false);
    assert.equal(ok(v.updateCompanySchema, { aliases: [] }), true); // an empty list un-merges every variant
    assert.deepEqual(Object.keys(v.updateCompanySchema.parse({ name: 'New name' })), ['name']);
    assert.equal(ok(v.updateCompanySchema, { slug: 'x' }), false);
  });
  test('list and question queries: bounded, typed, defaulted', () => {
    assert.deepEqual(v.companyListQuerySchema.parse({}), { page: 1, limit: 20 });
    assert.deepEqual(v.frequentQuestionsQuerySchema.parse({}), { minCount: 2, limit: 20 });
    assert.equal(v.questionListQuerySchema.parse({ topic: '  System   Design ' }).topic, 'system design');
    for (const bad of [{ sort: 'random' }, { limit: 51 }, { page: 0 }, { roundType: 'nope' }, { year: 1999 }, { q: 'x'.repeat(101) }, { topic: '!!!' }]) {
      assert.equal(ok(v.questionListQuerySchema, bad) && ok(v.companyListQuerySchema, bad), false, JSON.stringify(bad));
    }
    assert.equal(ok(v.frequentQuestionsQuerySchema, { minCount: 0 }), false);
    assert.equal(ok(v.frequentQuestionsQuerySchema, { minCount: 51 }), false);
  });
});

describe('feed filter and slug middleware', () => {
  test('buildListQuery: a merged hub\'s slugs become $in; one slug stays a plain match; no hub falls back to the name', () => {
    assert.deepEqual(buildListQuery({ company: 'TCS' }, { companySlugs: ['tcs', 'tcs-digital'] }).filter.companySlug, { $in: ['tcs', 'tcs-digital'] });
    assert.equal(buildListQuery({ company: 'TCS' }, { companySlugs: ['tcs'] }).filter.companySlug, 'tcs');
    assert.equal(buildListQuery({ company: 'L&T Infotech' }).filter.companySlug, 'l-and-t-infotech');
    assert.equal('companySlug' in buildListQuery({}).filter, false);
  });
  test('validateSlug: well-formed slugs pass, everything else is a 404', () => {
    const run = (slug) => {
      let result;
      validateSlug()({ params: { slug } }, {}, (err) => (result = err ?? 'next'));
      return result;
    };
    for (const good of ['tcs', 'tcs-digital', 'l-and-t-infotech', 'zoho2']) assert.equal(run(good), 'next', good);
    for (const bad of ['TCS', '-tcs', 'tcs-', 'a--b', 'a b', 'a/b', '', '$ne', 'x'.repeat(81)]) {
      const err = run(bad);
      assert.equal(err?.statusCode, 404, JSON.stringify(bad));
      assert.equal(err.message, 'Company not found');
    }
  });
});
