import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GripVertical } from 'lucide-react';
import { fetchJobs, updateJob } from '../api';
import { usePipeline, useToast } from '../context/contexts';
import { DecisionBadge, ScoreCode } from '../components/Badges';
import { ErrorState, PageLoader } from '../components/Feedback';
import { timeAgo, TRACKER_STATUSES } from '../lib/format';

const COLUMN_HINT = {
  'To Apply': 'Saved, not applied yet',
  Applied: 'Waiting to hear back',
  Interview: 'In the interview process',
  Offer: 'You got an offer',
  Rejected: 'Closed',
};

// Kanban board of your own progress. Drag a card to another column (or use its menu) to change its status.
const Tracker = () => {
  const { notify } = useToast();
  const { jobsVersion } = usePipeline();
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [hideSkipped, setHideSkipped] = useState(true);
  const [saving, setSaving] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [overCol, setOverCol] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetchJobs()
      .then((data) => { if (!cancelled) { setJobs(data); setError(null); } })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reload, jobsVersion]);

  // Optimistic move: the card jumps columns at once and goes back if the server refuses.
  const moveJob = async (job, status) => {
    if ((job.status || 'To Apply') === status) return;
    const before = job.status;
    setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, status } : j)));
    setSaving(job.id);
    try {
      const updated = await updateJob(job.id, { status });
      setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
    } catch (err) {
      setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, status: before } : j)));
      notify({ type: 'error', title: 'Could not move the job', message: err.message });
    } finally {
      setSaving(null);
    }
  };

  const onDrop = (col) => (e) => {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData('text/plain'));
    const job = jobs.find((j) => j.id === id);
    setOverCol(null);
    setDragId(null);
    if (job) moveJob(job, col);
  };

  if (loading) return <PageLoader label="Loading your tracker" />;

  // Jobs that no longer fit (more experience, another country) are not something to apply to.
  const visible = jobs.filter((j) => j.fits !== false && !(hideSkipped && j.approval_status === 'skipped' && (j.status || 'To Apply') === 'To Apply'));
  const counts = Object.fromEntries(TRACKER_STATUSES.map((s) => [s, visible.filter((j) => (j.status || 'To Apply') === s).length]));
  const active = counts.Applied + counts.Interview + counts.Offer;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Tracker</h1>
          <p className="page-description">
            Drag a card to move it. {active} active application{active === 1 ? '' : 's'}
            {counts.Interview + counts.Offer > 0 ? `, ${counts.Interview + counts.Offer} in interviews or offers` : ''}.
          </p>
        </div>
        <label className="check-label">
          <input type="checkbox" checked={hideSkipped} onChange={(e) => setHideSkipped(e.target.checked)} />
          Hide "Not interested"
        </label>
      </div>
      {error && <ErrorState title="Could not load jobs" message={error} onRetry={() => setReload((n) => n + 1)} />}

      <div className="kanban-board">
        {TRACKER_STATUSES.map((col) => {
          const colJobs = visible.filter((j) => (j.status || 'To Apply') === col)
            .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
          const key = col.toLowerCase().replace(/\s+/g, '-');
          return (
            <section key={col} className={`kanban-column col-${key}${overCol === col ? ' drop-over' : ''}`} aria-label={col}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (overCol !== col) setOverCol(col); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOverCol(null); }}
              onDrop={onDrop(col)}>
              <div className="kanban-header">
                <span className="kanban-name"><i className="col-dot" aria-hidden="true" />{col}</span>
                <span className="kanban-count">{colJobs.length}</span>
              </div>
              <p className="kanban-hint">{COLUMN_HINT[col]}</p>
              <div className="kanban-cards">
                {colJobs.map((job) => (
                  <article key={job.id} className={`kanban-card${dragId === job.id ? ' dragging' : ''}${saving === job.id ? ' saving' : ''}`}
                    draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(job.id)); e.dataTransfer.effectAllowed = 'move'; setDragId(job.id); }}
                    onDragEnd={() => { setDragId(null); setOverCol(null); }}>
                    <div className="kanban-top">
                      <GripVertical size={14} className="grip" aria-hidden="true" />
                      <div className="min0 kanban-text">
                        <Link to={`/jobs/${job.id}`} className="kanban-title" draggable={false}>{job.title}</Link>
                        <div className="kanban-company">{job.company}{timeAgo(job.date_found) && <span className="kanban-when">{timeAgo(job.date_found)}</span>}</div>
                      </div>
                      <ScoreCode score={job.score} size="sm" />
                    </div>
                    <div className="kanban-foot">
                      {job.approval_status && job.approval_status !== 'pending' ? <DecisionBadge status={job.approval_status} /> : <span />}
                      <select className="mini-select" value={job.status || 'To Apply'} disabled={saving === job.id}
                        onChange={(e) => moveJob(job, e.target.value)} aria-label={`Move "${job.title}" to`}>
                        {TRACKER_STATUSES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                  </article>
                ))}
                {colJobs.length === 0 && <div className="kanban-empty">Drop a job here</div>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};

export default Tracker;
