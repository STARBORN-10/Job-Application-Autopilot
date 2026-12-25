import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, Ellipsis, LogOut, Search, X } from 'lucide-react';
import { useAuth, usePipeline } from '../context/contexts';
import { Spinner } from './Feedback';
import BrandGlyph from './BrandGlyph';
import CommandPalette from './CommandPalette';
import { MAIN_LINKS, SETUP_LINKS, TAB_LINKS } from '../lib/navLinks';

// Closes a popup on an outside click or Escape.
const useDismiss = (open, setOpen) => {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, setOpen]);
  return ref;
};

const MenuLink = ({ link, onClick }) => {
  const body = <span className="min0"><span className="menu-item-label">{link.label}</span>{link.hint && <span className="menu-item-hint">{link.hint}</span>}</span>;
  return link.external
    ? <a className="menu-item" href={link.to} target="_blank" rel="noopener" onClick={onClick}>{body}</a>
    : <Link className="menu-item" to={link.to} onClick={onClick}>{body}</Link>;
};

// Shown on every page while a job search runs; links to the live panel on Home.
const RunIndicator = () => {
  const { running, progress } = usePipeline() || {};
  if (!running) return null;
  return (
    <Link to="/" className="run-indicator" title="A job search is running: open Home to see its progress">
      <Spinner size={13} label="Searching" /><span>{progress?.saved ? `${progress.saved} new` : 'Searching'}</span>
    </Link>
  );
};

// One quiet line of words at the top; a bottom tab bar on phones.
const SiteNav = () => {
  const { user, logout } = useAuth() || {};
  const { pathname } = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const setupRef = useDismiss(setupOpen, setSetupOpen);
  const sheetRef = useDismiss(sheetOpen, setSheetOpen);

  // Ctrl+K / Cmd+K opens search from anywhere.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const signOut = user && (
    <button type="button" className="menu-item" onClick={() => { setSetupOpen(false); setSheetOpen(false); logout(); }}>
      <span className="min0"><span className="menu-item-label">Sign out</span><span className="menu-item-hint">{user.email}</span></span>
      <LogOut size={16} className="menu-end" aria-hidden="true" />
    </button>
  );

  return (
    <>
      <header className="topbar"><div className="sitenav">
        <Link to="/" className="brand" aria-label="Autopilot home"><BrandGlyph size={26} /><span>Autopilot</span></Link>
        <nav className="sitenav-links" aria-label="Main">
          {MAIN_LINKS.map(({ to, label, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `navword${isActive ? ' active' : ''}`}>{label}</NavLink>
          ))}
        </nav>
        <div className="sitenav-end">
          <RunIndicator />
          <button type="button" className="icon-btn nav-search" onClick={() => setPaletteOpen(true)} aria-label="Search jobs and pages" title="Search (Ctrl K)">
            <Search size={19} />
          </button>
          <div className="menu nav-setup" ref={setupRef}>
            <button type="button" className={`navword${SETUP_LINKS.some((l) => pathname === l.to) ? ' active' : ''}`} aria-haspopup="menu"
              aria-expanded={setupOpen} onClick={() => setSetupOpen((o) => !o)}>
              {user && <span className="who-dot" aria-hidden="true">{(user.name || user.email || '?').charAt(0).toUpperCase()}</span>}
              {user ? 'Account' : 'Setup'} <ChevronDown size={15} aria-hidden="true" />
            </button>
            {setupOpen && (
              <div className="menu-list">
                {SETUP_LINKS.map((l) => <MenuLink key={l.to} link={l} onClick={() => setSetupOpen(false)} />)}
                {signOut}
              </div>
            )}
          </div>
        </div>
      </div></header>

      <nav className="tabbar" aria-label="Main (mobile)">
        {TAB_LINKS.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => `tab${isActive ? ' active' : ''}`}>
            <Icon size={20} strokeWidth={1.7} aria-hidden="true" /><span>{label}</span>
          </NavLink>
        ))}
        <button type="button" className={`tab${sheetOpen ? ' active' : ''}`} onClick={() => setSheetOpen(true)} aria-expanded={sheetOpen}>
          <Ellipsis size={20} aria-hidden="true" /><span>More</span>
        </button>
      </nav>
      {sheetOpen && (
        <div className="sheet-backdrop">
          <div className="sheet" ref={sheetRef} role="dialog" aria-label="More pages">
            <div className="sheet-head">
              <strong>More</strong>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setSheetOpen(false)}><X size={20} /></button>
            </div>
            {[...MAIN_LINKS, ...SETUP_LINKS].filter((l) => !TAB_LINKS.includes(l)).map((l) => <MenuLink key={l.to} link={l} onClick={() => setSheetOpen(false)} />)}
            {signOut}
          </div>
        </div>
      )}

      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </>
  );
};

export default SiteNav;
