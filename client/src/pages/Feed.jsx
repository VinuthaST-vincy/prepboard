import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { FEED_PARAMS, listMyPosts, listPosts } from '../api/posts.js';
import { DIFFICULTIES, DRIVES, OUTCOMES, ROUND_TYPES, SORTS } from '../lib/labels.js';
import { Field, Notice, Select } from '../components/form.jsx';
import PostCard from '../components/PostCard.jsx';

const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: thisYear + 1 - 2015 + 1 }, (_, i) => thisYear + 1 - i);
const TEXT_FILTERS = ['q', 'company', 'topic'];

const readPage = (sp) => {
  const n = Number(sp.get('page'));
  return Number.isInteger(n) && n >= 1 ? n : 1;
};

/**
 * The list of experiences. Every filter lives in the address bar (?company=TCS&outcome=selected), so a
 * filtered view can be bookmarked, shared, and the Back button works. `mine` switches the data source to
 * the person's own posts (anonymous ones included); the filters are the same.
 */
export default function Feed({ mine = false }) {
  const [sp, setSp] = useSearchParams();
  const location = useLocation();
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const qs = sp.toString();

  useEffect(() => {
    let ignore = false; // a slower, older answer must never overwrite a newer one
    setState((s) => (s.status === 'ok' ? { ...s, refreshing: true } : { status: 'loading' }));
    const params = Object.fromEntries(FEED_PARAMS.map((k) => [k, sp.get(k) ?? '']));
    params.page = readPage(sp);
    (mine ? listMyPosts : listPosts)(params).then(
      (data) => !ignore && setState({ status: 'ok', ...data }),
      (error) => !ignore && setState({ status: 'error', message: error.message }),
    );
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `qs` is the whole query string, `sp` is derived from it
  }, [qs, mine, attempt]);

  const change = (patch) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    next.delete('page'); // a new filter starts again from page 1
    setSp(next);
  };
  const goToPage = (page) => {
    const next = new URLSearchParams(sp);
    if (page > 1) next.set('page', String(page));
    else next.delete('page');
    setSp(next);
  };
  const submitText = (e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    change(Object.fromEntries(TEXT_FILTERS.map((k) => [k, String(data.get(k) ?? '').trim()])));
  };

  const filtered = FEED_PARAMS.some((k) => k !== 'page' && sp.get(k));
  const page = readPage(sp);
  const title = mine ? 'My posts' : 'Interview experiences';

  return (
    <main className="page">
      {!mine && !filtered && page === 1 && (
        <section className="hero" aria-label="Welcome">
          <p className="hero-title">Crack your campus interview with your seniors’ real experiences</p>
          <p className="hero-sub">Rounds, questions and tips shared by RVCE MCA students, company by company.</p>
          <Link to="/companies" className="btn btn-inline">Browse companies</Link>
          <Link to="/questions" className="btn btn-inline btn-ghost">Question bank</Link>
        </section>
      )}
      <div className="page-head">
        <h1>{title}</h1>
        <Link to="/posts/new" className="btn btn-primary btn-inline">Write a post</Link>
      </div>
      <Notice kind="info">{location.state?.notice}</Notice>

      <section className="card filters" aria-label="Search and filters">
        <form key={qs} onSubmit={submitText} className="filter-row">
          <Field label="Search" type="search" name="q" defaultValue={sp.get('q') ?? ''} placeholder="Words, a question, a topic" />
          <Field label="Company" name="company" defaultValue={sp.get('company') ?? ''} placeholder="Name, for example TCS" />
          <Field label="Topic" name="topic" defaultValue={sp.get('topic') ?? ''} placeholder="For example dbms" />
          <button type="submit" className="btn">Search</button>
        </form>
        <div className="filter-row">
          <Select label="Outcome" value={sp.get('outcome') ?? ''} onChange={(e) => change({ outcome: e.target.value })}>
            <option value="">Any</option>
            {OUTCOMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select label="Difficulty" value={sp.get('difficulty') ?? ''} onChange={(e) => change({ difficulty: e.target.value })}>
            <option value="">Any</option>
            {DIFFICULTIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select label="Drive" value={sp.get('drive') ?? ''} onChange={(e) => change({ drive: e.target.value })}>
            <option value="">Any</option>
            {DRIVES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select label="Round type" value={sp.get('roundType') ?? ''} onChange={(e) => change({ roundType: e.target.value })}>
            <option value="">Any</option>
            {ROUND_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select label="Year" value={sp.get('year') ?? ''} onChange={(e) => change({ year: e.target.value })}>
            <option value="">Any</option>
            {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
          </Select>
          <Select label="Sort by" value={sp.get('sort') ?? ''} onChange={(e) => change({ sort: e.target.value })}>
            {SORTS.map(([v, l]) => <option key={v || 'default'} value={v}>{l}</option>)}
          </Select>
        </div>
        {filtered && <button type="button" className="btn btn-quiet" onClick={() => setSp(new URLSearchParams())}>Clear all filters</button>}
      </section>

      <section aria-live="polite" aria-busy={state.status === 'loading' || Boolean(state.refreshing)}>
        {state.status === 'loading' && <p className="muted">Loading…</p>}
        {state.status === 'error' && (
          <div className="notice error" role="alert">
            {state.message} <button type="button" className="btn btn-quiet" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </div>
        )}
        {state.status === 'ok' && (
          <>
            <p className="muted result-count">{state.total} {state.total === 1 ? 'post' : 'posts'}{filtered ? ' match your filters' : ''}</p>
            {state.items.length === 0 ? (
              <div className="card empty">
                {filtered ? (
                  <><h2>Nothing matches</h2><p>Try fewer filters or a different word.</p></>
                ) : mine ? (
                  <><h2>You haven't written a post yet</h2><p>Share how your interview went and help the next student.</p></>
                ) : (
                  <><h2>No experiences yet</h2><p>Be the first to share one.</p></>
                )}
                <Link to="/posts/new" className="btn">Write a post</Link>
              </div>
            ) : (
              <div className={`post-list${state.refreshing ? ' stale' : ''}`}>
                {state.items.map((p) => <PostCard key={p.id} post={p} />)}
              </div>
            )}
            {(page > 1 || state.hasNext) && (
              <nav className="pager" aria-label="Pages">
                <button type="button" className="btn" disabled={page <= 1} onClick={() => goToPage(page - 1)}>Previous</button>
                <span>Page {page}</span>
                <button type="button" className="btn" disabled={!state.hasNext} onClick={() => goToPage(page + 1)}>Next</button>
              </nav>
            )}
          </>
        )}
      </section>
    </main>
  );
}
