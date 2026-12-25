import React, { useState } from 'react';
import { Pencil } from 'lucide-react';
import { updateGeneralSettings } from '../api';
import { usePipeline, useToast } from '../context/contexts';
import { Spinner } from './Feedback';

const ROLES = ['AI/ML Engineer', 'Data Analyst', 'Backend Developer', 'Python Developer', 'Automation Engineer'];
const YEARS = [[0, 'Fresher (0 years)'], [1, 'Up to 1 year'], [2, 'Up to 2 years'], [3, 'Up to 3 years'], [5, 'Up to 5 years'], [8, 'Up to 8 years'], [15, 'Any experience']];
const CITIES = ['Remote', 'Pune', 'Mumbai', 'Bengaluru', 'Hyderabad', 'Chennai', 'Delhi', 'Noida', 'Gurugram', 'Anywhere in India'];

const nearest = (years) => YEARS.reduce((best, [y]) => (y <= years ? y : best), 0);
const list = (text) => (text || '').split(',').map((s) => s.trim()).filter(Boolean);
const shown = (place) => (place === 'India' ? 'Anywhere in India' : place);

// Who the search is for: role, experience and places. These decide which jobs appear, so they are always in view and
// one click away from being changed. Saving re-checks every job in the list straight away.
const SearchProfile = ({ settings, onSaved }) => {
  const { notify } = useToast();
  const { jobsChanged } = usePipeline();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  if (!settings) return null;

  const places = list(settings.preferred_locations).filter((p) => p !== 'Hybrid').map(shown);
  const years = YEARS.find(([y]) => y === nearest(settings.max_years_experience))[1];
  const open = () => {
    setDraft({ role: settings.active_role, years: nearest(settings.max_years_experience), places, unknown: settings.unknown_experience === 'show' });
    setEditing(true);
  };
  const toggle = (city) => setDraft((d) => ({ ...d, places: d.places.includes(city) ? d.places.filter((p) => p !== city) : [...d.places, city] }));

  const save = async (e) => {
    e.preventDefault();
    if (!draft.places.length) { notify({ type: 'error', title: 'Pick at least one place' }); return; }
    setSaving(true);
    try {
      const saved = await updateGeneralSettings({
        ...settings, active_role: draft.role, max_years_experience: draft.years, filter_enabled: draft.years < 15,
        unknown_experience: draft.unknown ? 'show' : 'hide',
        preferred_locations: draft.places.map((p) => (p === 'Anywhere in India' ? 'India' : p)).join(', '),
      });
      onSaved(saved);
      jobsChanged();
      setEditing(false);
      notify({ type: 'success', title: 'Search updated', message: 'Your list now shows only jobs that fit. Run a search to find more.' });
    } catch (err) {
      notify({ type: 'error', title: 'Could not save', message: err.message });
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <div className="who">
        <dl>
          <div><dt>Role</dt><dd>{settings.active_role}</dd></div>
          <div><dt>Experience</dt><dd>{years}</dd></div>
          <div><dt>Places</dt><dd>{places.join(', ')}</dd></div>
        </dl>
        <button type="button" className="btn btn-outline btn-sm" onClick={open}><Pencil size={14} /> Change</button>
      </div>
    );
  }
  return (
    <form className="who who-edit" onSubmit={save}>
      <div className="who-row">
        <label><span className="form-label">Role</span>
          <select className="form-control" name="role" value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })}>
            {[...new Set([draft.role, ...ROLES])].map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        <label><span className="form-label">Your experience</span>
          <select className="form-control" name="years" value={draft.years} onChange={(e) => setDraft({ ...draft, years: Number(e.target.value) })}>
            {YEARS.map(([y, label]) => <option key={y} value={y}>{label}</option>)}
          </select>
        </label>
      </div>
      <fieldset>
        <legend className="form-label">Where you want to work</legend>
        <div className="picks">
          {[...new Set([...CITIES, ...draft.places])].map((c) => (
            <button key={c} type="button" className={`pick${draft.places.includes(c) ? ' on' : ''}`} aria-pressed={draft.places.includes(c)} onClick={() => toggle(c)}>{c}</button>
          ))}
        </div>
      </fieldset>
      {draft.years <= 2 && (
        <label className="check-label"><input type="checkbox" checked={draft.unknown} onChange={(e) => setDraft({ ...draft, unknown: e.target.checked })} />
          Also show short ads that do not say how much experience they want</label>
      )}
      <div className="btn-group">
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving && <Spinner size={14} label="Saving" />} Save</button>
        <button type="button" className="btn btn-outline" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
};

export default SearchProfile;
