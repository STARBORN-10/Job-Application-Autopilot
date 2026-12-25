import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, MapPin, Mic, Search } from 'lucide-react';
import { fetchJobs, fetchGeneralSettings } from '../api';
import { useAssistant, useAuth, usePipeline } from '../context/contexts';
import AssistantMark from '../components/assistant/AssistantMark';
import FindJobsButton from '../components/FindJobsButton';
import JobCard, { CompanyTile } from '../components/JobCard';
import MoreSites from '../components/MoreSites';
import PipelineProgress from '../components/PipelineProgress';
import SearchProfile from '../components/SearchProfile';
import { ErrorState, PageLoader } from '../components/Feedback';
import { needsDecision } from '../lib/format';

const SHOWN = 6;
const QUICK = [['Fresher jobs', '?exp=fresher'], ['Internships', '?type=Internship'], ['Remote', '?location=Remote'], ['New this week', '?date=7'], ['Best matches', '?sort=score']];
const ASK = ['Show my top 5 jobs', 'Which remote jobs fit me best?', 'Why did my best job get its score?'];

const Dashboard = () => {
  const navigate = useNavigate();
  const { jobsVersion, newJobIds } = usePipeline();
  const { user } = useAuth() || {};
  const { send, setOpen, startRecording, voiceReady, busy, unavailable } = useAssistant();
  const [jobs, setJobs] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [words, setWords] = useState('');
  const [place, setPlace] = useState('');

  // Reload on mount, on Retry, and whenever the running job search or a change of settings touches the jobs.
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
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reloadKey, jobsVersion]);

  const replaceJob = (updated) => setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
  if (loading) return <PageLoader label="Loading your home page" />;

  const fitting = jobs.filter((j) => j.fits !== false);
  const queue = fitting.filter(needsDecision).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.id - a.id);
  const ready = jobs.filter((j) => j.approval_status === 'approved' && (j.status || 'To Apply') === 'To Apply');
  const count = (...statuses) => jobs.filter((j) => statuses.includes(j.status)).length;
  const firstName = (user?.name || '').trim().split(/\s+/)[0];
  const leftOut = jobs.length - fitting.length;

  const stages = [
    ['To review', queue.length, '/jobs?approval=pending'], ['Ready to apply', ready.length, '/tracker'], ['Applied', count('Applied'), '/tracker'],
    ['Interview', count('Interview'), '/tracker'], ['Offer', count('Offer'), '/tracker'],
  ];

  const search = (e) => {
    e.preventDefault();
    const q = new URLSearchParams();
    if (words.trim()) q.set('q', words.trim());
    if (place.trim()) q.set('location', place.trim());
    navigate(`/jobs${q.size ? `?${q}` : ''}`);
  };

  return (
    <div className="home">
      <section className="board-hero">
        <h1>{firstName ? `${firstName}, find a job that fits you` : 'Find a job that fits you'}</h1>
        <form className="bigsearch" role="search" onSubmit={search}>
          <label><Search size={19} aria-hidden="true" /><span className="sr-only">Job title, skill or company</span>
            <input type="search" name="q" placeholder="Job title, skill or company" value={words} onChange={(e) => setWords(e.target.value)} /></label>
          <label><MapPin size={19} aria-hidden="true" /><span className="sr-only">City</span>
            <input type="text" name="location" placeholder="City or Remote" value={place} onChange={(e) => setPlace(e.target.value)} /></label>
          <button type="submit" className="btn btn-primary">Search</button>
        </form>
        <nav className="quick" aria-label="Quick searches">
          {QUICK.map(([label, q]) => <Link key={label} to={`/jobs${q}`}>{label}</Link>)}
        </nav>
      </section>

      <SearchProfile settings={settings} onSaved={setSettings} />
      <PipelineProgress />
      {error && <ErrorState title="Could not load your jobs" message={error} onRetry={() => setReloadKey((k) => k + 1)} />}

      <section aria-labelledby="best-title" className="block">
        <div className="block-head">
          <div className="min0">
            <h2 id="best-title">{queue.length ? 'Your best matches' : jobs.length ? 'You have reviewed every match' : 'Let’s find your first jobs'}</h2>
            <p className="muted">
              {queue.length ? `${queue.length} job${queue.length === 1 ? '' : 's'} waiting for your decision, best first.`
                : 'Autopilot checks Indian job boards and company career pages, and keeps only what fits your role, experience and places.'}
              {leftOut > 0 && <> <Link to="/jobs?misfits=1">{leftOut} left out</Link> because they do not fit you.</>}
            </p>
          </div>
          <FindJobsButton label="Find new jobs" />
        </div>
        {queue.length > 0 && (
          <div className="cards">
            {queue.slice(0, SHOWN).map((j) => <JobCard key={j.id} job={j} isNew={newJobIds.has(j.id)} onChange={replaceJob} />)}
          </div>
        )}
        {queue.length > SHOWN && <Link to="/jobs?approval=pending&sort=score" className="btn btn-outline see-all">See all {queue.length} <ArrowRight size={16} /></Link>}
      </section>

      <section className="talk" aria-labelledby="talk-title">
        <div className="min0">
          <h2 id="talk-title">Ask your job assistant</h2>
          <p>Type or talk. It knows your jobs, scores and applications, and never applies without your yes.</p>
          <div className="btn-group">
            {voiceReady && <button type="button" className="btn btn-go" onClick={() => { setOpen(true); startRecording(); }} disabled={busy}><Mic size={17} /> Start talking</button>}
            <button type="button" className={`btn ${voiceReady ? 'btn-on-dark' : 'btn-go'}`} onClick={() => setOpen(true)}>Type a question</button>
          </div>
        </div>
        <ul>
          {ASK.map((q) => (
            <li key={q}><button type="button" onClick={() => { setOpen(true); send(q); }} disabled={busy || unavailable}><AssistantMark size={26} /> {q}</button></li>
          ))}
        </ul>
      </section>

      {jobs.length > 0 && (
        <section className="block" aria-labelledby="stage-title">
          <h2 id="stage-title">Your applications</h2>
          <ol className="stages">
            {stages.map(([label, n, to]) => <li key={label} className={n ? '' : 'zero'}><Link to={to}><b>{n}</b><span>{label}</span></Link></li>)}
          </ol>
          {ready.length > 0 && (
            <ul className="ready-list">
              {ready.slice(0, 4).map((j) => (
                <li key={j.id}>
                  <CompanyTile name={j.company} size="sm" />
                  <span className="min0"><Link to={`/jobs/${j.id}`}>{j.title}</Link><small>{j.company}</small></span>
                  {j.url && <a href={j.url} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm" aria-label={`Apply: open the posting for ${j.title}`}>Apply</a>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <MoreSites role={settings?.active_role} years={settings?.max_years_experience} />
    </div>
  );
};

export default Dashboard;
