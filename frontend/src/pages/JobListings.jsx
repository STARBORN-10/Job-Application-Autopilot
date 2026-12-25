import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, ExternalLink, MapPin, Search, SlidersHorizontal, X } from 'lucide-react';
import { fetchJobs, fetchSourcesSummary, updateJob } from '../api';
import { usePipeline, useScreenJob, useToast } from '../context/contexts';
import ExportMenu from '../components/ExportMenu';
import FindJobsButton from '../components/FindJobsButton';
import PipelineProgress from '../components/PipelineProgress';
import ApprovalControls from '../components/ApprovalControls';
import ScoreBreakdown from '../components/ScoreBreakdown';
import { AlsoFoundOn, DecisionBadge, NewTag, PlaceName, ScoreCode, SourceBadge, StatusBadge } from '../components/Badges';
import { ErrorState, PageLoader, Spinner } from '../components/Feedback';
import { CompanyTile, JobFacts } from '../components/JobCard';
import PlaceLine from '../components/PlaceLine';
import { isTypingTarget, parseDate, sourceKey, sourceLabel, timeAgo, TRACKER_STATUSES } from '../lib/format';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 40;
const WIDE = '(min-width: 1100px)';   // split view (list + preview) from this width; narrower screens open the job page
const DEFAULTS = { search: '', score: 'all', status: 'all', exp: 'all', location: '', source: 'all', approval: 'all',
  date: 'all', sort: 'score', type: 'all', onlyNew: false, misfits: false };
const ADVANCED = ['source', 'status', 'exp', 'onlyNew', 'misfits'];
const TABS = [['all', 'All'], ['pending', 'To review'], ['approved', 'Approved'], ['skipped', 'Not interested']];

// Filters can come from a link: /jobs?q=python&location=Pune&exp=fresher
const fromUrl = (params) => {
  const f = { ...DEFAULTS };
  const names = { q: 'search', location: 'location', exp: 'exp', type: 'type', date: 'date', sort: 'sort', approval: 'approval' };
  Object.entries(names).forEach(([key, name]) => { if (params.get(key)) f[name] = params.get(key); });
  if (params.get('misfits')) f.misfits = true;
  return f;
};

const isFresher = (exp) => {
  const e = (exp || '').toLowerCase();
  return !exp || /fresh|entry|intern|graduate|trainee|0\s*-|0 to|\b1 (year|yr)/.test(e);
};
const isExperienced = (exp) => /\b([2-9]|\d{2})\s*\+|\b([2-9]|\d{2})\s*(-|to)\s*\d+|\b([2-9]|\d{2})\s*(years?|yrs?)/i.test(exp || '');

const useMedia = (query) => {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return match;
};

// One compact row in the list.
const JobRow = ({ job, selected, isNew, onOpen }) => (
  <button type="button" className={`job-row${selected ? ' selected' : ''}${isNew ? ' is-new' : ''}`} onClick={() => onOpen(job)}
    aria-current={selected ? 'true' : undefined} data-job={job.id}>
    <CompanyTile name={job.company} size="sm" />
    <span className="min0 job-row-main">
      <span className="job-row-title">{job.title}</span>
      <span className="job-row-sub">{job.company}, <PlaceName location={job.location} /></span>
      <span className="job-row-tags">
        <JobFacts job={job} />
        {job.fits === false && <span className="badge badge-warning">{job.fit_reason}</span>}
        {isNew && <NewTag />}
        {job.approval_status && job.approval_status !== 'pending' && <DecisionBadge status={job.approval_status} />}
        {job.status && job.status !== 'To Apply' && <StatusBadge status={job.status} />}
      </span>
    </span>
    <ScoreCode score={job.score} size="sm" />
  </button>
);

