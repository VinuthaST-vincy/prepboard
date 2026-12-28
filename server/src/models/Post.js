import mongoose from 'mongoose';
import { slugify } from '../utils/text.js';

export const DRIVE_TYPES = Object.freeze(['on_campus', 'off_campus', 'pool_campus']);
export const OUTCOMES = Object.freeze(['selected', 'rejected', 'waitlisted', 'not_disclosed']);
export const DIFFICULTIES = Object.freeze(['easy', 'medium', 'hard']);
export const ROUND_TYPES = Object.freeze([
  'online_assessment',
  'aptitude',
  'coding',
  'technical',
  'managerial',
  'hr',
  'group_discussion',
  'case_study',
  'other',
]);
export const POST_STATUS = Object.freeze(['published', 'removed']);

// Single source of truth for size limits: the validators import these too.
export const LIMITS = Object.freeze({
  company: 60,
  role: 80,
  summary: 1000,
  overallTips: 3000,
  maxRounds: 10,
  roundTitle: 80,
  roundDescription: 4000,
  roundTips: 1500,
  maxQuestionsPerRound: 20,
  questionText: 500,
  maxTopicsPerQuestion: 8,
  minYear: 2015,
});

/**
 * Each question is its own sub-document with its own _id and topic tags. Step 5's question bank
 * reads them with an aggregation ($unwind), so no separate collection or data migration is needed.
 */
const questionSchema = new mongoose.Schema({
  text: { type: String, required: true, trim: true, maxlength: LIMITS.questionText },
  topics: { type: [String], default: [] },
});

const roundSchema = new mongoose.Schema({
  type: { type: String, enum: ROUND_TYPES, required: true },
  title: { type: String, trim: true, maxlength: LIMITS.roundTitle },
  difficulty: { type: String, enum: DIFFICULTIES },
  durationMin: { type: Number, min: 5, max: 600 },
  description: { type: String, maxlength: LIMITS.roundDescription, default: '' },
  questions: { type: [questionSchema], default: [] },
  tips: { type: String, maxlength: LIMITS.roundTips, default: '' },
});

const postSchema = new mongoose.Schema(
  {
    // The real author is ALWAYS stored (needed for moderation and the Verified Author badge).
    // Whether it is shown is decided only in utils/postPresenter.js.
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    isAnonymous: { type: Boolean, default: false },

    company: { type: String, required: true, trim: true, maxlength: LIMITS.company },
    companySlug: { type: String, required: true }, // derived in pre-validate; never set by clients
    role: { type: String, required: true, trim: true, maxlength: LIMITS.role },
    ctcLpa: { type: Number, min: 0, max: 500 },
    drive: { type: String, enum: DRIVE_TYPES, default: 'on_campus' },
    outcome: { type: String, enum: OUTCOMES, required: true },
    year: { type: Number, required: true, min: LIMITS.minYear },
    difficulty: { type: String, enum: DIFFICULTIES, required: true },

    summary: { type: String, required: true, maxlength: LIMITS.summary },
    overallTips: { type: String, maxlength: LIMITS.overallTips, default: '' },
    rounds: {
      type: [roundSchema],
      validate: {
        validator: (rounds) => rounds.length >= 1 && rounds.length <= LIMITS.maxRounds,
        message: `A post needs between 1 and ${LIMITS.maxRounds} rounds`,
      },
    },

    topics: { type: [String], default: [] }, // derived: union of every question's topics (for filtering)

    // Counters owned by later steps (votes, comments). Present now so no migration is needed later.
    helpfulCount: { type: Number, default: 0, min: 0 },
    commentCount: { type: Number, default: 0, min: 0 },

    status: { type: String, enum: POST_STATUS, default: 'published' },
    editedAt: { type: Date },
    removedAt: { type: Date },
    removedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

// Keep derived fields consistent no matter how a post is created or edited.
postSchema.pre('validate', function deriveFields() {
  if (this.company) this.companySlug = slugify(this.company);
  const seen = new Set();
  for (const round of this.rounds ?? []) {
    for (const q of round.questions ?? []) for (const t of q.topics ?? []) seen.add(t);
  }
  this.topics = [...seen];
});

postSchema.index({ status: 1, createdAt: -1 });
postSchema.index({ companySlug: 1, status: 1, createdAt: -1 });
postSchema.index({ author: 1, status: 1, createdAt: -1 });
postSchema.index({ topics: 1 });
postSchema.index({ year: 1 });

// Free-text search. default_language 'none' = no stemming and no stop-word list, so short technical
// words ("IT", "OS", "DP") are searchable and results are predictable.
postSchema.index(
  {
    company: 'text',
    role: 'text',
    topics: 'text',
    summary: 'text',
    'rounds.title': 'text',
    'rounds.questions.text': 'text',
  },
  {
    name: 'post_text',
    default_language: 'none',
    weights: { company: 10, role: 6, topics: 4, summary: 3, 'rounds.title': 2, 'rounds.questions.text': 1 },
  },
);

export const Post = mongoose.model('Post', postSchema);
