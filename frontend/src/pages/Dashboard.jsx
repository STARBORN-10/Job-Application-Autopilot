import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, CircleCheck, ExternalLink, KanbanSquare, RefreshCw, Sparkles, Target } from 'lucide-react';
import { fetchJobs, fetchGeneralSettings } from '../api';
import { useAuth, usePipeline } from '../context/contexts';
import FindJobsButton from '../components/FindJobsButton';
import PipelineProgress from '../components/PipelineProgress';
import ReviewDeck from '../components/ReviewDeck';
import HeroArt from '../components/HeroArt';
import { CompanyLogo, ScoreRing } from '../components/Badges';
import { ErrorState, PageLoader, Spinner } from '../components/Feedback';
import { needsDecision, timeAgo } from '../lib/format';

// "Good evening · Tuesday 22 December", worked out once when the page opens.
const today = () => {
  const now = new Date();
  const h = now.getHours();
  return {
    greeting: h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening',
    date: now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }),
  };
};

const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

// One row of the "Your search" panel: label, number and a bar relative to all jobs found.
const StatRow = ({ label, value, of, hint, accent }) => (
  <div className="stat-row" title={hint}>
    <div className="stat-row-top"><span className="stat-row-label">{label}</span><span className="stat-row-value">{value}</span></div>
    <div className={`stat-row-bar${accent ? ' accent' : ''}`}><i style={{ width: `${Math.max(value ? 3 : 0, pct(value, of))}%` }} /></div>
  </div>
);

