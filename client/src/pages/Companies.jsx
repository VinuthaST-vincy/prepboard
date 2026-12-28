import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listCompanies } from '../api/companies.js';

export default function Companies() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const sort = params.get('sort') ?? '';
  const page = Number(params.get('page') ?? 1) || 1;
  const [text, setText] = useState(q);
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => setText(q), [q]);
  useEffect(() => {
    let ignore = false;
    setState((s) => ({ ...s, status: 'loading' }));
    listCompanies({ q, sort, page }).then(
      (r) => !ignore && setState({ status: 'ok', ...r }),
      (e) => !ignore && setState({ status: 'error', message: e.message }),
    );
    return () => {
      ignore = true;
    };
  }, [q, sort, page, attempt]);

  const apply = (next) => {
    const merged = { q, sort, ...next };
    const out = {};
    for (const [k, v] of Object.entries(merged)) if (v && String(v).trim()) out[k] = String(v).trim();
    setParams(out);
  };

  return (
    <main className="page">
      <h1>Companies</h1>
      <p className="intro">Every company students have written about, with what the interviews were like.</p>
      <form className="filters" role="search" onSubmit={(e) => { e.preventDefault(); apply({ q: text, page: '' }); }}>
        <label htmlFor="company-search">Search companies</label>
        <input id="company-search" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn">Search</button>
        <label htmlFor="company-sort">Order</label>
        <select id="company-sort" value={sort} onChange={(e) => apply({ sort: e.target.value, page: '' })}>
          <option value="">Most experiences</option>
          <option value="name">A to Z</option>
        </select>
      </form>

      {state.status === 'loading' && !state.items && <p className="muted">Loading…</p>}
      {state.status === 'error' && (
        <div className="notice error" role="alert">
          <p>Couldn't load the companies. {state.message}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {state.status === 'ok' && state.items.length === 0 && <p className="muted">{q ? `No company matches “${q}”.` : 'No experiences have been shared yet.'}</p>}
      {state.items?.length > 0 && (
        <ul className="company-list" aria-label="Companies">
          {state.items.map((c) => (
            <li key={c.slug} className="card">
              <h2><Link to={`/companies/${c.slug}`}>{c.name}</Link></h2>
              <p className="meta">
                {c.posts} {c.posts === 1 ? 'experience' : 'experiences'} · {c.selected} selected{c.latestYear ? ` · latest ${c.latestYear}` : ''}
              </p>
              {c.aliases?.length > 0 && <p className="meta">Also written as: {c.aliases.join(', ')}</p>}
            </li>
          ))}
        </ul>
      )}
      {state.status === 'ok' && (page > 1 || state.hasNext) && (
        <nav className="pager" aria-label="Pages">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => apply({ page: page > 2 ? String(page - 1) : '' })}>Previous</button>
          <span>Page {page}</span>
          <button type="button" className="btn" disabled={!state.hasNext} onClick={() => apply({ page: String(page + 1) })}>Next</button>
        </nav>
      )}
    </main>
  );
}
