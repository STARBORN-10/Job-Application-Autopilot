import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, RefreshCw } from 'lucide-react';
import { fetchJobs, fetchTopJobs, fetchGeneralSettings } from '../api';
import { usePipeline } from '../context/contexts';
import FindJobsButton from '../components/FindJobsButton';
import PipelineProgress from '../components/PipelineProgress';
import JobCard from '../components/JobCard';
import HeroArt from '../components/HeroArt';
import { ErrorState, PageLoader, Spinner } from '../components/Feedback';
import { parseDate } from '../lib/format';

const TOP_COUNT = 5;
const SPARK_DAYS = 12;

const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
const pad2 = (n) => String(n).padStart(2, '0');

// Jobs saved per day for the last `days` days (oldest first), from each job's date_found.
const jobsPerDay = (jobs, days) => {
  const counts = new Array(days).fill(0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  jobs.forEach((j) => {
    const d = parseDate(j.date_found);
    if (!d) return;
    d.setHours(0, 0, 0, 0);
    const ago = Math.round((today - d) / 86400000);
    if (ago >= 0 && ago < days) counts[days - 1 - ago] += 1;
  });
  return counts;
};

// Scored jobs grouped by whole score: bins 0-1 ... 9-10 (a 10 goes in the last bin).
const scoreBins = (scored) => {
  const bins = new Array(10).fill(0);
  scored.forEach((j) => { bins[Math.min(9, Math.max(0, Math.floor(j.score)))] += 1; });
  return bins;
};

const GlassLink = ({ to, label }) => (
  <Link to={to} className="glass-link" aria-label={label} title={label}><ArrowUpRight size={15} /></Link>
);

const Dashboard = () => {
  const { jobsVersion, newJobIds } = usePipeline();
  const [jobs, setJobs] = useState([]);
  const [top, setTop] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Reload on mount, on Refresh, and whenever the running job search saves new jobs.
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchJobs(), fetchTopJobs(TOP_COUNT), fetchGeneralSettings().catch(() => null)])
      .then(([all, best, s]) => {
        if (cancelled) return;
        setJobs(all);
        setTop(best);
        if (s) setSettings(s);
        setError(null);
      })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) { setLoading(false); setRefreshing(false); } });
    return () => { cancelled = true; };
  }, [reloadKey, jobsVersion]);

  const refresh = () => { setRefreshing(true); setReloadKey((k) => k + 1); };
  const replaceJob = (updated) => {
    setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
    setReloadKey((k) => k + 1); // a decision can change the top list (skipped jobs drop out)
  };

  if (loading) return <PageLoader label="Loading your dashboard" />;

  const minScore = settings?.min_match_score ?? 7.0;
  const scored = jobs.filter((j) => typeof j.score === 'number');
  const goodMatches = scored.filter((j) => j.score >= minScore);
  const toApply = jobs.filter((j) => (j.status || 'To Apply') === 'To Apply' && j.approval_status !== 'skipped');
  const applied = jobs.filter((j) => j.status === 'Applied');
  const interviewing = jobs.filter((j) => ['Interview', 'Offer'].includes(j.status));
  const avgScore = scored.length ? (scored.reduce((acc, j) => acc + j.score, 0) / scored.length).toFixed(1) : '-';
  const newCount = jobs.filter((j) => newJobIds.has(j.id)).length;

  const pipelineTotal = toApply.length + applied.length + interviewing.length;
  const pipeline = [
    ['To apply', toApply.length, 'pipe-seg-a', 'Not applied yet and not skipped'],
    ['Applied', applied.length, 'pipe-seg-b', 'Marked as Applied in the tracker'],
    ['Interview', interviewing.length, 'pipe-seg-c', 'Interview or Offer'],
  ];

  const bins = scoreBins(scored);
  const binMax = Math.max(1, ...bins);
  const goodBin = Math.floor(minScore);
  const spark = jobsPerDay(jobs, SPARK_DAYS);
  const sparkMax = Math.max(1, ...spark);
  const role = settings?.active_role;

  return (
    <div>
      <section className="hero" aria-labelledby="dash-title">
        <div className="hero-art"><HeroArt /></div>

        <div className="hero-top">
          <div className="min0">
            <h1 id="dash-title" className="hero-title">
              <span className="hero-title-row">Your next <span className="hero-tag">AI-powered</span></span>
              job match
            </h1>
            <p className="hero-sub">
              {role ? `Searching, scoring and tracking ${role} roles for you.` : 'Searching, scoring and tracking jobs for you.'}
            </p>
          </div>
          <div className="btn-group">
            <button type="button" className="btn btn-outline" onClick={refresh} disabled={refreshing}
              title="Reload jobs from the database">
              {refreshing ? <Spinner size={14} label="Refreshing" /> : <RefreshCw size={15} />}
              {refreshing ? 'Refreshing...' : 'Refresh'}
            </button>
            <FindJobsButton className="btn btn-light" />
          </div>
        </div>

        <div className="hero-grid">
          {/* Match-score histogram: how your scored jobs spread from 0 to 10 */}
          <div className="glass glass-dark">
            <div className="glass-head">
              <div>
                <h2 className="glass-title">Match scores <span className="hero-pill" title="Share of scored jobs at or above your minimum score">{pct(goodMatches.length, scored.length)}% good</span></h2>
                <p className="glass-note">Average {avgScore} / 10 across {scored.length} scored jobs</p>
              </div>
              <GlassLink to="/analytics" label="Open analytics" />
            </div>
            <div className="histo" role="img"
              aria-label={`${goodMatches.length} of ${scored.length} scored jobs score ${minScore} or more`}>
              {bins.map((count, b) => (
                <div key={b} className={`histo-col${b >= goodBin ? ' good' : ''}`} title={`Score ${b}-${b + 1}: ${count} job${count === 1 ? '' : 's'}`}>
                  <div className="histo-track">
                    <div className="histo-bar" style={{ height: `${Math.max(4, (count / binMax) * 100)}%` }} />
                  </div>
                  <span className="histo-axis">{b}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="hero-right">
            {/* Pipeline: where your jobs are in the application process */}
            <div className="glass glass-wide">
              <div className="glass-head">
                <h2 className="glass-title">Your pipeline</h2>
                <GlassLink to="/tracker" label="Open the tracker" />
              </div>
              <div className="pipe-stats">
                {pipeline.map(([label, count, , hint]) => (
                  <div key={label} title={hint}>
                    <div className="glass-value">{count}<sup>{pct(count, pipelineTotal)}%</sup></div>
                    <div className="pipe-stat-label">{label}</div>
                  </div>
                ))}
              </div>
              <div className="pipe-bar" aria-hidden="true">
                {pipeline.map(([label, count, cls]) => (
                  <span key={label} className={`pipe-seg ${cls}`} style={{ flexGrow: Math.max(count, pipelineTotal ? 0.6 : 1) }}>
                    {label}
                  </span>
                ))}
              </div>
            </div>

            {/* Good matches: share of scored jobs at or above your minimum score */}
            <div className="glass">
              <div className="glass-head">
                <h2 className="glass-title">Good matches</h2>
                <GlassLink to="/jobs" label="Open job listings" />
              </div>
              <div className="glass-value">{goodMatches.length}<sup>≥{minScore}</sup></div>
              <div className="meter" role="img" aria-label={`${pct(goodMatches.length, scored.length)}% of scored jobs are good matches`}>
                <div className="meter-fill" style={{ width: `${pct(goodMatches.length, scored.length)}%` }} />
              </div>
              <div className="meter-labels"><span>Good</span><span>All scored</span></div>
            </div>

            {/* Jobs found: total, plus a bar per day for the last 12 days */}
            <div className="glass">
              <div className="glass-head">
                <h2 className="glass-title">Jobs found</h2>
                <GlassLink to="/analytics" label="Open analytics" />
              </div>
              <div className="glass-value">{jobs.length}{newCount > 0 && <sup>+{newCount}</sup>}</div>
              <div className="spark" role="img" aria-label={`Jobs found per day over the last ${SPARK_DAYS} days`}>
                {spark.map((c, i) => (
                  <i key={i} className={c === 0 ? 'zero' : i === SPARK_DAYS - 1 ? 'hot' : undefined}
                    style={{ height: `${Math.max(8, (c / sparkMax) * 100)}%` }} title={`${c} job${c === 1 ? '' : 's'}`} />
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <PipelineProgress />
      {error && <ErrorState title="Could not load your jobs" message={error} onRetry={refresh} />}

      <section aria-labelledby="top-title">
        <div className="board-head">
          <div className="board-filters">
            <h2 id="top-title" className="card-title" style={{ margin: '0 0.4rem 0 0' }}>Top matches</h2>
            <span className="chip" title="Jobs you marked Not interested or Rejected are hidden">Best score first</span>
            <span className="dot" aria-hidden="true" />
            <span className="chip" title="Your minimum match score (Settings)">Score ≥ {minScore}</span>
            {role && <><span className="dot" aria-hidden="true" /><span className="chip">{role}</span></>}
            <span className="dot" aria-hidden="true" />
            <span className="chip">{toApply.length} to apply</span>
          </div>
          <div className="board-count">
            <span className="board-count-num" title={`Showing ${top.length} of ${jobs.length} jobs`}>
              {pad2(top.length)}<small>/ {jobs.length}</small>
            </span>
            <Link to="/jobs" className="round-btn" aria-label="View all jobs" title="View all jobs"><ArrowRight size={17} /></Link>
          </div>
        </div>

        <div className="job-grid">
          {top.map((job) => (
            <JobCard key={job.id} job={job} variant="compact" isNew={newJobIds.has(job.id)} onChange={replaceJob} />
          ))}
        </div>
        {top.length === 0 && !error && (
          <div className="card empty-state">
            <p><strong>No scored jobs yet.</strong></p>
            <p className="muted small">Click <strong>Find New Jobs</strong> to search every enabled source, or check your
              resume and sources in <Link to="/settings">Settings</Link>.</p>
          </div>
        )}
      </section>
    </div>
  );
};

export default Dashboard;
