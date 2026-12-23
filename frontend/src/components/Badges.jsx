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

// Match score (0-10) printed as a barcode: the share of dark bars is the score, so 7.9 inks 79% of them.
// The bar widths follow a fixed pattern; only the amount of ink carries meaning.
const BARS = [2, 1, 1, 3, 1, 2, 1, 1, 2, 3, 1, 1, 2, 1, 3, 1, 1, 2, 1, 2, 3, 1, 1, 1, 2, 1, 3, 2, 1, 1];
const GAP = 1.2;
const BAR_X = BARS.map((_, i) => BARS.slice(0, i).reduce((sum, w) => sum + w + GAP, 0));
const TOTAL = BARS.reduce((sum, w) => sum + w + GAP, 0);

export const ScoreCode = ({ score, size = 'md' }) => {
  const scored = score !== null && score !== undefined;
  const inked = scored ? Math.round(Math.max(0, Math.min(1, Number(score) / 10)) * BARS.length) : 0;
  const label = SCORE_LABEL[scoreClass(score)];
  return (
    <div className={`score-code score-code-${size}`} role="img"
      aria-label={scored ? `Match score ${formatScore(score)} out of 10: ${label.toLowerCase()}` : 'Not scored yet'}
      title={scored ? `${label}: ${formatScore(score)} / 10` : 'Not scored yet'}>
      <span className="score-code-num">{scored ? formatScore(score) : '–'}</span>
      <svg viewBox={`0 0 ${TOTAL} 10`} preserveAspectRatio="none" aria-hidden="true">
        {BARS.map((w, i) => <rect key={i} x={BAR_X[i]} width={w} height="10" className={i < inked ? 'ink' : undefined} />)}
      </svg>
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

// Airport code of the job's city, the way it is printed on its boarding pass.
export const PlaceCode = ({ location }) => {
  const { code, city } = placeOf(location);
  return <span className="place-code" title={city}>{code}</span>;
};

export const NewTag = () => <span className="badge badge-new" title="Found by the latest job search">NEW</span>;
