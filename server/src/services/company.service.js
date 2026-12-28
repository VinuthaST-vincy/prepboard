import { AppError } from '../utils/AppError.js';
import { slugify } from '../utils/text.js';
import { Post } from '../models/Post.js';
import { Company, deriveAliases } from '../models/Company.js';
import { COMPANY_GROUPS_PIPELINE, foldCompanyGroups, filterAndSortHubs, computeCompanyStats } from '../utils/companyStats.js';
import { audit } from './audit.service.js';

export const HUB_POST_CAP = 2000; // most posts one hub's statistics are computed from (far above campus scale)
const HUB_SELECT = 'company companySlug outcome difficulty drive year ctcLpa topics rounds.type rounds.questions.text rounds.questions.topics';

const notFound = () => AppError.notFound('Company not found');
const present = (c) => ({ slug: c.slug, name: c.name, aliases: c.aliases ?? [], createdAt: c.createdAt });

const findRecord = (slug) => Company.findOne({ $or: [{ slug }, { aliasSlugs: slug }] }).lean();

/**
 * Every slug that belongs to the same hub as this company name or slug (the hub's own plus its merged
 * variants). With no merge record it is just the name's own slug. Used by the feed filter, the hub
 * page and the question bank, so a merge applies everywhere at once.
 */
export async function resolveCompanySlugs(nameOrSlug) {
  const slug = slugify(nameOrSlug);
  const record = slug ? await findRecord(slug) : null;
  return record ? [record.slug, ...(record.aliasSlugs ?? [])] : [slug];
}

/** All hubs with at least one published post: searchable, sortable, paged. */
export async function listCompanies(_viewer, query = {}) {
  const [groups, records] = await Promise.all([Post.aggregate([...COMPANY_GROUPS_PIPELINE]), Company.find({}).lean()]);
  const hubs = filterAndSortHubs(foldCompanyGroups(groups, records), query);

  const page = query.page ?? 1;
  const limit = query.limit ?? 20;
  const skip = (page - 1) * limit;
  return { items: hubs.slice(skip, skip + limit), page, limit, total: hubs.length, hasNext: skip + limit < hubs.length };
}

/** One hub: its identity, and statistics over its published posts. Asking by a merged variant's slug works too. */
export async function getCompanyHub(_viewer, slug) {
  const record = await findRecord(slug);
  const slugs = record ? [record.slug, ...(record.aliasSlugs ?? [])] : [slug];

  const posts = await Post.find({ companySlug: { $in: slugs }, status: 'published' })
    .select(HUB_SELECT)
    .sort({ createdAt: -1, _id: -1 })
    .limit(HUB_POST_CAP)
    .lean();
  if (!record && !posts.length) throw notFound();

  return {
    company: {
      slug: record?.slug ?? slug,
      name: record?.name ?? posts[0].company,
      aliases: record?.aliases ?? [],
      isMerged: Boolean(record),
    },
    stats: computeCompanyStats(posts),
    truncated: posts.length >= HUB_POST_CAP,
  };
}

/** Another hub that already uses one of these slugs (as its own slug or as a merged variant), if any. */
async function findConflict(slugs, exceptId) {
  const filter = { $or: [{ slug: { $in: slugs } }, { aliasSlugs: { $in: slugs } }] };
  if (exceptId) filter._id = { $ne: exceptId };
  return Company.findOne(filter).lean();
}

const conflictError = (other) =>
  new AppError(409, `That name is already part of the "${other.name}" hub`, 'COMPANY_CONFLICT');

// ---- Staff only (moderator / admin); the routes enforce the role ----

export async function createCompany(viewer, input, ctx) {
  const slug = slugify(input.name);
  const { aliases, aliasSlugs } = deriveAliases(slug, input.aliases ?? []);

  const other = await findConflict([slug, ...aliasSlugs]);
  if (other) throw conflictError(other);

  let created;
  try {
    created = await Company.create({ name: input.name, aliases, createdBy: viewer._id }); // slug and aliasSlugs are derived by the model
  } catch (err) {
    if (err?.code === 11000) throw new AppError(409, 'A hub with that name already exists', 'COMPANY_CONFLICT');
    throw err;
  }
  await audit(ctx, 'company_created', { actor: viewer._id, email: viewer.email, meta: { slug: created.slug, aliases: aliasSlugs } });
  return present(created);
}

export async function updateCompany(viewer, slug, changes, ctx) {
  const record = await Company.findOne({ slug });
  if (!record) throw notFound();

  if (changes.aliases) {
    const { aliasSlugs } = deriveAliases(record.slug, changes.aliases);
    const other = await findConflict(aliasSlugs, record._id);
    if (other) throw conflictError(other);
  }
  record.set(changes); // the pre-validate hook re-derives aliasSlugs; slug is immutable
  await record.save();
  await audit(ctx, 'company_updated', { actor: viewer._id, email: viewer.email, meta: { slug: record.slug, changed: Object.keys(changes) } });
  return present(record);
}

/** Un-merge: removes only the hub record. Posts are untouched and fall back to their own slugs. */
export async function deleteCompany(viewer, slug, ctx) {
  const record = await Company.findOne({ slug });
  if (!record) throw notFound();
  await Company.deleteOne({ _id: record._id });
  await audit(ctx, 'company_deleted', { actor: viewer._id, email: viewer.email, meta: { slug: record.slug, aliases: record.aliasSlugs } });
}
