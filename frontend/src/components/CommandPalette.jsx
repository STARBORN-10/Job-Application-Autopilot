import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CornerDownLeft, Search, Sparkles, Zap } from 'lucide-react';
import { fetchJobs } from '../api';
import { usePipeline } from '../context/contexts';
import { CompanyTile } from './JobCard';
import { formatScore, scoreClass } from '../lib/format';
import { useAssistant } from '../context/contexts';
import { MORE_LINKS, PRIMARY_LINKS } from '../lib/navLinks';

// Jobs are cached for a minute so opening search again is instant.
let jobCache = { at: 0, jobs: null };
const CACHE_MS = 60000;

// Ctrl+K search: jump to any job, page or action with the keyboard (arrows + Enter, Esc closes).
const CommandPalette = ({ onClose }) => {
  const navigate = useNavigate();
  const { start } = usePipeline() || {};
  const [query, setQuery] = useState('');
  const [jobs, setJobs] = useState(jobCache.jobs || []);
  const [loading, setLoading] = useState(!jobCache.jobs);
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (Date.now() - jobCache.at > CACHE_MS) {
      fetchJobs()
        .then((data) => { jobCache = { at: Date.now(), jobs: data }; setJobs(data); })
        .catch(() => {})
        .finally(() => setLoading(false));
    }
    return () => { document.body.style.overflow = prev; };
  }, []);

  const { setOpen } = useAssistant();

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const has = (text) => !q || text.toLowerCase().includes(q);
    const actions = [
      { id: 'a-find', group: 'Actions', label: 'Find new jobs now', hint: 'Search every enabled source', icon: Zap, run: () => start?.() },
      { id: 'a-review', group: 'Actions', label: 'Review my matches', hint: 'Approve or pass on your best matches', icon: Sparkles, run: () => navigate('/') },
      { id: 'a-ask', group: 'Actions', label: 'Ask the assistant', hint: 'Questions about your jobs in plain English', icon: Sparkles, run: () => setOpen(true) },
    ].filter((a) => has(`${a.label} ${a.hint}`));
    const pages = [...PRIMARY_LINKS, ...MORE_LINKS]
      .filter((l) => has(`${l.label} ${l.hint || ''}`))
      .map((l) => ({
        id: `p-${l.to}`, group: 'Pages', label: l.label, hint: l.hint, icon: l.icon,
        run: () => (l.external ? window.open(l.to, '_blank', 'noopener') : navigate(l.to)),
      }));
    const matchingJobs = (q
      ? jobs.filter((j) => `${j.title} ${j.company} ${j.location || ''}`.toLowerCase().includes(q))
      : jobs.filter((j) => j.fits !== false).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    ).slice(0, q ? 8 : 5).map((j) => ({
      id: `j-${j.id}`, group: q ? 'Jobs' : 'Top jobs', label: j.title, hint: [j.company, j.location].filter(Boolean).join(', '),
      job: j, run: () => navigate(`/jobs/${j.id}`),
    }));
    return [...matchingJobs, ...actions, ...pages];
  }, [query, jobs, navigate, start, setOpen]);

  // Keep the highlighted row in range and in view.
  const current = Math.min(active, Math.max(0, items.length - 1));
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const choose = (item) => { if (!item) return; onClose(); item.run(); };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(items.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[current]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  let lastGroup = null;
  return (
    <div className="palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <div className="palette-input">
          <Search size={18} aria-hidden="true" />
          <input ref={inputRef} value={query} placeholder="Search jobs, pages and actions..."
            onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKeyDown}
            role="combobox" aria-expanded="true" aria-controls="palette-list"
            aria-activedescendant={items[current] ? `pal-${items[current].id}` : undefined} />
          <kbd>Esc</kbd>
        </div>
        <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {items.length === 0 && (
            <li className="palette-empty">{loading ? 'Loading your jobs...' : `Nothing matches "${query}".`}</li>
          )}
          {items.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            const Icon = item.icon;
            return (
              <React.Fragment key={item.id}>
                {header && <li className="palette-group" role="presentation">{header}</li>}
                <li id={`pal-${item.id}`} role="option" aria-selected={i === current} data-active={i === current}
                  className={`palette-item${i === current ? ' active' : ''}`}
                  onMouseMove={() => setActive(i)} onClick={() => choose(item)}>
                  {item.job ? <CompanyTile name={item.job.company} size="sm" /> : <span className="palette-icon"><Icon size={16} /></span>}
                  <span className="min0 palette-text">
                    <span className="palette-label">{item.label}</span>
                    {item.hint && <span className="palette-hint">{item.hint}</span>}
                  </span>
                  {item.job && <span className={`palette-score ${scoreClass(item.job.score)}`}>{formatScore(item.job.score)}</span>}
                  {i === current && <CornerDownLeft size={15} className="palette-enter" aria-hidden="true" />}
                </li>
              </React.Fragment>
            );
          })}
        </ul>
        <div className="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>
      </div>
    </div>
  );
};

export default CommandPalette;
