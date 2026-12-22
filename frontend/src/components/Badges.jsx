import React from 'react';
import { alsoFoundOn, formatScore, scoreClass, sourceMeta, STATUS_BADGE } from '../lib/format';

// Coloured badge for a job source; a career-board job shows its board (Greenhouse / Lever / Ashby).
export const SourceBadge = ({ source, url, title }) => {
  const meta = sourceMeta(source, url);
  return (
    <span className="badge source-badge" style={{ background: meta.bg, color: meta.fg }} title={title || `Found on ${meta.label}`}>
      {meta.label}
    </span>
  );
};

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

const RING_LABEL = {
  'score-high': 'Strong match',
  'score-medium': 'Fair match',
  'score-low': 'Weak match',
  'score-none': 'Not scored',
};

// Match score as a circular gauge: a 0-10 score becomes a percentage (7.9 -> 79%).
// The arc colour comes from the score class (lime = strong, amber = fair, red = weak) via currentColor.
export const ScoreRing = ({ score, size = 92, stroke = 6 }) => {
  const cls = scoreClass(score);
  const scored = score !== null && score !== undefined;
  const pct = scored ? Math.max(0, Math.min(100, Math.round(Number(score) * 10))) : 0;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const label = RING_LABEL[cls];
  return (
    <div className={`score-ring ${cls}${size < 70 ? ' score-ring-sm' : ''}${size < 48 ? ' score-ring-xs' : ''}`} style={{ width: size, height: size }}
      role="img" aria-label={scored ? `Match score ${formatScore(score)} out of 10: ${label.toLowerCase()}` : 'Not scored yet'}
      title={scored ? `Match score ${formatScore(score)} / 10` : 'Not scored yet'}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="score-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={2} />
        {scored && (
          <circle className="score-ring-arc" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke}
            strokeDasharray={circumference} strokeDashoffset={circumference * (1 - pct / 100)}
            style={{ '--ring-c': circumference }} />
        )}
      </svg>
      <div className="score-ring-text" aria-hidden="true">
        <span className="score-ring-value">{scored ? <>{pct}<small>%</small></> : '–'}</span>
        <span className="score-ring-label">{label}</span>
      </div>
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

// White tile with the company's first letter (stands in for a logo).
export const CompanyLogo = ({ name, size = 'md' }) => (
  <span className={`company-logo company-logo-${size}`} aria-hidden="true">{(name || '?').trim().charAt(0)}</span>
);

export const NewTag = () => <span className="badge badge-new" title="Found by the latest job search">NEW</span>;
