import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { DIFFICULTIES, DRIVES, OUTCOMES, ROUND_TYPES } from '../lib/labels.js';
import { LIMITS, emptyQuestion, emptyRound, errorFor, sameForm, toPayload, validatePost } from '../lib/postForm.js';
import { Checkbox, Field, Notice, Select, TextArea, useSubmit } from './form.jsx';

const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: thisYear + 1 - 2015 + 1 }, (_, i) => thisYear + 1 - i);

const focusFirstInvalid = () => setTimeout(() => document.querySelector('[aria-invalid="true"]')?.focus(), 0);

/**
 * The write / edit form. `initial` is the starting state (blank, or an existing post for editing);
 * `onSubmit(body)` receives the exact request body and should throw an ApiError on failure.
 * Server messages are shown beside the field they belong to; client checks only save a round trip.
 */
export default function PostForm({ initial, editing = false, onSubmit, submitLabel, cancelTo }) {
  const [form, setForm] = useState(initial);
  const [local, setLocal] = useState({});
  const baseline = useRef(initial);
  const submitted = useRef(false);
  const dirty = useMemo(() => !sameForm(form, baseline.current), [form]);

  // Warn before the tab is closed with unsaved work.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      if (submitted.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const { run, pending, error, fieldErrors } = useSubmit(async () => {
    const problems = validatePost(form);
    setLocal(problems);
    if (Object.keys(problems).length) {
      focusFirstInvalid();
      return;
    }
    submitted.current = true;
    try {
      await onSubmit(toPayload(form, { editing }));
    } catch (err) {
      submitted.current = false;
      focusFirstInvalid();
      throw err;
    }
  });

  const errors = { ...fieldErrors, ...local };
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const patchRound = (i, patch) => setForm((f) => ({ ...f, rounds: f.rounds.map((r, n) => (n === i ? { ...r, ...patch } : r)) }));
  const patchQuestion = (i, j, patch) =>
    setForm((f) => ({ ...f, rounds: f.rounds.map((r, n) => (n === i ? { ...r, questions: r.questions.map((q, m) => (m === j ? { ...q, ...patch } : q)) } : r)) }));
  const moveRound = (i, by) =>
    setForm((f) => {
      const rounds = [...f.rounds];
      [rounds[i], rounds[i + by]] = [rounds[i + by], rounds[i]];
      return { ...f, rounds };
    });

  const allowBlankDrive = !initial.drive; // a drive type that was set can be changed, not removed

  return (
    <form onSubmit={run} noValidate className="post-form">
      <Notice kind="error">{error}</Notice>

      <fieldset className="card">
        <legend>The interview</legend>
        <Field label="Company" value={form.company} onChange={set('company')} error={errors.company} maxLength={LIMITS.company + 20} />
        <Field label="Role" value={form.role} onChange={set('role')} error={errors.role} />
        <Select label="Year of the interview" value={form.year} onChange={set('year')} error={errors.year}>
          {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
        </Select>
        <Select label="Outcome" value={form.outcome} onChange={set('outcome')} error={errors.outcome}>
          <option value="">Choose…</option>
          {OUTCOMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Select label="Overall difficulty" value={form.difficulty} onChange={set('difficulty')} error={errors.difficulty}>
          <option value="">Choose…</option>
          {DIFFICULTIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Select label="Type of drive (optional)" value={form.drive} onChange={set('drive')} error={errors.drive}>
          {allowBlankDrive && <option value="">Not specified</option>}
          {DRIVES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Field label="Package in LPA (optional)" inputMode="decimal" value={form.ctcLpa} onChange={set('ctcLpa')} error={errors.ctcLpa} hint="For example 7.5. Leave blank if you would rather not say." />
      </fieldset>

      <fieldset className="card">
        <legend>Your story</legend>
        <TextArea
          label="Summary"
          rows={4}
          value={form.summary}
          onChange={set('summary')}
          error={errors.summary}
          hint={`${form.summary.trim().length} / ${LIMITS.summary}. A short overview of how the process went.`}
        />
        <TextArea label="Overall tips (optional)" rows={4} value={form.overallTips} onChange={set('overallTips')} error={errors.overallTips} hint="What would you tell the next student?" />
      </fieldset>

      <h2>Rounds</h2>
      {errors.rounds && typeof errors.rounds === 'string' && <p className="error">{errors.rounds}</p>}
      {form.rounds.map((round, i) => {
        const roundError = errors[`rounds.${i}`]; // the server reports "needs content" for the whole round
        return (
          <fieldset className="card round-form" key={round.key}>
            <legend>Round {i + 1}</legend>
            {roundError && <p className="error">{roundError}</p>}
            <Select label="Type" value={round.type} onChange={(e) => patchRound(i, { type: e.target.value })} error={errors[`rounds.${i}.type`]}>
              {ROUND_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
            <Field label="Title (optional)" value={round.title} onChange={(e) => patchRound(i, { title: e.target.value })} error={errors[`rounds.${i}.title`]} />
            <Select label="Difficulty (optional)" value={round.difficulty} onChange={(e) => patchRound(i, { difficulty: e.target.value })} error={errors[`rounds.${i}.difficulty`]}>
              <option value="">Not specified</option>
              {DIFFICULTIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
            <Field label="Duration in minutes (optional)" inputMode="numeric" value={round.durationMin} onChange={(e) => patchRound(i, { durationMin: e.target.value })} error={errors[`rounds.${i}.durationMin`]} />
            <TextArea
              label="What happened in this round"
              rows={4}
              value={round.description}
              onChange={(e) => patchRound(i, { description: e.target.value })}
              error={errors[`rounds.${i}.description`]}
              hint="At least 10 characters, unless you list questions below."
            />

            <h3>Questions asked</h3>
            {errorFor(errors, `rounds.${i}.questions`) && !errors[`rounds.${i}.questions.0.text`] && <p className="error">{errors[`rounds.${i}.questions`]}</p>}
            {round.questions.map((q, j) => (
              <div className="question-row" key={q.key}>
                <Field label={`Question ${j + 1}`} value={q.text} onChange={(e) => patchQuestion(i, j, { text: e.target.value })} error={errors[`rounds.${i}.questions.${j}.text`]} />
                <Field label={`Topics for question ${j + 1}`} value={q.topics} onChange={(e) => patchQuestion(i, j, { topics: e.target.value })} error={errorFor(errors, `rounds.${i}.questions.${j}.topics`)} hint="Separate with commas, for example dbms, sql" />
                <button type="button" className="btn btn-quiet" onClick={() => patchRound(i, { questions: round.questions.filter((_, m) => m !== j) })}>Remove question {j + 1}</button>
              </div>
            ))}
            <button type="button" className="btn" disabled={round.questions.length >= LIMITS.maxQuestionsPerRound} onClick={() => patchRound(i, { questions: [...round.questions, emptyQuestion()] })}>
              Add a question
            </button>

            <TextArea label="Tips for this round (optional)" rows={3} value={round.tips} onChange={(e) => patchRound(i, { tips: e.target.value })} error={errors[`rounds.${i}.tips`]} />

            <div className="round-actions">
              <button type="button" className="btn btn-quiet" disabled={i === 0} onClick={() => moveRound(i, -1)}>Move round {i + 1} up</button>
              <button type="button" className="btn btn-quiet" disabled={i === form.rounds.length - 1} onClick={() => moveRound(i, 1)}>Move round {i + 1} down</button>
              <button type="button" className="btn btn-quiet" disabled={form.rounds.length <= 1} onClick={() => setForm((f) => ({ ...f, rounds: f.rounds.filter((_, n) => n !== i) }))}>Remove round {i + 1}</button>
            </div>
          </fieldset>
        );
      })}
      <button type="button" className="btn" disabled={form.rounds.length >= LIMITS.maxRounds} onClick={() => setForm((f) => ({ ...f, rounds: [...f.rounds, emptyRound()] }))}>
        Add another round
      </button>

      <fieldset className="card">
        <legend>Privacy</legend>
        <Checkbox
          label="Post anonymously"
          checked={form.isAnonymous}
          onChange={set('isAnonymous')}
          hint="Other students will not see your name. Moderators can still see who wrote it, so abuse can be dealt with."
        />
      </fieldset>

      <div className="form-actions">
        <button className="btn btn-primary btn-inline" type="submit" disabled={pending}>{pending ? 'Saving…' : submitLabel}</button>
        <Link to={cancelTo} className="btn btn-quiet">Cancel</Link>
      </div>
    </form>
  );
}
