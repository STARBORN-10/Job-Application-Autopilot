import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { skipJob } from '../api';
import { useScreenJob, useToast } from '../context/contexts';
import { ApproveDialog } from './ApprovalControls';
import { NewTag, PlaceName, ScoreCode, sourceName } from './Badges';
import PlaceLine from './PlaceLine';
import { Spinner } from './Feedback';
import { formatScore, isTypingTarget, timeAgo } from '../lib/format';

const PARTS = [['skills', 'Skills'], ['role', 'Role fit'], ['experience', 'Level'], ['preferences', 'Location'], ['freshness', 'Fresh']];
const EXIT_MS = { left: 280, later: 280, right: 640 };   // approving takes longer: confirmed, then it flies off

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
  useScreenJob(job);

  const animateOut = (direction, then) => {
    setLeaving(direction);
    setTimeout(() => { then(); setLeaving(null); }, EXIT_MS[direction]);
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
  const snippet = !b && job.description ? `${job.description.slice(0, 280).trim()}${job.description.length > 280 ? '…' : ''}` : null;
  const facts = [['Company', job.company], ['Type', job.job_type], ['Level', job.experience], ['Found', timeAgo(job.date_found)],
    ['Source', sourceName(job)]].filter(([, v]) => v);

  return (
    <div className={`deck${upNext.length ? ' deck-split' : ''}`} id="review">
      <div className="deck-lead min0">
      <article key={job.id} className={`pass${leaving ? ` leaving-${leaving}` : ''}`} aria-live="polite">
        <div className="pass-main">
          <div className="pass-title-row">
            <h2 className="pass-title"><Link to={`/jobs/${job.id}`}>{job.title}</Link></h2>
            {newJobIds?.has(job.id) && <NewTag />}
          </div>
          <PlaceLine location={job.location} />
          <dl className="pass-facts">
            {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd title={v}>{v}</dd></div>)}
          </dl>
          {job.match_reason && <p className="pass-reason">{job.match_reason}</p>}
          {snippet && <p className="pass-reason muted">{snippet}</p>}
          {(matched.length > 0 || missing.length > 0) && (
            <dl className="pass-skills">
              {matched.length > 0 && <div><dt>You have</dt><dd>{matched.slice(0, 8).join(', ')}{matched.length > 8 ? ` and ${matched.length - 8} more` : ''}</dd></div>}
              {missing.length > 0 && <div><dt>Missing</dt><dd>{missing.slice(0, 6).join(', ')}{missing.length > 6 ? ` and ${missing.length - 6} more` : ''}</dd></div>}
            </dl>
          )}
          <span className="pass-stamp" aria-hidden="true">Approved</span>
        </div>

        <div className="pass-stub">
          <ScoreCode score={job.score} size="lg" />
          {b?.parts && (
            <dl className="pass-parts" aria-label="Score parts">
              {PARTS.map(([key, label]) => (b.parts[key]?.value === undefined ? null : (
                <div key={key} title={b.parts[key]?.detail || label}><dt>{label}</dt><dd>{Math.round(b.parts[key].value * 100)}%</dd></div>
              )))}
            </dl>
          )}
          <button type="button" className="btn btn-primary pass-approve" onClick={() => setApproving(job)} disabled={busy}
            title="See what will happen, then approve (A)">
            <Check size={18} /> Approve &amp; apply
          </button>
        </div>
      </article>

      <div className="pass-tools">
        <button type="button" className="word-btn" onClick={skip} disabled={busy} title="Hide it. Nothing is sent.">
          {skipping && <Spinner size={14} label="Saving" />} Skip <kbd>S</kbd>
        </button>
        <button type="button" className="word-btn" onClick={later} disabled={busy || queue.length < 2} title="Move it to the end of the queue">Later <kbd>L</kbd></button>
        <Link to={`/jobs/${job.id}`} className="word-btn">Full details</Link>
        {job.url && <a href={job.url} target="_blank" rel="noopener noreferrer" className="word-btn">Open posting</a>}
        <span className="pass-count muted">{reviewed > 0 ? `${reviewed} reviewed, ` : ''}{queue.length} to go</span>
      </div>
      </div>

      {upNext.length > 0 && (
        <section className="upnext" aria-label="Next up">
          <h2 className="side-title">Next up</h2>
          {upNext.map((j) => (
            <button key={j.id} type="button" className="slip" onClick={() => bringForward(j.id)} title={`Review "${j.title}" now`}>
              <span className="min0 slip-text"><span className="slip-title">{j.title}</span><span className="slip-sub">{j.company}, <PlaceName location={j.location} /></span></span>
              <span className="slip-score">{formatScore(j.score)}</span>
            </button>
          ))}
        </section>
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
