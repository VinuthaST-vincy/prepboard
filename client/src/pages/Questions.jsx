import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { frequentQuestions, listQuestions } from '../api/companies.js';
import { ROUND_TYPES, formatDate, outcomeLabel, roundTypeLabel } from '../lib/labels.js';

const FILTERS = ['q', 'company', 'roundType', 'topic', 'year'];

function Filters({ params, frequent, onApply }) {
  const [v, setV] = useState(() => Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])));
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form className="filters" role="search" onSubmit={(e) => { e.preventDefault(); onApply(v); }}>
      {!frequent && (<><label htmlFor="qb-q">Search the questions</label><input id="qb-q" value={v.q} onChange={set('q')} /></>)}
      <label htmlFor="qb-company">Company</label>
      <input id="qb-company" value={v.company} onChange={set('company')} />
      <label htmlFor="qb-round">Round</label>
      <select id="qb-round" value={v.roundType} onChange={set('roundType')}>
        <option value="">Any round</option>
        {ROUND_TYPES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      <label htmlFor="qb-topic">Topic</label>
      <input id="qb-topic" value={v.topic} onChange={set('topic')} />
      <label htmlFor="qb-year">Year</label>
      <input id="qb-year" inputMode="numeric" value={v.year} onChange={set('year')} />
      <button type="submit" className="btn">Apply filters</button>
    </form>
  );
}

/** Every question students reported, or the ones asked again and again. The address holds the filters. */
export default function Questions() {
  const [params, setParams] = useSearchParams();
  const frequent = params.get('view') === 'frequent';
  const page = Number(params.get('page') ?? 1) || 1;
  const key = params.toString();
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    const view = frequent ? 'frequent' : 'all';
    setState((s) => (s.view === view ? { ...s, status: 'loading' } : { status: 'loading' })); // the two lists have different shapes
    const query = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? '']));
    const run = frequent ? frequentQuestions(query) : listQuestions({ ...query, page });
    run.then(
      (r) => !ignore && setState({ status: 'ok', view, ...r }),
      (e) => !ignore && setState({ status: 'error', message: e.message }),
    );
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const apply = (values, extra = {}) => {
    const out = {};
    for (const k of FILTERS) {
      const val = (values[k] ?? '').trim();
      if (val) out[k] = val;
    }
    if (frequent) out.view = 'frequent';
    Object.assign(out, extra);
    setParams(out);
  };
  const current = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? '']));
  // Never draw one view's rows with the other view's layout (for example for a frame while switching).
  const rows = state.view === (frequent ? 'frequent' : 'all') ? state.items : undefined;

  return (
    <main className="page">
      <h1>Question bank</h1>
      <div className="actions" role="group" aria-label="View">
        <button type="button" className="btn btn-quiet" aria-pressed={!frequent} onClick={() => setParams({ ...Object.fromEntries(Object.entries(current).filter(([k, v]) => v && k !== 'q')) })}>All questions</button>
        <button type="button" className="btn btn-quiet" aria-pressed={frequent} onClick={() => setParams({ ...Object.fromEntries(Object.entries(current).filter(([k, v]) => v && k !== 'q')), view: 'frequent' })}>Asked most often</button>
      </div>
      <Filters key={key} params={params} frequent={frequent} onApply={(v) => apply(v)} />

      {state.status === 'loading' && !rows && <p className="muted">Loading…</p>}
      {state.status === 'error' && (
        <div className="notice error" role="alert">
          <p>Couldn't load the questions. {state.message}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {state.status === 'ok' && rows?.length === 0 && (
        <p className="muted">{frequent ? 'No question has been reported by two different students for these filters.' : 'No questions match these filters.'}</p>
      )}
      {state.status === 'ok' && state.truncated && <p className="notice info">Only the most recent posts were checked.</p>}

      {rows?.length > 0 && !frequent && (
        <ul className="questions-list" aria-label="Questions">
          {rows.map((q) => (
            <li key={`${q.postId}-${q.id}`} className="card">
              <p className="prose">{q.text}</p>
              <p className="meta">
                {[q.company, roundTypeLabel(q.roundType), q.year, outcomeLabel(q.outcome), formatDate(q.createdAt)].filter(Boolean).join(' · ')}
              </p>
              {q.topics.length > 0 && <p className="meta">Topics: {q.topics.join(', ')}</p>}
              <Link to={`/posts/${q.postId}`}>Read the full experience</Link>
            </li>
          ))}
        </ul>
      )}
      {rows?.length > 0 && frequent && (
        <ol className="questions-list" aria-label="Questions asked most often">
          {rows.map((q) => (
            <li key={q.text} className="card">
              <p className="prose">{q.text}</p>
              <p className="meta">
                Asked in {q.count} posts{q.lastYear ? ` · last in ${q.lastYear}` : ''}
                {q.companies.length > 0 && ` · ${q.companies.map((c) => c.name).join(', ')}`}
              </p>
              {q.topics.length > 0 && <p className="meta">Topics: {q.topics.join(', ')}</p>}
              <Link to={`/posts/${q.postIds[0]}`}>See one example</Link>
            </li>
          ))}
        </ol>
      )}

      {state.status === 'ok' && !frequent && (page > 1 || state.hasNext) && (
        <nav className="pager" aria-label="Pages">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => apply(current, page > 2 ? { page: String(page - 1) } : {})}>Previous</button>
          <span>Page {page}</span>
          <button type="button" className="btn" disabled={!state.hasNext} onClick={() => apply(current, { page: String(page + 1) })}>Next</button>
        </nav>
      )}
    </main>
  );
}
