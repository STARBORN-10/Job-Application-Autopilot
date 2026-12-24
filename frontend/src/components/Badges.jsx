import React from 'react';
import { alsoFoundOn, formatScore, scoreClass, sourceMeta, STATUS_BADGE } from '../lib/format';
import { placeOf } from '../lib/places';

// Name of a job source; a career-board job shows its board (Greenhouse / Lever / Ashby).
export const SourceBadge = ({ source, url, title }) => {
  const meta = sourceMeta(source, url);
  return (
    <span className="source-badge" title={title || `Found on ${meta.label}`}>
      {meta.label}
    </span>
  );
};

// "JSearch", or the career board's own name.
export const sourceName = (job) => sourceMeta(job.source, job.url).label;

// "Also found on: Jooble, Adzuna" for jobs merged from several sources.
export const AlsoFoundOn = ({ job, compact = false }) => {
  const others = alsoFoundOn(job);
  if (!others.length) return null;
  return (
    <span className="also-found" title="The same job was listed on these sources too; duplicates were merged.">
      {compact ? '+ ' : 'Also found on: '}
      {others.map((s) => <SourceBadge key={s} source={s} />)}
    </span>
  );
};

export const ScoreBadge = ({ score, size = 'md' }) => (
  <span className={`score-pill ${scoreClass(score)} score-pill-${size}`} title={score == null ? 'Not scored' : `Match score ${formatScore(score)} / 10`}>
    {formatScore(score)}<span className="score-pill-max">/10</span>
  </span>
);

const SCORE_LABEL = {
  'score-high': 'Strong match',
  'score-medium': 'Fair match',
  'score-low': 'Weak match',
  'score-none': 'Not scored',
};

// Match score (0-10) as a figure with a bar under it: 7.9 fills 79% of the bar.
export const ScoreCode = ({ score, size = 'md' }) => {
  const scored = score !== null && score !== undefined;
  const share = scored ? Math.max(0, Math.min(1, Number(score) / 10)) : 0;
  const label = SCORE_LABEL[scoreClass(score)];
  return (
    <div className={`score-code score-code-${size}`} role="img"
      aria-label={scored ? `Match score ${formatScore(score)} out of 10: ${label.toLowerCase()}` : 'Not scored yet'}
      title={scored ? `${label}: ${formatScore(score)} / 10` : 'Not scored yet'}>
      <span className="score-code-num">{scored ? formatScore(score) : '–'}</span>
      <span className="meter" aria-hidden="true"><i className={scoreClass(score)} style={{ transform: `scaleX(${share})` }} /></span>
      {size === 'lg' && <span className="score-code-label">{label}</span>}
    </div>
  );
};

export const StatusBadge = ({ status }) => (
  <span className={`badge ${STATUS_BADGE[status] || 'badge-neutral'}`} title="Your own progress (tracker)">
    {status || 'To Apply'}
  </span>
);

const DECISION = {
  approved: { label: 'Approved', badge: 'badge-success' },
  skipped: { label: 'Not interested', badge: 'badge-neutral' },
  pending: { label: 'Awaiting your decision', badge: 'badge-warning' },
};

export const DecisionBadge = ({ status }) => {
  const d = DECISION[status || 'pending'] || DECISION.pending;
  return <span className={`badge ${d.badge}`} title="Approve / Not interested decision">{d.label}</span>;
};

// The city of the job, for a list row.
export const PlaceName = ({ location }) => <span className="place-name">{placeOf(location)}</span>;

export const NewTag = () => <span className="badge badge-new" title="Found by the latest job search">New</span>;
