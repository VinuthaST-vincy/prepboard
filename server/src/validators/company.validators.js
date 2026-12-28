import { z } from 'zod';
import { text } from './common.js';
import { tag } from './post.validators.js';
import { ROUND_TYPES } from '../models/Post.js';
import { COMPANY_LIMITS as C } from '../models/Company.js';
import { slugify } from '../utils/text.js';

// No .default() in the body schemas (see post.validators.js). Query defaults are fine: queries are never partial.

const hasLettersOrDigits = { message: 'Must contain letters or numbers (a-z, 0-9)' };
const companyName = text(C.nameMax, { min: C.nameMin, label: 'Company name' }).refine((n) => slugify(n).length > 0, hasLettersOrDigits);
const aliases = z
  .array(text(C.nameMax, { min: C.nameMin, label: 'Alias' }).refine((n) => slugify(n).length > 0, hasLettersOrDigits))
  .max(C.maxAliases, `At most ${C.maxAliases} merged names`);

// strictObject: slug, aliasSlugs, createdBy and the like can never be sent by a client.
export const createCompanySchema = z.strictObject({ name: companyName, aliases: aliases.optional() });

export const updateCompanySchema = z
  .strictObject({ name: companyName, aliases })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Send at least one field to change' });

const page = z.coerce.number().int().min(1).max(200).default(1);
const limit = z.coerce.number().int().min(1).max(50).default(20);

export const companyListQuerySchema = z.object({
  q: text(60).optional(),
  sort: z.enum(['popular', 'name']).optional(),
  page,
  limit,
});

const questionFilters = {
  company: text(60).optional(),
  topic: tag.optional(),
  roundType: z.enum(ROUND_TYPES).optional(),
  year: z.coerce.number().int().min(2015).max(2100).optional(),
};

export const questionListQuerySchema = z.object({ ...questionFilters, q: text(100).optional(), page, limit });

export const frequentQuestionsQuerySchema = z.object({
  ...questionFilters,
  minCount: z.coerce.number().int().min(1).max(50).default(2),
  limit,
});
