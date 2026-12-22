// Shared display helpers: sources, scores, statuses and dates.
import { formatDistanceToNowStrict } from 'date-fns';

// Known sources (lower-case ids from the backend) with a short label and badge colours.
export const SOURCE_META = {
  jsearch: { label: 'JSearch', bg: 'rgba(99,102,241, 0.14)', fg: '#a5b4fc' },
  adzuna: { label: 'Adzuna', bg: 'rgba(34,197,94, 0.14)', fg: '#86efac' },
  jooble: { label: 'Jooble', bg: 'rgba(245,158,11, 0.14)', fg: '#fcd34d' },
  ats: { label: 'Career board', bg: 'rgba(14,165,233, 0.14)', fg: '#7dd3fc' },
  amazon: { label: 'Amazon Jobs', bg: 'rgba(249,115,22, 0.14)', fg: '#fdba74' },
  greenhouse: { label: 'Greenhouse', bg: 'rgba(16,185,129, 0.14)', fg: '#6ee7b7' },
  lever: { label: 'Lever', bg: 'rgba(139,92,246, 0.14)', fg: '#c4b5fd' },
  ashby: { label: 'Ashby', bg: 'rgba(236,72,153, 0.14)', fg: '#f9a8d4' },
  internshala: { label: 'Internshala', bg: 'rgba(6,182,212, 0.14)', fg: '#67e8f9' },
  jobspy: { label: 'Indeed/LinkedIn', bg: 'rgba(168,85,247, 0.14)', fg: '#d8b4fe' },
  make: { label: 'Imported', bg: 'rgba(148,163,184, 0.14)', fg: '#cbd5e1' },
  unknown: { label: 'Unknown', bg: 'rgba(148,163,184, 0.14)', fg: '#cbd5e1' },
};

export const sourceKey = (name) => (name || 'unknown').trim().toLowerCase();

// For a career-board job, the board (Greenhouse / Lever / Ashby) is more useful than "career board".
export const atsFromUrl = (url) => {
  if (!url) return null;
  if (/greenhouse\.io/i.test(url)) return 'greenhouse';
  if (/lever\.co/i.test(url)) return 'lever';
  if (/ashbyhq\.com/i.test(url)) return 'ashby';
  return null;
};

export const sourceMeta = (name, url) => {
  const key = sourceKey(name);
  const effective = key === 'ats' ? atsFromUrl(url) || key : key;
  return SOURCE_META[effective] || { label: name || 'Unknown', bg: 'rgba(148,163,184, 0.14)', fg: '#cbd5e1' };
};

export const sourceLabel = (name) => (SOURCE_META[sourceKey(name)] || { label: name || 'Unknown' }).label;

// Other sources a merged job was also found on (excluding its own source).
export const alsoFoundOn = (job) => {
  const own = sourceKey(job?.source);
  const seen = new Set();
  return (job?.source_names || [])
    .map(sourceKey)
    .filter((n) => n !== own && !seen.has(n) && seen.add(n));
};

export const scoreClass = (score) => {
  if (score === null || score === undefined) return 'score-none';
  if (score >= 8) return 'score-high';
  if (score >= 6) return 'score-medium';
  return 'score-low';
};

export const formatScore = (score) => (score === null || score === undefined ? '-' : Number(score).toFixed(1));

export const TRACKER_STATUSES = ['To Apply', 'Applied', 'Interview', 'Offer', 'Rejected'];
export const STATUS_BADGE = {
  'To Apply': 'badge-warning',
  Applied: 'badge-primary',
  Interview: 'badge-info',
  Offer: 'badge-success',
  Rejected: 'badge-danger',
};

export const APPLICATION_STATUS = {
  sent: { label: 'Sent', badge: 'badge-success' },
  dry_run: { label: 'Dry run (not sent)', badge: 'badge-primary' },
  ready_to_submit: { label: 'Ready for you to submit', badge: 'badge-warning' },
  in_progress: { label: 'Filling form...', badge: 'badge-info' },
  prefilled: { label: 'Form pre-filled', badge: 'badge-warning' },
  needs_input: { label: 'Needs your answers', badge: 'badge-warning' },
  submitted: { label: 'Submitted', badge: 'badge-success' },
  failed: { label: 'Failed', badge: 'badge-danger' },
  skipped: { label: 'Not sent', badge: 'badge-neutral' },
};

export const METHOD_LABEL = { email: 'E-mail', assisted: 'Assisted apply', autofill: 'Form pre-fill' };

// The backend stores naive UTC timestamps; treat them as UTC.
export const parseDate = (iso) => {
  if (!iso) return null;
  const s = String(iso);
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const formatDateTime = (iso) => parseDate(iso)?.toLocaleString() || '';
export const formatDate = (iso) => parseDate(iso)?.toLocaleDateString() || '';

export const formatDuration = (seconds) => {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
};

// "3 days ago" from a stored timestamp; null when the date is missing.
export const timeAgo = (iso) => {
  const d = parseDate(iso);
  return d ? `${formatDistanceToNowStrict(d)} ago` : null;
};

// True while the user types in a field, so single-key shortcuts (A, S, J, K...) do not fire.
export const isTypingTarget = (el) => Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));

// Jobs still waiting for an Approve / Not interested decision (and not already applied to).
export const needsDecision = (job) => (job.approval_status || 'pending') === 'pending' && (job.status || 'To Apply') === 'To Apply';
