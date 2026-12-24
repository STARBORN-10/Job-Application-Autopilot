import React, { useEffect, useState } from 'react';
import { fetchAnalytics, fetchSourcesSummary } from '../api';
import { ErrorState, PageLoader } from '../components/Feedback';
import { sourceKey, sourceLabel } from '../lib/format';

const STATUS_COLORS = {
  'To Apply': 'var(--fill-mid)',
  Applied: 'var(--fill-info)',
  Interview: 'var(--primary)',
  Offer: 'var(--fill-good)',
  Rejected: 'var(--fill-bad)',
};

const BAR_TRACK = { background: 'var(--border)', height: 10, borderRadius: 5, overflow: 'hidden', flex: 1 };

// Horizontal bar list: [{label, count}] -> proportional bars.
const BarList = ({ rows, colorFor }) => {
  const max = Math.max(1, ...rows.map(r => r.count));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
      {rows.map(r => (
        <div key={r.label} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div className="bar-label" title={r.label}>{r.label}</div>
          <div style={BAR_TRACK}>
            <div style={{
              width: '100%', height: '100%', transformOrigin: 'left', transform: `scaleX(${r.count / max})`, borderRadius: 'inherit',
              background: colorFor ? colorFor(r.label) : 'var(--fill-info)', transition: 'transform 420ms var(--ease)',
            }} />
          </div>
          <div style={{ width: 32, textAlign: 'right', fontWeight: 600, fontSize: '0.9rem' }}>{r.count}</div>
        </div>
      ))}
    </div>
  );
};

// Vertical columns for jobs-per-day timeline.
const Timeline = ({ points }) => {
  const max = Math.max(1, ...points.map(p => p.count));
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 180 }}>
        {points.map(p => (
          <div
            key={p.date}
            title={`${p.date}: ${p.count} job${p.count === 1 ? '' : 's'}`}
            style={{
              flex: 1, minHeight: 2, height: `${(p.count / max) * 100}%`,
              background: p.count ? 'var(--fill-info)' : 'var(--border)', borderRadius: '6px 6px 0 0',
            }}
          />
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 6 }}>
        <span>{points[0]?.date}</span>
        <span>{points[points.length - 1]?.date}</span>
      </div>
    </div>
  );
};

const Analytics = () => {
  const [data, setData] = useState(null);
  const [days, setDays] = useState(30);
  const [source, setSource] = useState('');
  const [sources, setSources] = useState([]);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchSourcesSummary()
      .then((list) => { if (!cancelled) setSources(list.filter((s) => (s.seen ?? s.jobs) > 0)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAnalytics(days, source)
      .then(d => { if (!cancelled) { setData(d); setError(null); } })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [days, source, reload]);

  if (error && !data) {
    return <ErrorState title="Could not load analytics" message={error} onRetry={() => setReload((n) => n + 1)} />;
  }
  if (!data) {
    return <PageLoader label="Loading analytics" />;
  }

  const stat = (label, value) => (
    <div className="card stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );

  return (
    <div>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Insights</h1>
          <p className="page-description">How your job search is progressing{source ? ` (jobs found on ${sourceLabel(source)})` : ''}.</p>
        </div>
        <div className="btn-group">
          <select className="form-control select-auto" value={source} onChange={e => setSource(e.target.value)} aria-label="Source">
            <option value="">All sources</option>
            {sources.map((s) => <option key={s.name} value={sourceKey(s.name)}>{sourceLabel(s.name)} ({s.seen ?? s.jobs})</option>)}
          </select>
          <select className="form-control select-auto" value={days} onChange={e => setDays(Number(e.target.value))} aria-label="Time range">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </div>
      </div>
      {error && <ErrorState title="Could not refresh analytics" message={error} compact onRetry={() => setReload((n) => n + 1)} />}

      <div className="grid-stats">
        {stat('Jobs found', data.total_jobs)}
        {stat('Average score', data.average_score)}
        {stat('Application rate', `${data.application_rate}%`)}
        {stat('Interview rate', `${data.interview_rate}%`)}
      </div>

      {data.total_jobs === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '3rem', marginTop: '1.5rem' }}>
          <p className="text-muted">No jobs yet. Run “Find New Jobs” on the Dashboard to start collecting data.</p>
        </div>
      ) : (
        <div className="analytics-grid">
          <div className="card">
            <h3 className="card-title">Application funnel</h3>
            <BarList
              rows={data.funnel.map(f => ({ label: f.status, count: f.count }))}
              colorFor={label => STATUS_COLORS[label] || 'var(--primary)'}
            />
          </div>

          <div className="card">
            <h3 className="card-title">Match scores</h3>
            <BarList
              rows={data.score_distribution.map(s => ({ label: s.range, count: s.count }))}
              colorFor={label => (label === '9-10' || label === '7-8' ? 'var(--fill-good)' : label === '5-6' ? 'var(--fill-mid)' : 'var(--fill-bad)')}
            />
          </div>

          <div className="card" style={{ gridColumn: '1 / -1' }}>
            <h3 className="card-title">Jobs found (last {days} days)</h3>
            <Timeline points={data.jobs_over_time} />
          </div>

          <div className="card">
            <h3 className="card-title">Top companies</h3>
            <BarList rows={data.top_companies.map(c => ({ label: c.company, count: c.count }))} />
          </div>

          <div className="card">
            <h3 className="card-title">Jobs per source</h3>
            <BarList rows={data.sources.map(s => ({ label: sourceLabel(s.source), count: s.count }))} />
            <p className="small muted" style={{ marginTop: '0.75rem' }}>By the source each job was first saved from. Jobs merged from several sources count once.</p>
          </div>
        </div>
      )}
    </div>
  );
};

export default Analytics;