// The selected job, in full, beside the list.
const JobPreview = ({ job, isNew, onChange }) => {
  const { notify } = useToast();
  const [saving, setSaving] = useState(false);
  const setStatus = async (status) => {
    setSaving(true);
    try {
      onChange(await updateJob(job.id, { status }));
      notify({ type: 'success', title: 'Tracker updated', message: `"${job.title}" is now ${status}.` });
    } catch (err) {
      notify({ type: 'error', title: 'Could not update the status', message: err.message });
    } finally {
      setSaving(false);
    }
  };
  return (
    <aside className="job-preview" aria-label={`Preview: ${job.title}`}>
      {job.fits === false && <p className="misfit">Does not fit you: {job.fit_reason}.</p>}
      <div className="preview-head">
        <CompanyTile name={job.company} />
        <div className="min0">
          <h2 className="preview-title">{job.title}</h2>
          <div className="deck-sub">
            <span className="deck-company">{job.company}</span>
            {timeAgo(job.date_found) && <span>{timeAgo(job.date_found)}</span>}
          </div>
          <PlaceLine location={job.location} />
          <div className="chip-row">
            <JobFacts job={job} />
            <SourceBadge source={job.source} url={job.url} />
            <AlsoFoundOn job={job} compact />
            {isNew && <NewTag />}
          </div>
        </div>
        <ScoreCode score={job.score} />
      </div>

      <div className="preview-actions">
        <ApprovalControls job={job} size="sm" onChange={(updated) => updated && onChange(updated)} />
        <label className="pill-select" title="Your own progress (tracker)">
          <span className="sr-only">Tracker status</span>
          <select value={job.status || 'To Apply'} onChange={(e) => setStatus(e.target.value)} disabled={saving}>
            {TRACKER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          {saving && <Spinner size={12} label="Saving" />}
        </label>
        {job.url && (
          <a href={job.url} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm"><ExternalLink size={14} /> Posting</a>
        )}
        <Link to={`/jobs/${job.id}`} className="btn btn-outline btn-sm">Full page <ArrowRight size={14} /></Link>
      </div>

      <div className="preview-body">
        {job.match_reason && (
          <section><h3 className="preview-h">Why it matched</h3><p className="match-reason">{job.match_reason}</p></section>
        )}
        <section><h3 className="preview-h">Score breakdown</h3><ScoreBreakdown breakdown={job.score_breakdown} /></section>
        {job.description && (
          <section><h3 className="preview-h">Description</h3><div className="description-text">{job.description}</div></section>
        )}
      </div>
    </aside>
  );
};

const JobListings = () => {
  const navigate = useNavigate();
  const wide = useMedia(WIDE);
  const { jobsVersion, newJobIds } = usePipeline();
  const [jobs, setJobs] = useState([]);
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [params] = useSearchParams();
  const [f, setF] = useState(() => fromUrl(params));
  const [shown, setShown] = useState(PAGE);
  const [now, setNow] = useState(() => Date.now());
  const [showAdvanced, setShowAdvanced] = useState(() => Boolean(params.get('misfits') || params.get('exp')));
  const [selectedId, setSelectedId] = useState(null);
  const listRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchJobs(), fetchSourcesSummary().catch(() => [])])
      .then(([data, srcs]) => {
        if (cancelled) return;
        setJobs(data);
        setSources(srcs);
        setError(null);
        setNow(Date.now());
      })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reloadKey, jobsVersion]);

  const update = (key, value) => { setF((prev) => ({ ...prev, [key]: value })); setShown(PAGE); };
  const set = (key) => (e) => update(key, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
  const replaceJob = (updated) => setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));

  // Every source that exists (registered or found in the data), with job counts.
  const sourceOptions = useMemo(() => {
    const byKey = new Map();
    sources.forEach((s) => byKey.set(sourceKey(s.name), { key: sourceKey(s.name), seen: s.seen ?? s.jobs ?? 0 }));
    jobs.forEach((j) => { const k = sourceKey(j.source); if (!byKey.has(k)) byKey.set(k, { key: k, seen: 0 }); });
    return [...byKey.values()].sort((a, b) => b.seen - a.seen || sourceLabel(a.key).localeCompare(sourceLabel(b.key)));
  }, [sources, jobs]);

  // Everything except the decision tab, so each tab can show its own count.
  const baseFiltered = useMemo(() => {
    const term = f.search.trim().toLowerCase();
    const loc = f.location.trim().toLowerCase();
    return jobs.filter((job) => {
      if (!f.misfits && job.fits === false) return false;
      const skills = (job.score_breakdown?.matched_skills || []).join(' ');
      if (term && !term.split(/\s+/).every((w) => `${job.title} ${job.company} ${skills} ${job.location || ''}`.toLowerCase().includes(w))) return false;
      if (f.type !== 'all' && job.job_type !== f.type) return false;
      const s = job.score;
      if (f.score === 'high' && !(s >= 8)) return false;
      if (f.score === 'medium' && !(s >= 6 && s < 8)) return false;
      if (f.score === 'low' && !(s < 6)) return false;
      if (f.status !== 'all' && (job.status || 'To Apply') !== f.status) return false;
      if (f.exp === 'fresher' && !isFresher(job.experience)) return false;
      if (f.exp === 'experienced' && !isExperienced(job.experience)) return false;
      if (loc && !(job.location || '').toLowerCase().includes(loc)) return false;
      if (f.source !== 'all') {
        const names = new Set([sourceKey(job.source), ...(job.source_names || []).map(sourceKey)]);
        if (!names.has(f.source)) return false;
      }
      if (f.date !== 'all') {
        const found = parseDate(job.date_found);
        if (!found || now - found.getTime() > Number(f.date) * DAY_MS) return false;
      }
      if (f.onlyNew && !newJobIds.has(job.id)) return false;
      return true;
    });
  }, [jobs, f, newJobIds, now]);

  const filtered = useMemo(() => baseFiltered
    .filter((job) => f.approval === 'all' || (job.approval_status || 'pending') === f.approval)
    .sort((a, b) => {
      if (f.sort === 'score') return (b.score ?? -1) - (a.score ?? -1) || b.id - a.id;
      if (f.sort === 'company') return (a.company || '').localeCompare(b.company || '');
      return b.id - a.id;
    }), [baseFiltered, f.approval, f.sort]);

  const leftOut = jobs.filter((j) => j.fits === false).length;
  const types = [...new Set(jobs.map((j) => j.job_type).filter(Boolean))].sort();
  const visible = filtered.slice(0, shown);
  const selected = visible.find((j) => j.id === selectedId) || visible[0] || null;

  useScreenJob(wide ? selected : null);

  // J / K or the arrow keys move through the list on wide screens.
  const nav = useRef({});
  useEffect(() => { nav.current = { visible, selected, wide }; });
  useEffect(() => {
    const onKey = (e) => {
      const { visible: list, selected: sel, wide: isWide } = nav.current;
      if (!isWide || !list.length || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)
        || document.querySelector('.modal-backdrop, .palette-backdrop')) return;
      const k = e.key.toLowerCase();
      const step = k === 'j' || e.key === 'ArrowDown' ? 1 : k === 'k' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const i = Math.max(0, list.findIndex((j) => j.id === sel?.id));
      const next = list[Math.min(list.length - 1, Math.max(0, i + step))];
      setSelectedId(next.id);
      listRef.current?.querySelector(`[data-job="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  if (loading) return <PageLoader label="Loading jobs" />;

  const open = (job) => (wide ? setSelectedId(job.id) : navigate(`/jobs/${job.id}`));
  const exportFilters = {
    status: f.status, source: f.source, approval_status: f.approval,
    min_score: f.score === 'high' ? 8 : undefined,
  };
  const active = Object.keys(DEFAULTS).filter((k) => k !== 'sort' && f[k] !== DEFAULTS[k]).length;
  const advancedActive = ADVANCED.filter((k) => f[k] !== DEFAULTS[k]).length;
  const tabCount = (key) => (key === 'all' ? baseFiltered.length : baseFiltered.filter((j) => (j.approval_status || 'pending') === key).length);

  return (
    <div>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Jobs</h1>
          <p className="page-description">
            {jobs.length - leftOut} jobs that fit you{wide ? '. Use J and K to move through the list' : ''}.
            {leftOut > 0 && <> <button type="button" className="link-btn" onClick={() => update('misfits', !f.misfits)}>{f.misfits ? 'Hide' : 'Show'} the {leftOut} that do not</button></>}
          </p>
        </div>
        <div className="btn-group">
          <ExportMenu filters={exportFilters} />
          <FindJobsButton />
        </div>
      </div>

      <PipelineProgress compact />
      {error && <ErrorState title="Could not load jobs" message={error} onRetry={() => setReloadKey((k) => k + 1)} />}

      <div className="filterbar" role="search">
        <div className="search-pill">
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Title, skill or company" value={f.search} onChange={set('search')} aria-label="Search title, skill or company" />
        </div>
        <div className="search-pill search-pill-sm">
          <MapPin size={16} aria-hidden="true" />
          <input type="text" placeholder="City or Remote" value={f.location} onChange={set('location')} aria-label="Location" />
        </div>
        <label className="pill-select">
          <span className="sr-only">Job type</span>
          <select value={f.type} onChange={set('type')}>
            <option value="all">Any type</option>
            {[...new Set([...types, ...(f.type !== 'all' ? [f.type] : [])])].map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="pill-select">
          <span className="sr-only">Score</span>
          <select value={f.score} onChange={set('score')}>
            <option value="all">Any score</option>
            <option value="high">8 and up</option>
            <option value="medium">6 to 7.9</option>
            <option value="low">Under 6</option>
          </select>
        </label>
        <label className="pill-select">
          <span className="sr-only">Found</span>
          <select value={f.date} onChange={set('date')}>
            <option value="all">Any time</option>
            <option value="1">Last 24 hours</option>
            <option value="7">This week</option>
            <option value="30">This month</option>
          </select>
        </label>
        <label className="pill-select">
          <span className="sr-only">Sort</span>
          <select value={f.sort} onChange={set('sort')}>
            <option value="newest">Newest first</option>
            <option value="score">Best match first</option>
            <option value="company">Company A-Z</option>
          </select>
        </label>
        <button type="button" className={`btn btn-outline btn-sm filter-toggle${showAdvanced || advancedActive ? ' on' : ''}`}
          onClick={() => setShowAdvanced((v) => !v)} aria-expanded={showAdvanced}>
          <SlidersHorizontal size={14} /> Filters{advancedActive ? ` (${advancedActive})` : ''}
        </button>
        {active > 0 && (
          <button type="button" className="link-btn" onClick={() => { setF(DEFAULTS); setShown(PAGE); }}>
            <X size={13} /> Clear {active}
          </button>
        )}
      </div>

      {showAdvanced && (
        <div className="filterbar filterbar-advanced">
          <label className="pill-select">
            <span className="sr-only">Source</span>
            <select value={f.source} onChange={set('source')}>
              <option value="all">All sources</option>
              {sourceOptions.map((s) => <option key={s.key} value={s.key}>{sourceLabel(s.key)} ({s.seen})</option>)}
            </select>
          </label>
          <label className="pill-select">
            <span className="sr-only">Tracker status</span>
            <select value={f.status} onChange={set('status')}>
              <option value="all">Any tracker status</option>
              {TRACKER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="pill-select">
            <span className="sr-only">Experience</span>
            <select value={f.exp} onChange={set('exp')}>
              <option value="all">Any experience</option>
              <option value="fresher">Fresher / entry (0-1 yrs)</option>
              <option value="experienced">Experienced (2+ yrs)</option>
            </select>
          </label>
          <label className="check-label">
            <input type="checkbox" checked={f.onlyNew} onChange={set('onlyNew')} /> Only new from the latest search
          </label>
          <label className="check-label">
            <input type="checkbox" checked={f.misfits} onChange={set('misfits')} /> Show jobs that do not fit me
          </label>
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Decision">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={f.approval === key} className={`tab-btn${f.approval === key ? ' on' : ''}`}
            onClick={() => update('approval', key)}>
            {label} <span className="tab-count">{tabCount(key)}</span>
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="card empty-state">
          <p><strong>No jobs match these filters.</strong></p>
          <p className="muted small">{jobs.length ? 'Try clearing a filter.' : 'Click Find New Jobs to start a search.'}</p>
        </div>
      ) : (
        <div className={`jobs-split${wide ? '' : ' single'}`}>
          <div className="job-rows" ref={listRef}>
            {visible.map((job) => (
              <JobRow key={job.id} job={job} selected={wide && selected?.id === job.id} isNew={newJobIds.has(job.id)} onOpen={open} />
            ))}
            {shown < filtered.length && (
              <button type="button" className="btn btn-outline load-more" onClick={() => setShown((n) => n + PAGE)}>
                Show {Math.min(PAGE, filtered.length - shown)} more of {filtered.length}
              </button>
            )}
          </div>
          {wide && selected && <JobPreview key={selected.id} job={selected} isNew={newJobIds.has(selected.id)} onChange={replaceJob} />}
        </div>
      )}
    </div>
  );
};

export default JobListings;
