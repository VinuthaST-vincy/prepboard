// Everything about turning the write-a-post form into the API body and back, with no React in it,
// so every rule can be tested directly. The limits mirror server/src/models/Post.js; the server
// repeats every check and stays the authority.

export const LIMITS = Object.freeze({
  company: 60, role: 80, summary: 1000, overallTips: 3000, maxRounds: 10, roundTitle: 80, roundDescription: 4000,
  roundTips: 1500, maxQuestionsPerRound: 20, questionText: 500, maxTopics: 8, minYear: 2015,
});

const TAG_PATTERN = /^[a-z0-9][a-z0-9+#.\- ]{0,29}$/;

let counter = 0;
const uid = () => `k${(counter += 1)}`; // stable React keys for rows that have no id yet

export const emptyQuestion = () => ({ key: uid(), text: '', topics: '' });
export const emptyRound = () => ({ key: uid(), id: undefined, type: 'technical', title: '', difficulty: '', durationMin: '', description: '', tips: '', questions: [] });
export const emptyPost = (year = new Date().getFullYear()) => ({
  company: '', role: '', year: String(year), outcome: '', difficulty: '', drive: '', ctcLpa: '', isAnonymous: false,
  summary: '', overallTips: '', rounds: [emptyRound()],
});

/** "Linked List, DSA ,dsa" -> ["linked list", "dsa"]: lower-case, single spaces, no blanks, no repeats. */
export function parseTopics(input) {
  const seen = new Set();
  for (const raw of String(input ?? '').split(/[,\n]/)) {
    const t = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    if (t) seen.add(t);
  }
  return [...seen];
}

/** A post as the API returned it -> form state (for editing). Round ids are kept so each round keeps its Q&A. */
export function fromPost(p) {
  return {
    company: p.company ?? '', role: p.role ?? '', year: String(p.year ?? ''), outcome: p.outcome ?? '', difficulty: p.difficulty ?? '',
    drive: p.drive ?? '', ctcLpa: p.ctcLpa == null ? '' : String(p.ctcLpa), isAnonymous: Boolean(p.isAnonymous),
    summary: p.summary ?? '', overallTips: p.overallTips ?? '',
    rounds: (p.rounds ?? []).map((r) => ({
      key: uid(), id: r.id, type: r.type, title: r.title ?? '', difficulty: r.difficulty ?? '',
      durationMin: r.durationMin == null ? '' : String(r.durationMin), description: r.description ?? '', tips: r.tips ?? '',
      questions: (r.questions ?? []).map((q) => ({ key: uid(), text: q.text, topics: (q.topics ?? []).join(', ') })),
    })),
  };
}

const filled = (s) => String(s ?? '').trim() !== '';
const questionsOf = (round) => round.questions.filter((q) => filled(q.text));

/**
 * Form state -> request body. Blank optional fields are left out (the server rejects empty values for
 * some of them). On create, round ids are never sent (the server's create schema forbids them); on edit
 * they are, so each round keeps its identity and its question threads.
 */
export function toPayload(form, { editing = false } = {}) {
  const body = {
    company: form.company.trim(),
    role: form.role.trim(),
    year: Number(form.year),
    outcome: form.outcome,
    difficulty: form.difficulty,
    isAnonymous: Boolean(form.isAnonymous),
    summary: form.summary.trim(),
    rounds: form.rounds.map((r) => {
      const out = { type: r.type };
      if (editing && r.id) out.id = r.id;
      if (filled(r.title)) out.title = r.title.trim();
      if (r.difficulty) out.difficulty = r.difficulty;
      if (filled(r.durationMin)) out.durationMin = Number(r.durationMin);
      if (filled(r.description)) out.description = r.description.trim();
      if (filled(r.tips)) out.tips = r.tips.trim();
      const qs = questionsOf(r).map((q) => {
        const topics = parseTopics(q.topics);
        return topics.length ? { text: q.text.trim(), topics } : { text: q.text.trim() };
      });
      if (qs.length) out.questions = qs;
      return out;
    }),
  };
  if (form.drive) body.drive = form.drive;
  if (filled(form.ctcLpa)) body.ctcLpa = Number(form.ctcLpa);
  else if (editing) body.ctcLpa = null; // lets an author remove a figure they entered
  if (filled(form.overallTips)) body.overallTips = form.overallTips.trim();
  else if (editing) body.overallTips = '';
  return body;
}

/** Problems keyed the way the server reports them ("rounds.0.questions.1.text"). Empty object = fine. */
export function validatePost(form, now = new Date()) {
  const e = {};
  const company = form.company.trim();
  if (company.length < 2) e.company = 'Enter the company name';
  else if (company.length > LIMITS.company) e.company = `At most ${LIMITS.company} characters`;
  else if (!/[a-z0-9]/i.test(company)) e.company = 'Company name must contain letters or numbers';

  const role = form.role.trim();
  if (role.length < 2) e.role = 'Enter the role you interviewed for';
  else if (role.length > LIMITS.role) e.role = `At most ${LIMITS.role} characters`;

  const year = Number(form.year);
  if (!Number.isInteger(year) || year < LIMITS.minYear || year > now.getFullYear() + 1) e.year = 'Choose the year of the interview';
  if (!form.outcome) e.outcome = 'Choose the outcome';
  if (!form.difficulty) e.difficulty = 'Choose the overall difficulty';

  if (filled(form.ctcLpa)) {
    const n = Number(form.ctcLpa);
    if (!Number.isFinite(n) || n < 0 || n > 500) e.ctcLpa = 'Enter the package in LPA, between 0 and 500';
  }

  const summary = form.summary.trim();
  if (summary.length < 20) e.summary = 'Write at least 20 characters';
  else if (summary.length > LIMITS.summary) e.summary = `At most ${LIMITS.summary} characters`;
  if (form.overallTips.trim().length > LIMITS.overallTips) e.overallTips = `At most ${LIMITS.overallTips} characters`;

  if (form.rounds.length < 1) e.rounds = 'Add at least one round';
  if (form.rounds.length > LIMITS.maxRounds) e.rounds = `At most ${LIMITS.maxRounds} rounds`;

  form.rounds.forEach((r, i) => {
    const at = (k) => `rounds.${i}.${k}`;
    const qs = questionsOf(r);
    if (r.title.trim().length > LIMITS.roundTitle) e[at('title')] = `At most ${LIMITS.roundTitle} characters`;
    if (filled(r.durationMin)) {
      const d = Number(r.durationMin);
      if (!Number.isInteger(d) || d < 5 || d > 600) e[at('durationMin')] = 'Enter whole minutes, between 5 and 600';
    }
    const description = r.description.trim();
    if (description.length > LIMITS.roundDescription) e[at('description')] = `At most ${LIMITS.roundDescription} characters`;
    else if (description.length < 10 && qs.length === 0) e[at('description')] = 'Describe the round (10+ characters) or add a question';
    if (r.tips.trim().length > LIMITS.roundTips) e[at('tips')] = `At most ${LIMITS.roundTips} characters`;
    if (qs.length > LIMITS.maxQuestionsPerRound) e[at('questions')] = `At most ${LIMITS.maxQuestionsPerRound} questions per round`;

    r.questions.forEach((q, j) => {
      if (!filled(q.text)) return; // a blank row is simply ignored
      const text = q.text.trim();
      if (text.length < 3) e[at(`questions.${j}.text`)] = 'Write at least 3 characters';
      else if (text.length > LIMITS.questionText) e[at(`questions.${j}.text`)] = `At most ${LIMITS.questionText} characters`;
      const topics = parseTopics(q.topics);
      if (topics.length > LIMITS.maxTopics) e[at(`questions.${j}.topics`)] = `At most ${LIMITS.maxTopics} topics`;
      else if (topics.some((t) => !TAG_PATTERN.test(t))) e[at(`questions.${j}.topics`)] = 'Topics use letters, numbers, spaces and + # . - (max 30 characters each)';
    });
  });
  return e;
}

/** First message for a field or anything beneath it ("rounds.1" covers "rounds.1.description"). */
export function errorFor(errors, key) {
  if (errors[key]) return errors[key];
  const prefix = `${key}.`;
  for (const k of Object.keys(errors)) if (k.startsWith(prefix)) return errors[k];
  return undefined;
}

/** Compares two form states by what would be sent, ignoring React keys. Used for "unsaved changes". */
export const sameForm = (a, b) => JSON.stringify(toPayload(a, { editing: true })) === JSON.stringify(toPayload(b, { editing: true }));