const Dashboard = () => {
  const { jobsVersion, newJobIds } = usePipeline();
  const { user } = useAuth() || {};
  const [jobs, setJobs] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [day] = useState(today);

  // Reload on mount, on Refresh, and whenever the running job search saves new jobs.
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchJobs('score'), fetchGeneralSettings().catch(() => null)])
      .then(([all, s]) => {
        if (cancelled) return;
        setJobs(all);
        if (s) setSettings(s);
        setError(null);
      })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) { setLoading(false); setRefreshing(false); } });
    return () => { cancelled = true; };
  }, [reloadKey, jobsVersion]);

  const refresh = () => { setRefreshing(true); setReloadKey((k) => k + 1); };
  const replaceJob = (updated) => setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));

  if (loading) return <PageLoader label="Loading your home page" />;

  const minScore = settings?.min_match_score ?? 7.0;
  const role = settings?.active_role;
  const scored = jobs.filter((j) => typeof j.score === 'number');
  const good = scored.filter((j) => j.score >= minScore);
  const queue = jobs.filter(needsDecision).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.id - a.id);
  const ready = jobs.filter((j) => j.approval_status === 'approved' && (j.status || 'To Apply') === 'To Apply');
  const applied = jobs.filter((j) => ['Applied', 'Interview', 'Offer'].includes(j.status));
  const interviews = jobs.filter((j) => ['Interview', 'Offer'].includes(j.status));
  const newCount = jobs.filter((j) => newJobIds.has(j.id)).length;
  const firstName = (user?.name || '').trim().split(/\s+/)[0];

  const steps = [
    queue.length > 0 && { icon: Target, text: `Review ${queue.length} match${queue.length === 1 ? '' : 'es'}`, sub: 'Approve or skip, best first', href: '#review' },
    ready.length > 0 && { icon: CircleCheck, text: `Apply to ${ready.length} approved job${ready.length === 1 ? '' : 's'}`, sub: 'Open the posting, then mark it applied', href: '#ready' },
    applied.length > 0 && { icon: KanbanSquare, text: `Track ${applied.length} application${applied.length === 1 ? '' : 's'}`, sub: 'Move them to Interview or Offer', to: '/tracker' },
    { icon: Sparkles, text: 'Ask the assistant', sub: '"Which remote jobs fit me best?"', to: '/assistant' },
  ].filter(Boolean);

  const caughtUp = (
    <div className="deck-empty">
      <div className="deck-empty-art"><HeroArt /></div>
      <h2>{jobs.length ? 'You are all caught up' : 'Let’s find your first jobs'}</h2>
      <p className="muted">
        {jobs.length
          ? 'Every match has a decision. Run a new search to look for fresh openings.'
          : 'Autopilot searches every enabled source, scores each job against your resume and brings the best ones here.'}
      </p>
      <FindJobsButton />
    </div>
  );

  return (
    <div className="home">
      <header className="home-head">
        <div className="min0">
          <p className="eyebrow">{day.greeting}{firstName ? `, ${firstName}` : ''} · {day.date}</p>
          <h1 className="display">
            {queue.length
              ? <>{queue.length} job{queue.length === 1 ? '' : 's'} <span className="display-soft">waiting for you{role ? ` in ${role}` : ''}.</span></>
              : <>Your next job match <span className="display-soft">starts here.</span></>}
          </h1>
        </div>
        <div className="btn-group">
          <button type="button" className="btn btn-outline btn-icon" onClick={refresh} disabled={refreshing}
            aria-label="Reload jobs" title="Reload jobs from the database">
            {refreshing ? <Spinner size={15} label="Refreshing" /> : <RefreshCw size={16} />}
          </button>
          <FindJobsButton label="Search jobs" />
        </div>
      </header>

      <PipelineProgress />
      {error && <ErrorState title="Could not load your jobs" message={error} onRetry={refresh} />}

      <div className="home-grid">
        <section aria-label="Review your matches" className="min0">
          <ReviewDeck jobs={queue} onDecision={replaceJob} newJobIds={newJobIds} emptyState={caughtUp} />
        </section>

        <aside className="home-side">
          <div className="card side-card">
            <div className="side-head">
              <h2 className="card-title">Your search</h2>
              <Link to="/analytics" className="icon-link" aria-label="Open insights" title="Open insights"><ArrowUpRight size={16} /></Link>
            </div>
            <div className="side-big">
              <span className="side-big-num">{jobs.length}</span>
              <span className="muted small">jobs found{newCount ? ` · ${newCount} new` : ''}</span>
            </div>
            <StatRow label={`Good matches (Score ${minScore}+)`} value={good.length} of={jobs.length} accent hint="Scored at or above your minimum score" />
            <StatRow label="Waiting for a decision" value={queue.length} of={jobs.length} />
            <StatRow label="In review" value={applied.length} of={jobs.length} hint="Applied, Interview or Offer" />
            <StatRow label="Interviews & offers" value={interviews.length} of={jobs.length} accent />
          </div>

          <div className="card side-card">
            <h2 className="card-title">Next steps</h2>
            <ul className="steps">
              {steps.map(({ icon: Icon, text, sub, to, href }) => {
                const body = (
                  <>
                    <span className="step-icon"><Icon size={16} aria-hidden="true" /></span>
                    <span className="min0"><span className="step-text">{text}</span><span className="step-sub">{sub}</span></span>
                    <ArrowRight size={15} className="step-arrow" aria-hidden="true" />
                  </>
                );
                return <li key={text}>{to ? <Link to={to} className="step-link">{body}</Link> : <a href={href} className="step-link">{body}</a>}</li>;
              })}
            </ul>
          </div>
        </aside>
      </div>

      {ready.length > 0 && (
        <section id="ready" className="ready" aria-labelledby="ready-title">
          <div className="section-head">
            <div>
              <h2 id="ready-title" className="section-title">Ready to apply</h2>
              <p className="muted small">You approved these. Open the posting to apply, then move them along in the tracker.</p>
            </div>
            <Link to="/tracker" className="link-more">Open tracker <ArrowRight size={14} /></Link>
          </div>
          <div className="ready-grid">
            {ready.slice(0, 6).map((j) => (
              <div key={j.id} className="ready-card">
                <CompanyLogo name={j.company} />
                <div className="min0 ready-text">
                  <Link to={`/jobs/${j.id}`} className="ready-title">{j.title}</Link>
                  <span className="muted small">{[j.company, timeAgo(j.date_found)].filter(Boolean).join(' · ')}</span>
                </div>
                <ScoreRing score={j.score} size={46} stroke={4} />
                {j.url && (
                  <a href={j.url} target="_blank" rel="noopener noreferrer" className="icon-link" aria-label={`Open the posting for ${j.title}`}>
                    <ExternalLink size={15} />
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default Dashboard;
