// Shared display helpers: sources, scores, statuses and dates.
import { formatDistanceToNowStrict } from 'date-fns';

// Known sources (lower-case ids from the backend) with a short label and badge colours.
export const SOURCE_META = {
  jsearch: { label: 'JSearch' },
  adzuna: { label: 'Adzuna' },
  jooble: { label: 'Jooble' },
  ats: { label: 'Career board' },
  amazon: { label: 'Amazon Jobs' },
  greenhouse: { label: 'Greenhouse' },
  lever: { label: 'Lever' },
  ashby: { label: 'Ashby' },
  internshala: { label: 'Internshala' },
  jobspy: { label: 'Indeed/LinkedIn' },
  make: { label: 'Imported' },
  unknown: { label: 'Unknown' },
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
  return SOURCE_META[effective] || { label: name || 'Unknown' };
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

// "0 to 4 Yrs" -> "0-4 years", "Fresher" stays; null when the posting does not say.
export const experienceLabel = (text) => {
  const t = (text || '').trim();
  if (!t) return null;
  const range = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/i);
  if (range) return `${range[1]}-${range[2]} years`;
  if (/^0\s*(yrs?|years?)$/i.test(t) || /fresher|no experience|intern|entry/i.test(t)) return 'Fresher';
  return t.replace(/\byrs?\b/i, 'years');
};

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
