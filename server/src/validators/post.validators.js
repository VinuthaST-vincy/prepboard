import { z } from 'zod';
import { normalizeTag, slugify, TAG_PATTERN } from '../utils/text.js';
import { text, objectIdString } from './common.js';
import { DRIVE_TYPES, OUTCOMES, DIFFICULTIES, ROUND_TYPES, LIMITS } from '../models/Post.js';

// NOTE: no .default() anywhere in this file. Zod applies defaults inside partial schemas too, so a
// default here would silently overwrite fields on every edit. Defaults live in models/Post.js.

export const tag = z
  .string()
  .transform(normalizeTag)
  .pipe(z.string().regex(TAG_PATTERN, 'Topics use letters, numbers, spaces and + # . - (max 30 characters)'));

const tags = z
  .array(tag)
  .max(LIMITS.maxTopicsPerQuestion, `At most ${LIMITS.maxTopicsPerQuestion} topics per question`)
  .transform((list) => [...new Set(list)]);

const question = z.strictObject({
  text: text(LIMITS.questionText, { min: 3, label: 'Question' }),
  topics: tags.optional(),
});

const roundShape = {
  type: z.enum(ROUND_TYPES),
  title: text(LIMITS.roundTitle, { label: 'Round title' }).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  durationMin: z.number().int().min(5).max(600).optional(),
  description: text(LIMITS.roundDescription, { label: 'Round description' }).optional(),
  questions: z.array(question).max(LIMITS.maxQuestionsPerRound).optional(),
  tips: text(LIMITS.roundTips, { label: 'Round tips' }).optional(),
};
const roundHasContent = (r) => (r.description?.length ?? 0) >= 10 || (r.questions?.length ?? 0) > 0;
const roundNeedsContent = { message: 'Describe this round (10+ characters) or add at least one question' };

/** A round in a NEW post. Clients cannot choose ids. */
const round = z.strictObject(roundShape).refine(roundHasContent, roundNeedsContent);

/**
 * A round in an EDIT. It may carry the `id` it already has, so that its Q&A thread stays attached to
 * it (see utils/postRounds.js). A round sent without an id is treated as a new round.
 */
const roundOnEdit = z.strictObject({ ...roundShape, id: objectIdString.optional() }).refine(roundHasContent, roundNeedsContent);

const roundsOf = (item) =>
  z.array(item).min(1, 'Add at least one round').max(LIMITS.maxRounds, `At most ${LIMITS.maxRounds} rounds`);

// Fields a client may send. Everything else (author, status, helpfulCount, companySlug, topics, ...)
// is rejected by z.strictObject: clients can never set server-controlled fields.
const shape = {
  company: text(LIMITS.company, { min: 2, label: 'Company' }).refine((c) => slugify(c).length > 0, {
    message: 'Company name must contain letters or numbers (a-z, 0-9)',
  }),
  role: text(LIMITS.role, { min: 2, label: 'Role' }),
  ctcLpa: z
    .number()
    .min(0)
    .max(500)
    .transform((n) => Math.round(n * 100) / 100)
    .nullable()
    .optional(),
  drive: z.enum(DRIVE_TYPES).optional(),
  outcome: z.enum(OUTCOMES),
  year: z
    .number()
    .int()
    .min(LIMITS.minYear)
    .refine((y) => y <= new Date().getFullYear() + 1, { message: 'Year is too far in the future' }),
  difficulty: z.enum(DIFFICULTIES),
  summary: text(LIMITS.summary, { min: 20, label: 'Summary' }),
  overallTips: text(LIMITS.overallTips, { label: 'Overall tips' }).optional(),
  isAnonymous: z.boolean().optional(),
};

export const createPostSchema = z.strictObject({ ...shape, rounds: roundsOf(round) });

export const updatePostSchema = z
  .strictObject({ ...shape, rounds: roundsOf(roundOnEdit) })
  .partial()
  .refine((body) => Object.keys(body).length > 0, { message: 'Send at least one field to change' });

// ---------------------------------------------------------------- feed query string

const optionalText = (max) =>
  text(max).transform((s) => (s === '' ? undefined : s)).optional();

export const listQuerySchema = z.object({
  q: optionalText(100),
  company: optionalText(LIMITS.company),
  outcome: z.enum(OUTCOMES).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  drive: z.enum(DRIVE_TYPES).optional(),
  roundType: z.enum(ROUND_TYPES).optional(),
  year: z.coerce.number().int().min(LIMITS.minYear).max(2100).optional(),
  topic: tag.optional(),
  sort: z.enum(['relevance', 'latest', 'oldest', 'helpful']).optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** Query strings from forms often contain empty values ("?outcome="): treat them as "not set". */
export const dropEmptyValues = (query) => Object.fromEntries(Object.entries(query ?? {}).filter(([, v]) => v !== ''));
