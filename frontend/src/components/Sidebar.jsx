import React, { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { LayoutDashboard, Briefcase, ListTodo, Settings, Send, FileText, BarChart3, Inbox, Menu, X, Workflow, UserCircle, LogOut, Sparkles } from 'lucide-react';
import { useAuth, usePipeline } from '../context/contexts';
import { Spinner } from './Feedback';

const LINKS = [
  ['/', 'Dashboard', LayoutDashboard, true],
  ['/assistant', 'Assistant', Sparkles],
  ['/jobs', 'Job Listings', Briefcase],
  ['/tracker', 'Tracker', ListTodo],
  ['/applications', 'Applications', Inbox],
  ['/analytics', 'Analytics', BarChart3],
  ['/resumes', 'Resumes', FileText],
  ['/settings', 'Settings', Settings],
  ['/profile', 'Profile', UserCircle],
];

// Small always-visible indicator while a job search runs (on every page); links back to the live panel.
const RunIndicator = ({ onNavigate }) => {
  const { running, progress } = usePipeline() || {};
  if (!running) return null;
  return (
    <Link to="/" className="run-indicator" onClick={onNavigate} title="A job search is running: open the Dashboard to see its progress">
      <Spinner size={14} label="Searching" />
      <span>Searching... {progress?.saved ? `${progress.saved} new` : progress?.stage_label || ''}</span>
    </Link>
  );
};

const Sidebar = () => {
  const [open, setOpen] = useState(false);
  const { user, logout } = useAuth() || {};
  const close = () => setOpen(false);
  return (
    <nav className={`sidebar${open ? ' sidebar-open' : ''}`} aria-label="Main">
      <div className="sidebar-header">
        <Link to="/" className="brand" onClick={close}>
          <span className="brand-mark" aria-hidden="true"><Send size={17} strokeWidth={2.4} /></span>
          <span>Autopilot</span>
        </Link>
        <RunIndicator onNavigate={close} />
        <button type="button" className="icon-btn menu-toggle" aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>
      <div className="sidebar-nav">
        {LINKS.map(([to, label, Icon, end]) => (
          <NavLink key={to} to={to} end={end} onClick={close}
            className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
            <Icon size={20} aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
        {/* Standalone page (public/workflow.html): an interactive map of how the whole system works. */}
        <a className="nav-link" href="/workflow.html" target="_blank" rel="noopener" onClick={close}>
          <Workflow size={20} aria-hidden="true" />
          <span>Workflow map</span>
        </a>
      </div>
      {user && (
        <div className="sidebar-user">
          <div className="avatar" aria-hidden="true">{(user.name || user.email || '?').trim().charAt(0).toUpperCase()}</div>
          <div className="sidebar-user-text">
            <div className="sidebar-user-name">{user.name || user.email.split('@')[0]}</div>
            <div className="sidebar-user-mail" title={user.email}>{user.email}</div>
          </div>
          <button type="button" className="icon-btn signout-btn" onClick={() => { close(); logout(); }} aria-label="Sign out" title="Sign out">
            <LogOut size={18} />
          </button>
        </div>
      )}
    </nav>
  );
};

export default Sidebar;
