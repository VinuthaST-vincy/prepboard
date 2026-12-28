import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getCompany } from '../api/companies.js';
import { difficultyLabel, driveLabel, roundTypeLabel } from '../lib/labels.js';
import { OUTCOMES } from '../lib/labels.js';

const Counts = ({ title, rows }) => {
  const shown = rows.filter(([, n]) => n > 0);
  if (!shown.length) return null;
  return (
    <section className="card" aria-label={title}>
      <h3>{title}</h3>
      <ul className="plain">{shown.map(([label, n]) => <li key={label}>{label}: <strong>{n}</strong></li>)}</ul>
    </section>
  );
};

export default function CompanyHub() {
  const { slug } = useParams();
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    setState({ status: 'loading' });
    getCompany(slug).then(
      (r) => !ignore && setState({ status: 'ok', ...r }),
      (e) => !ignore && setState({ status: e.status === 404 ? 'missing' : 'error', message: e.message }),
    );
    return () => {
      ignore = true;
    };
  }, [slug, attempt]);

  if (state.status === 'loading') return <main className="page"><p className="muted">Loading…</p></main>;
  if (state.status === 'missing') {
    return (
      <main className="center-screen">
        <h1>Company not found</h1>
        <p>No one has written about it yet.</p>
        <p><Link to="/companies">All companies</Link></p>
      </main>
    );
  }
  if (state.status === 'error') {
    return (
      <main className="center-screen">
        <h1>Couldn't load this company</h1>
        <p>{state.message}</p>
        <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
      </main>
    );
  }

  const { company, stats, truncated } = state;
  const name = encodeURIComponent(company.name);
  return (
    <main className="page">
      <p><Link to="/companies">← All companies</Link></p>
      <h1>{company.name}</h1>
      {company.aliases.length > 0 && <p className="meta">Also written as: {company.aliases.join(', ')}</p>}
      <p>
        <strong>{stats.postCount}</strong> {stats.postCount === 1 ? 'experience' : 'experiences'}
        {stats.selectionRate !== null && <> · <strong>{stats.selectionRate}%</strong> of those who shared a result were selected</>}
        {stats.avgCtcLpa !== null && <> · average package <strong>{stats.avgCtcLpa} LPA</strong> (selected students who shared it)</>}
        {stats.years.length > 0 && <> · years: {stats.years.join(', ')}</>}
      </p>
      {truncated && <p className="notice info">Statistics use the most recent posts only.</p>}
      <p className="actions">
        <Link className="btn" to={`/?company=${name}`}>Read all experiences</Link>
        <Link className="btn" to={`/questions?company=${name}`}>Question bank for {company.name}</Link>
      </p>

      <div className="stat-grid">
        <Counts title="Results" rows={OUTCOMES.map(([k, label]) => [label, stats.outcomes[k] ?? 0])} />
        <Counts title="Difficulty" rows={Object.entries(stats.difficulty).map(([k, n]) => [difficultyLabel(k), n])} />
        <Counts title="Type of drive" rows={Object.entries(stats.drives).map(([k, n]) => [driveLabel(k), n])} />
        <Counts title="Rounds seen" rows={stats.roundTypes.map((r) => [roundTypeLabel(r.type), r.count])} />
      </div>

      {stats.topTopics.length > 0 && (
        <section className="card" aria-label="Topics asked most">
          <h2>Topics asked most</h2>
          <ul className="chips">
            {stats.topTopics.map((t) => (
              <li key={t.topic}><Link to={`/?company=${name}&topic=${encodeURIComponent(t.topic)}`}>{t.topic} ({t.count})</Link></li>
            ))}
          </ul>
        </section>
      )}

      <section className="card" aria-label="Questions asked again and again">
        <h2>Questions asked again and again</h2>
        {stats.frequentQuestions.length === 0 ? (
          <p className="muted">No question has been reported by two different students yet.</p>
        ) : (
          <ol className="questions">
            {stats.frequentQuestions.map((q) => (
              <li key={q.text}>
                <span className="prose">{q.text}</span>
                <span className="meta"> · asked in {q.count} posts{q.lastYear ? `, last in ${q.lastYear}` : ''}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}
