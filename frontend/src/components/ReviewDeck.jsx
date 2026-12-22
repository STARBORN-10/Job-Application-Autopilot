import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Clock, ExternalLink, MapPin, Redo2, X } from 'lucide-react';
import { skipJob } from '../api';
import { useToast } from '../context/contexts';
import { ApproveDialog } from './ApprovalControls';
import { CompanyLogo, NewTag, ScoreRing, SourceBadge } from './Badges';
import { Spinner } from './Feedback';
import { formatScore, isTypingTarget, scoreClass, timeAgo } from '../lib/format';

const PARTS = [['skills', 'Skills'], ['role', 'Role fit'], ['experience', 'Level'], ['preferences', 'Location'], ['freshness', 'Fresh']];
const EXIT_MS = 260;

const tone = (v) => (v >= 0.75 ? 'good' : v >= 0.45 ? 'mid' : 'bad');

// Keeps a stable review order: existing jobs keep their place, newly found ones join the end.
const mergeOrder = (order, jobs) => {
  const ids = new Set(jobs.map((j) => j.id));
  const kept = order.filter((id) => ids.has(id));
  const keptSet = new Set(kept);
  return [...kept, ...jobs.filter((j) => !keptSet.has(j.id)).map((j) => j.id)];
};

// One-job-at-a-time review: Approve (A), Later (L) or Not interested (S). Best matches come first.
// `jobs` are the jobs awaiting a decision; `onDecision(updatedJob)` reports Approve / Not interested.
const ReviewDeck = ({ jobs, onDecision, newJobIds, emptyState }) => {
  const { notify } = useToast();
  const [order, setOrder] = useState(() => jobs.map((j) => j.id));
  const [leaving, setLeaving] = useState(null);       // 'left' | 'right' | 'later' while the card animates out
  const [approving, setApproving] = useState(null);   // job shown in the approve dialog
  const [skipping, setSkipping] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const busy = Boolean(leaving) || skipping || Boolean(approving);

  // Follow the incoming list (new jobs found, decisions made elsewhere) without reshuffling.
  const [seenJobs, setSeenJobs] = useState(jobs);
  if (seenJobs !== jobs) {
    setSeenJobs(jobs);
    setOrder((prev) => mergeOrder(prev, jobs));
  }

  const byId = new Map(jobs.map((j) => [j.id, j]));
  const queue = order.map((id) => byId.get(id)).filter(Boolean);
  const job = queue[0];
  const upNext = queue.slice(1, 4);

  const animateOut = (direction, then) => {
    setLeaving(direction);
    setTimeout(() => { then(); setLeaving(null); }, EXIT_MS);
  };

  const later = () => {
    if (!job || busy || queue.length < 2) return;
    animateOut('later', () => setOrder((prev) => [...prev.filter((id) => id !== job.id), job.id]));
  };

  const skip = async () => {
    if (!job || busy) return;
    setSkipping(true);
    try {
      const res = await skipJob(job.id);
      animateOut('left', () => { setReviewed((n) => n + 1); onDecision(res.job); });
      notify({ type: 'info', title: 'Not interested', message: `"${job.title}" is hidden from your matches.` });
    } catch (err) {
      notify({ type: 'error', title: 'Could not update', message: err.message });
    } finally {
      setSkipping(false);
    }
  };

  const bringForward = (id) => {
    if (busy) return;
    setOrder((prev) => [id, ...prev.filter((x) => x !== id)]);
  };

  // Keyboard shortcuts, ignored while typing or while a dialog is open.
  const keys = useRef({});
  useEffect(() => {
    keys.current = { skip, later, approve: () => job && !busy && setApproving(job) };
  });
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target) || document.querySelector('.modal-backdrop, .palette-backdrop')) return;
      const k = e.key.toLowerCase();
      if (k === 'a') keys.current.approve();
      else if (k === 's' || k === 'x') keys.current.skip();
      else if (k === 'l' || e.key === 'ArrowRight') keys.current.later();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  if (!job) return emptyState;

  const b = job.score_breakdown;
  const matched = b?.matched_skills || [];
  const missing = b?.missing_skills || [];
  const facts = [job.job_type, job.experience].filter(Boolean);
  const snippet = !b && job.description ? `${job.description.slice(0, 280).trim()}${job.description.length > 280 ? '…' : ''}` : null;

  return (
    <div className="deck" id="review">
      <div className="deck-meta">
        <span><strong>{queue.length}</strong> waiting for your decision</span>
        {reviewed > 0 && <span className="muted">· {reviewed} reviewed now</span>}
        <span className="deck-keys" aria-hidden="true"><kbd>A</kbd> approve <kbd>L</kbd> later <kbd>S</kbd> skip</span>
      </div>

      <div className={`deck-stack${queue.length > 1 ? ' has-more' : ''}`}>
        <article key={job.id} className={`deck-card${leaving ? ` leaving-${leaving}` : ''}`} aria-live="polite">
          <div className="deck-head">
            <CompanyLogo name={job.company} size="lg" />
            <div className="min0 deck-title-block">
              <div className="deck-title-row">
                <h2 className="deck-title"><Link to={`/jobs/${job.id}`}>{job.title}</Link></h2>
                {newJobIds?.has(job.id) && <NewTag />}
              </div>
              <div className="deck-sub">
                <span className="deck-company">{job.company}</span>
                {job.location && <span><MapPin size={13} aria-hidden="true" /> {job.location}</span>}
                {timeAgo(job.date_found) && <span><Clock size={13} aria-hidden="true" /> {timeAgo(job.date_found)}</span>}
              </div>
              <div className="chip-row">
                {facts.map((f) => <span key={f} className="chip">{f}</span>)}
                <SourceBadge source={job.source} url={job.url} />
              </div>
            </div>
            <ScoreRing score={job.score} size={124} stroke={7} />
          </div>

          {job.match_reason && <p className="deck-reason">{job.match_reason}</p>}
          {snippet && <p className="deck-snippet">{snippet}</p>}

          {b?.parts && (
            <div className="deck-parts" aria-label="Score parts">
              {PARTS.map(([key, label]) => {
                const v = b.parts[key]?.value;
                if (v === undefined) return null;
                return (
                  <div key={key} className={`deck-part tone-${tone(v)}`} title={b.parts[key]?.detail || label}>
                    <div className="deck-part-top"><span>{label}</span><span>{Math.round(v * 100)}%</span></div>
                    <div className="deck-part-bar"><i style={{ width: `${Math.round(v * 100)}%` }} /></div>
                  </div>
                );
              })}
            </div>
          )}

          {(matched.length > 0 || missing.length > 0) && (
            <div className="deck-skills">
              {matched.slice(0, 8).map((s) => <span key={`m-${s}`} className="skill skill-have"><Check size={12} aria-hidden="true" />{s}</span>)}
              {missing.slice(0, 6).map((s) => <span key={`x-${s}`} className="skill skill-miss"><X size={12} aria-hidden="true" />{s}</span>)}
              {matched.length + missing.length > 14 && <span className="skill">+{matched.length + missing.length - 14} more</span>}
            </div>
          )}

          <div className="deck-actions">
            <button type="button" className="round-action round-skip" onClick={skip} disabled={busy}
              aria-label="Not interested (S)" title="Not interested: hide it, nothing is sent (S)">
              {skipping ? <Spinner size={18} label="Saving" /> : <X size={22} />}
            </button>
            <button type="button" className="round-action" onClick={later} disabled={busy || queue.length < 2}
              aria-label="Decide later (L)" title="Decide later: move it to the end of the queue (L)">
              <Redo2 size={20} />
            </button>
            <button type="button" className="btn btn-primary deck-approve" onClick={() => setApproving(job)} disabled={busy}
              title="See what will happen, then approve (A)">
              <Check size={18} /> Approve &amp; apply
            </button>
            <div className="deck-links">
              {job.url && (
                <a href={job.url} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm">
                  <ExternalLink size={14} /> Posting
                </a>
              )}
              <Link to={`/jobs/${job.id}`} className="btn btn-outline btn-sm">Full details <ArrowRight size={14} /></Link>
            </div>
          </div>
        </article>
      </div>

      {upNext.length > 0 && (
        <div className="deck-next">
          <span className="deck-next-label">Up next</span>
          {upNext.map((j) => (
            <button key={j.id} type="button" className="next-chip" onClick={() => bringForward(j.id)} title={`Review "${j.title}" now`}>
              <span className={`next-score ${scoreClass(j.score)}`}>{formatScore(j.score)}</span>
              <span className="min0 next-text"><span className="next-title">{j.title}</span><span className="next-company">{j.company}</span></span>
            </button>
          ))}
        </div>
      )}

      {approving && (
        <ApproveDialog job={approving} onClose={() => setApproving(null)}
          onDone={(res) => {
            setApproving(null);
            animateOut('right', () => { setReviewed((n) => n + 1); onDecision(res.job || { ...approving, approval_status: 'approved' }); });
          }} />
      )}
    </div>
  );
};

export default ReviewDeck;
