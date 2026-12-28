// Company hub and question bank services tested with the models swapped for fakes (no database).
// Real aggregation and index behaviour is covered by company.flow.test.js.
import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import '../testSupport/setupEnv.js';

const { Post } = await import('../src/models/Post.js');
const { Company } = await import('../src/models/Company.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const companies = await import('../src/services/company.service.js');
const questions = await import('../src/services/question.service.js');
const { FREQUENT_SCAN_CAP } = await import('../src/utils/questionBank.js');

const viewer = { _id: 'u-ravi', id: 'u-ravi', email: 'ravi@rvce.edu.in', role: 'student' };
const staff = { _id: 'u-mod', id: 'u-mod', email: 'spc@rvce.edu.in', role: 'moderator' };
const ctx = { ip: '1.2.3.4', userAgent: 'test' };

const query = (value) => {
  const q = { then: (res, rej) => Promise.resolve(value).then(res, rej), lean: async () => value };
  for (const name of ['select', 'sort', 'skip', 'limit', 'populate']) q[name] = (...args) => ((q.calls ??= []).push([name, ...args]), q);
  return q;
};

const tata = { _id: 'c1', slug: 'tcs', name: 'Tata Consultancy Services', aliases: ['TCS Digital'], aliasSlugs: ['tcs-digital'], createdAt: new Date() };

let findOneResults; // queue for Company.findOne
let findOneFilters;
let postFindQuery;
let postFindFilter;
let aggregateCalls;
let aggregateResults; // queue for Post.aggregate
let created;
let createError;
let deleted;
let auditCalls;

beforeEach(() => {
  findOneResults = [];
  findOneFilters = [];
  postFindQuery = undefined;
  postFindFilter = undefined;
  aggregateCalls = [];
  aggregateResults = [];
  created = undefined;
  createError = undefined;
  deleted = [];
  auditCalls = [];

  mock.method(Company, 'findOne', (filter) => {
    findOneFilters.push(filter);
    return query(findOneResults.length ? findOneResults.shift() : null);
  });
  mock.method(Company, 'find', () => query([]));
  mock.method(Company, 'create', async (data) => {
    if (createError) throw createError;
    created = data;
    return { _id: 'c-new', slug: 'tata-consultancy-services', createdAt: new Date(), ...data };
  });
  mock.method(Company, 'deleteOne', async (filter) => void deleted.push(filter));
  mock.method(Post, 'aggregate', async (pipeline) => {
    aggregateCalls.push(pipeline);
    return aggregateResults.length ? aggregateResults.shift() : [];
  });
  mock.method(Post, 'find', (filter) => {
    postFindFilter = filter;
    return (postFindQuery = query(postFindQuery?.rows ?? []));
  });
  mock.method(AuditLog, 'create', async (entry) => void auditCalls.push(entry));
});
afterEach(() => mock.restoreAll());

const withPosts = (rows) => {
  mock.method(Post, 'find', (filter) => {
    postFindFilter = filter;
    return (postFindQuery = query(rows));
  });
};
const fakeRecord = (over = {}) => ({
  ...tata,
  setCalls: [],
  saved: false,
  set(c) { this.setCalls.push(c); Object.assign(this, c); },
  async save() { this.saved = true; },
  ...over,
});
const dupKey = () => Object.assign(new Error('E11000'), { code: 11000 });

describe('resolveCompanySlugs', () => {
  test('a merged variant resolves to the whole hub; the lookup matches the slug OR an alias', async () => {
    findOneResults.push(tata);
    assert.deepEqual(await companies.resolveCompanySlugs('TCS Digital'), ['tcs', 'tcs-digital']);
    assert.deepEqual(findOneFilters[0], { $or: [{ slug: 'tcs-digital' }, { aliasSlugs: 'tcs-digital' }] });
  });
  test('an unmerged company is just its own slug; a name with no letters does no lookup', async () => {
    assert.deepEqual(await companies.resolveCompanySlugs('L&T Infotech'), ['l-and-t-infotech']);
    findOneFilters.length = 0;
    assert.deepEqual(await companies.resolveCompanySlugs('!!!'), ['']);
    assert.equal(findOneFilters.length, 0);
  });
});

describe('listCompanies', () => {
  test('folds the groups with the merge records, searches and pages them', async () => {
    aggregateResults.push([
      { _id: 'tcs', name: 'TCS', posts: 3, selected: 1, latestYear: 2025, latestAt: new Date('2026-02-01') },
      { _id: 'tcs-digital', name: 'TCS Digital', posts: 2, selected: 2, latestYear: 2026, latestAt: new Date('2026-03-01') },
      { _id: 'infosys', name: 'Infosys', posts: 1, selected: 0, latestYear: 2024, latestAt: new Date('2026-01-01') },
    ]);
    mock.restoreAll();
    mock.method(Post, 'aggregate', async (p) => (aggregateCalls.push(p), aggregateResults[0]));
    mock.method(Company, 'find', () => query([tata]));
    const out = await companies.listCompanies(viewer, { page: 1, limit: 1 });
    assert.deepEqual(aggregateCalls[0][0], { $match: { status: 'published' } });
    assert.equal(out.total, 2);
    assert.equal(out.hasNext, true);
    assert.deepEqual([out.items[0].slug, out.items[0].posts, out.items[0].isMerged], ['tcs', 5, true]);
    const page2 = await companies.listCompanies(viewer, { page: 2, limit: 1 });
    assert.deepEqual([page2.items[0].slug, page2.hasNext], ['infosys', false]);
    assert.deepEqual((await companies.listCompanies(viewer, { q: 'digital' })).items.map((h) => h.slug), ['tcs']);
  });
});

describe('getCompanyHub', () => {
  test('a merged hub reads the posts of ALL its slugs, published only, newest first, capped', async () => {
    findOneResults.push(tata);
    withPosts([{ _id: 'p1', company: 'TCS Digital', companySlug: 'tcs-digital', outcome: 'selected', rounds: [] }]);
    const out = await companies.getCompanyHub(viewer, 'tcs-digital'); // asked by the variant's slug
    assert.deepEqual(postFindFilter, { companySlug: { $in: ['tcs', 'tcs-digital'] }, status: 'published' });
    assert.deepEqual(postFindQuery.calls.find((c) => c[0] === 'limit'), ['limit', companies.HUB_POST_CAP]);
    assert.deepEqual(out.company, { slug: 'tcs', name: 'Tata Consultancy Services', aliases: ['TCS Digital'], isMerged: true });
    assert.equal(out.stats.postCount, 1);
    assert.equal(out.truncated, false);
  });
  test('an unmerged hub is named after its newest post', async () => {
    withPosts([{ _id: 'p1', company: 'Infosys Ltd', companySlug: 'infosys', rounds: [] }, { _id: 'p2', company: 'Infosys', companySlug: 'infosys', rounds: [] }]);
    const out = await companies.getCompanyHub(viewer, 'infosys');
    assert.deepEqual(out.company, { slug: 'infosys', name: 'Infosys Ltd', aliases: [], isMerged: false });
  });
  test('no record and no posts -> 404; a record with no posts is still a hub', async () => {
    withPosts([]);
    await assert.rejects(companies.getCompanyHub(viewer, 'nothing-here'), { statusCode: 404 });
    findOneResults.push(tata);
    const out = await companies.getCompanyHub(viewer, 'tcs');
    assert.equal(out.stats.postCount, 0);
    assert.equal(out.stats.selectionRate, null);
  });
});

describe('createCompany (staff)', () => {
  test('refuses a name or alias that already belongs to another hub, checking every slug', async () => {
    findOneResults.push(tata);
    await assert.rejects(companies.createCompany(staff, { name: 'Tata Group', aliases: ['TCS Digital'] }, ctx), { statusCode: 409, code: 'COMPANY_CONFLICT', message: /Tata Consultancy Services/ });
    assert.deepEqual(findOneFilters[0].$or[0].slug.$in, ['tata-group', 'tcs-digital']);
    assert.deepEqual(findOneFilters[0].$or[1].aliasSlugs.$in, ['tata-group', 'tcs-digital']);
    assert.equal(created, undefined);
    assert.equal(auditCalls.length, 0);
  });
  test('creates with a cleaned alias list, the creator from the session, and audits it', async () => {
    const out = await companies.createCompany(staff, { name: 'Tata Consultancy Services', aliases: ['TCS Digital', 'tcs digital', 'TCS'] }, ctx);
    assert.deepEqual(created, { name: 'Tata Consultancy Services', aliases: ['TCS Digital', 'TCS'], createdBy: 'u-mod' });
    assert.equal('slug' in created, false); // the model derives it
    assert.equal(out.name, 'Tata Consultancy Services');
    assert.equal(auditCalls[0].action, 'company_created');
    assert.equal(auditCalls[0].actor, 'u-mod');
    assert.deepEqual(auditCalls[0].meta.aliases, ['tcs-digital', 'tcs']);
  });
  test('a race on the unique slug -> 409; other errors are not disguised', async () => {
    createError = dupKey();
    await assert.rejects(companies.createCompany(staff, { name: 'Zoho' }, ctx), { statusCode: 409, code: 'COMPANY_CONFLICT' });
    createError = new Error('boom');
    await assert.rejects(companies.createCompany(staff, { name: 'Zoho' }, ctx), { message: 'boom' });
  });
});

describe('updateCompany (staff)', () => {
  test('missing -> 404', async () => {
    await assert.rejects(companies.updateCompany(staff, 'nope', { name: 'Whatever' }, ctx), { statusCode: 404 });
    assert.deepEqual(findOneFilters[0], { slug: 'nope' }); // by the hub's own slug only, not by a variant
  });
  test('changing the aliases checks conflicts with every OTHER hub, then saves and audits', async () => {
    const record = fakeRecord();
    findOneResults.push(record, null);
    const out = await companies.updateCompany(staff, 'tcs', { aliases: ['TCS Digital', 'TCS Ninja'] }, ctx);
    assert.deepEqual(findOneFilters[1].$or[1].aliasSlugs.$in, ['tcs-digital', 'tcs-ninja']);
    assert.deepEqual(findOneFilters[1]._id, { $ne: 'c1' }); // not against itself
    assert.equal(record.saved, true);
    assert.deepEqual(auditCalls[0].meta, { slug: 'tcs', changed: ['aliases'] });
    assert.equal(out.slug, 'tcs');
  });
  test('an alias owned by another hub -> 409 and nothing is saved', async () => {
    const record = fakeRecord();
    findOneResults.push(record, { name: 'Infosys' });
    await assert.rejects(companies.updateCompany(staff, 'tcs', { aliases: ['Infosys BPM'] }, ctx), { statusCode: 409 });
    assert.equal(record.saved, false);
    assert.equal(auditCalls.length, 0);
  });
  test('a rename alone does no conflict lookup', async () => {
    const record = fakeRecord();
    findOneResults.push(record);
    await companies.updateCompany(staff, 'tcs', { name: 'Tata' }, ctx);
    assert.equal(findOneFilters.length, 1);
    assert.equal(record.name, 'Tata');
  });
});

describe('deleteCompany (staff)', () => {
  test('un-merges: removes only the record and audits what it contained', async () => {
    findOneResults.push(fakeRecord());
    await companies.deleteCompany(staff, 'tcs', ctx);
    assert.deepEqual(deleted, [{ _id: 'c1' }]);
    assert.equal(auditCalls[0].action, 'company_deleted');
    assert.deepEqual(auditCalls[0].meta, { slug: 'tcs', aliases: ['tcs-digital'] });
    await assert.rejects(companies.deleteCompany(staff, 'tcs', ctx), { statusCode: 404 });
  });
});

describe('question bank', () => {
  const row = (over = {}) => ({ id: 'q1', text: 'Explain ACID properties', topics: ['dbms'], roundType: 'technical', roundId: 'r1', postId: 'p1', company: 'TCS', companySlug: 'tcs', year: 2026, outcome: 'selected', difficulty: 'medium', createdAt: new Date(), ...over });

  test('list: a company filter resolves to the hub\'s slugs; paging and total come from the facet', async () => {
    findOneResults.push(tata);
    aggregateResults.push([{ items: [row(), row({ id: 'q2' })], total: [{ n: 45 }] }]);
    const out = await questions.listQuestions(viewer, { company: 'TCS Digital', topic: 'dbms', page: 2, limit: 2 });
    const pipeline = aggregateCalls[0];
    assert.deepEqual(pipeline[0].$match.companySlug, { $in: ['tcs', 'tcs-digital'] });
    assert.deepEqual(pipeline.at(-1).$facet.items.slice(0, 2), [{ $skip: 2 }, { $limit: 2 }]);
    assert.equal(out.total, 45);
    assert.equal(out.hasNext, true);
    assert.equal(out.items.length, 2);
  });
  test('list: an empty result is a clean empty page', async () => {
    aggregateResults.push([{ items: [], total: [] }]);
    assert.deepEqual(await questions.listQuestions(viewer, {}), { items: [], page: 1, limit: 20, total: 0, hasNext: false });
    aggregateResults.push([]);
    assert.equal((await questions.listQuestions(viewer, {})).total, 0);
  });
  test('list: items are built field by field, so even an author field in the data cannot leak', async () => {
    aggregateResults.push([{ items: [row({ author: 'u-secret', authorEmail: 'secret@rvce.edu.in', isAnonymous: true })], total: [{ n: 1 }] }]);
    const out = await questions.listQuestions(viewer, {});
    const json = JSON.stringify(out);
    assert.equal(json.includes('u-secret') || json.includes('secret@'), false);
    assert.deepEqual(Object.keys(out.items[0]).sort(), ['company', 'companySlug', 'createdAt', 'difficulty', 'id', 'outcome', 'postId', 'roundId', 'roundType', 'text', 'topics', 'year']);
  });
  test('frequent: groups repeats across the hub, honouring minCount and limit', async () => {
    aggregateResults.push([
      { text: 'Explain ACID properties', topics: ['dbms'], company: 'TCS', companySlug: 'tcs', year: 2026, postId: 'p1' },
      { text: 'explain acid properties?', topics: ['dbms'], company: 'TCS Digital', companySlug: 'tcs-digital', year: 2025, postId: 'p2' },
      { text: 'A one-off question', topics: [], company: 'TCS', companySlug: 'tcs', year: 2025, postId: 'p3' },
    ]);
    const out = await questions.frequentQuestions(viewer, { minCount: 2, limit: 20 });
    assert.deepEqual(out.items.map((g) => [g.text, g.count]), [['Explain ACID properties', 2]]);
    assert.equal(out.scanned, 3);
    assert.equal(out.truncated, false);
  });
  test('frequent: says so when the scan hit its cap', async () => {
    aggregateResults.push(Array.from({ length: FREQUENT_SCAN_CAP }, (_, i) => ({ text: `Question ${i}`, postId: `p${i}`, topics: [] })));
    assert.equal((await questions.frequentQuestions(viewer, {})).truncated, true);
  });
});
