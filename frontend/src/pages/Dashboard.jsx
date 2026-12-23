import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { fetchJobs, fetchGeneralSettings } from '../api';
import { useAuth, usePipeline } from '../context/contexts';
import FindJobsButton from '../components/FindJobsButton';
import PipelineProgress from '../components/PipelineProgress';
import ReviewDeck from '../components/ReviewDeck';
import SearchRoute from '../components/SearchRoute';
import { PlaceCode } from '../components/Badges';
import { ErrorState, PageLoader, Spinner } from '../components/Feedback';
import { needsDecision } from '../lib/format';

// "Good evening · Tuesday 22 December", worked out once when the page opens.
const today = () => {
  const now = new Date();
  const h = now.getHours();
  return {
    greeting: h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening',
    date: now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }),
  };
};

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
  const offers = jobs.filter((j) => j.status === 'Offer');
  const approved = jobs.filter((j) => j.approval_status === 'approved' || applied.includes(j));
  const newCount = jobs.filter((j) => newJobIds.has(j.id)).length;
  const firstName = (user?.name || '').trim().split(/\s+/)[0];

  const stages = [
    { label: 'Found', count: jobs.length, to: '/jobs', hint: 'Every job Autopilot has found' },
    { label: 'Good match', count: good.length, to: '/jobs', hint: `Scored ${minScore} or higher` },
    { label: 'Approved', count: approved.length, to: ready.length ? '#ready' : '/jobs', hint: 'Jobs you said yes to' },
    { label: 'Applied', count: applied.length, to: '/tracker', hint: 'Applied, or further' },
    { label: 'Interview', count: interviews.length, to: '/tracker', hint: 'Interview, or further' },
    { label: 'Offer', count: offers.length, to: '/tracker', hint: 'Offers received' },
  ];

  const caughtUp = (
    <div className="deck-empty">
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
      <header className="page-head home-head">
        <div className="page-head-text">
          <h1 className="page-title">
            {queue.length ? `${queue.length} job${queue.length === 1 ? '' : 's'} to review` : jobs.length ? 'Nothing left to review' : 'Ready when you are'}
          </h1>
          <p className="page-description">
            {[`${day.greeting}${firstName ? `, ${firstName}` : ''}`, day.date, role, newCount ? `${newCount} new` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="btn-group">
          <button type="button" className="icon-btn btn-icon" onClick={refresh} disabled={refreshing}
            aria-label="Reload jobs" title="Reload jobs from the database">
            {refreshing ? <Spinner size={15} label="Refreshing" /> : <RefreshCw size={16} />}
          </button>
          <FindJobsButton label="Search jobs" className="btn btn-outline" />
        </div>
      </header>

      <PipelineProgress />
      {error && <ErrorState title="Could not load your jobs" message={error} onRetry={refresh} />}

      <section aria-label="Review your matches">
        <ReviewDeck jobs={queue} onDecision={replaceJob} newJobIds={newJobIds} emptyState={caughtUp} />
      </section>

      {ready.length > 0 && (
        <section id="ready" className="ready" aria-labelledby="ready-title">
          <h2 id="ready-title" className="side-title">Approved, ready to apply</h2>
          <ul className="stubs">
            {ready.slice(0, 5).map((j) => (
              <li key={j.id} className="stub">
                <PlaceCode location={j.location} />
                <Link to={`/jobs/${j.id}`} className="stub-title">{j.title}</Link>
                <span className="muted small">{j.company}</span>
                {j.url && (
                  <a href={j.url} target="_blank" rel="noopener noreferrer" className="stub-apply" aria-label={`Apply: open the posting for ${j.title}`}>Apply</a>
                )}
              </li>
            ))}
          </ul>
          {ready.length > 5 && <Link to="/tracker" className="word-btn">See {ready.length - 5} more in the tracker</Link>}
        </section>
      )}

      {jobs.length > 0 && (
        <section className="journey" aria-labelledby="journey-title">
          <h2 id="journey-title" className="side-title">Your journey so far</h2>
          <SearchRoute stages={stages} />
        </section>
      )}
    </div>
  );
};

export default Dashboard;
