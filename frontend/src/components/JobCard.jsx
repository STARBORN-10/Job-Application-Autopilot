import React from 'react';
import { Link } from 'react-router-dom';
import { MapPin } from 'lucide-react';
import ApprovalControls from './ApprovalControls';
import { NewTag, ScoreCode, sourceName } from './Badges';
import { experienceLabel, timeAgo } from '../lib/format';
import { placeOf } from '../lib/places';

// The company's initial on a coloured tile (always the same colour for the same company).
export const CompanyTile = ({ name, size = 'md' }) => {
  const letter = (name || '?').trim().charAt(0).toUpperCase() || '?';
  const tone = [...(name || '')].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) % 5;
  return <span className={`tile tile-${size} tone-${tone}`} aria-hidden="true">{letter}</span>;
};

// Type, experience and age of a job as small tags. "Experience not stated" is said out loud on purpose.
export const JobFacts = ({ job }) => {
  const years = experienceLabel(job.experience);
  return (
    <span className="tags">
      <span className={`tag${years ? '' : ' tag-quiet'}`}>{years || 'Experience not stated'}</span>
      {job.job_type && <span className="tag">{job.job_type}</span>}
    </span>
  );
};

// One job on the board.
const JobCard = ({ job, isNew, onChange }) => {
  const matched = job.score_breakdown?.matched_skills || [];
  const missing = job.score_breakdown?.missing_skills || [];
  return (
    <article className="jobcard">
      <header className="jobcard-top">
        <CompanyTile name={job.company} />
        <div className="min0">
          <p className="jobcard-company">{job.company || 'Company not named'}</p>
          <p className="jobcard-place"><MapPin size={14} aria-hidden="true" /> {placeOf(job.location)}</p>
        </div>
        <ScoreCode score={job.score} />
      </header>
      <h3 className="jobcard-title"><Link to={`/jobs/${job.id}`}>{job.title}</Link></h3>
      <JobFacts job={job} />
      {(matched.length > 0 || missing.length > 0) && (
        <p className="jobcard-skills">
          {matched.length > 0 && <>You have <strong>{matched.slice(0, 4).join(', ')}</strong>. </>}
          {missing.length > 0 && <>Missing {missing.slice(0, 2).join(', ')}.</>}
        </p>
      )}
      <p className="jobcard-meta">{isNew && <NewTag />}<span>{timeAgo(job.date_found) || 'Found recently'}</span><span>on {sourceName(job)}</span></p>
      <ApprovalControls job={job} size="sm" onChange={(updated) => updated && onChange(updated)} />
    </article>
  );
};

export default JobCard;
