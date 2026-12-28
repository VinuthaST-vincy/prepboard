import mongoose from 'mongoose';
import { slugify } from '../utils/text.js';

export const COMPANY_LIMITS = Object.freeze({ nameMin: 2, nameMax: 60, maxAliases: 10 });

/**
 * A company "hub" record, created ONLY by moderators, to merge spelling variants of one company
 * ("TCS", "TCS Digital", "Tata Consultancy Services") into a single hub.
 *
 * Posts are never rewritten: each keeps its own `companySlug`. A hub simply says "these slugs belong
 * together". Companies nobody has merged need no record at all; their hub is derived from the posts.
 *
 *   slug        the hub's address (/api/companies/:slug). Set once from the name, never changes.
 *   name        the display name (can be renamed later).
 *   aliases     display names of the merged variants.
 *   aliasSlugs  the same variants as slugs: what the posts are matched against. Derived, never sent by clients.
 */
const companySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: COMPANY_LIMITS.nameMin, maxlength: COMPANY_LIMITS.nameMax },
    slug: { type: String, required: true, immutable: true },
    aliases: { type: [String], default: [] },
    aliasSlugs: { type: [String], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

/**
 * The merged variants of a hub: trimmed display names, de-duplicated by slug, never the hub's own slug.
 * One function, used by the model hook and by the service (which must check the SAME slugs for conflicts).
 */
export function deriveAliases(ownSlug, rawAliases = []) {
  const seen = new Set([ownSlug]);
  const aliases = [];
  const aliasSlugs = [];
  for (const raw of rawAliases) {
    const slug = slugify(raw);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    aliases.push(String(raw).trim());
    aliasSlugs.push(slug);
  }
  return { aliases, aliasSlugs };
}

// Synchronous on purpose (Mongoose 9 hooks): runs on every save, so the derived fields cannot go stale.
companySchema.pre('validate', function derive() {
  if (!this.slug && typeof this.name === 'string') this.slug = slugify(this.name);
  const { aliases, aliasSlugs } = deriveAliases(this.slug, this.aliases);
  this.aliases = aliases;
  this.aliasSlugs = aliasSlugs;
});

companySchema.index({ slug: 1 }, { unique: true });
companySchema.index({ aliasSlugs: 1 }); // lookups only; uniqueness across hubs is checked in the service

export const Company = mongoose.model('Company', companySchema);
