import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, CircleUser, Ellipsis, LogOut, Search, Send, X } from 'lucide-react';
import { useAuth, usePipeline } from '../context/contexts';
import { Spinner } from './Feedback';
import CommandPalette from './CommandPalette';
import { MORE_LINKS, PRIMARY_LINKS } from '../lib/navLinks';

// Closes a popup on outside click or Escape.
const useDismiss = (open, close) => {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, close]);
  return ref;
};

const MenuLink = ({ link, onClick }) => {
  const Icon = link.icon;
  const body = (
    <>
      <Icon size={17} aria-hidden="true" />
      <span className="min0">
        <span className="menu-item-label">{link.label}</span>
        {link.hint && <span className="menu-item-hint">{link.hint}</span>}
      </span>
    </>
  );
  return link.external
    ? <a className="menu-item" href={link.to} target="_blank" rel="noopener" onClick={onClick}>{body}</a>
    : <Link className="menu-item" to={link.to} onClick={onClick}>{body}</Link>;
};

// Pill shown on every page while a job search runs; links to the live panel on Home.
const RunIndicator = () => {
  const { running, progress } = usePipeline() || {};
  if (!running) return null;
  return (
    <Link to="/" className="run-indicator" title="A job search is running: open Home to see its progress">
      <Spinner size={13} label="Searching" />
      <span>{progress?.saved ? `${progress.saved} new` : progress?.stage_label || 'Searching'}</span>
    </Link>
  );
};

const initialOf = (user) => (user?.name || user?.email || '').trim().charAt(0).toUpperCase();

const TopNav = () => {
  const { user, logout } = useAuth() || {};
  const location = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const moreRef = useDismiss(moreOpen, () => setMoreOpen(false));
  const userRef = useDismiss(userOpen, () => setUserOpen(false));
  const sheetRef = useDismiss(sheetOpen, () => setSheetOpen(false));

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

  const moreActive = MORE_LINKS.some((l) => !l.external && location.pathname.startsWith(l.to));
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

  return (
    <>
      <header className="topnav">
        <div className="topnav-inner">
          <Link to="/" className="brand" aria-label="Autopilot home">
            <span className="brand-mark" aria-hidden="true"><Send size={16} strokeWidth={2.4} /></span>
            <span className="brand-name">Autopilot</span>
          </Link>

          <nav className="nav-pills" aria-label="Main">
            {PRIMARY_LINKS.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-pill${isActive ? ' active' : ''}`}>
                <Icon size={16} aria-hidden="true" /><span>{label}</span>
              </NavLink>
            ))}
            <div className="menu" ref={moreRef}>
              <button type="button" className={`nav-pill${moreActive ? ' active' : ''}`} aria-haspopup="menu" aria-expanded={moreOpen}
                onClick={() => setMoreOpen((o) => !o)}>
                <span>More</span><ChevronDown size={15} aria-hidden="true" />
              </button>
              {moreOpen && (
                <div className="menu-list menu-list-left" role="menu">
                  {MORE_LINKS.map((l) => <MenuLink key={l.to} link={l} onClick={() => setMoreOpen(false)} />)}
                </div>
              )}
            </div>
          </nav>

          <div className="topnav-right">
            <RunIndicator />
            <button type="button" className="search-trigger" onClick={() => setPaletteOpen(true)} aria-label="Search jobs and pages">
              <Search size={16} aria-hidden="true" />
              <span className="search-trigger-text">Search jobs, pages, actions</span>
              <kbd>{isMac ? '⌘' : 'Ctrl'} K</kbd>
            </button>
            <div className="menu" ref={userRef}>
              <button type="button" className="avatar-btn" aria-haspopup="menu" aria-expanded={userOpen}
                aria-label="Account menu" onClick={() => setUserOpen((o) => !o)}>
                <span className="avatar" aria-hidden="true">{initialOf(user) || <CircleUser size={18} />}</span>
              </button>
              {userOpen && (
                <div className="menu-list" role="menu">
                  {user && (
                    <div className="menu-user">
                      <div className="sidebar-user-name">{user.name || user.email.split('@')[0]}</div>
                      <div className="menu-item-hint" title={user.email}>{user.email}</div>
                    </div>
                  )}
                  <MenuLink link={MORE_LINKS[3]} onClick={() => setUserOpen(false)} />
                  <MenuLink link={MORE_LINKS[2]} onClick={() => setUserOpen(false)} />
                  {user && (
                    <button type="button" className="menu-item" onClick={() => { setUserOpen(false); logout(); }}>
                      <LogOut size={17} aria-hidden="true" /><span className="menu-item-label">Sign out</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Phones: a bottom tab bar instead of the pills */}
      <nav className="tabbar" aria-label="Main (mobile)">
        {PRIMARY_LINKS.slice(0, 4).map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => `tab${isActive ? ' active' : ''}`}>
            <Icon size={20} aria-hidden="true" /><span>{label}</span>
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
            {[PRIMARY_LINKS[4], ...MORE_LINKS].map((l) => <MenuLink key={l.to} link={l} onClick={() => setSheetOpen(false)} />)}
            {user && (
              <button type="button" className="menu-item" onClick={() => { setSheetOpen(false); logout(); }}>
                <LogOut size={17} aria-hidden="true" /><span className="menu-item-label">Sign out</span>
              </button>
            )}
          </div>
        </div>
      )}

      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </>
  );
};

export default TopNav;
