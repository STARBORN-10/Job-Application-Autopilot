import React from 'react';
import { ExternalLink } from 'lucide-react';

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Big Indian job sites that do not let apps read their listings. These links open the same search there.
const sites = (role, years) => {
  const words = role.replace('/', ' ');
  const q = encodeURIComponent(words);
  const fresher = years <= 1;
  return [
    ['Naukri', `https://www.naukri.com/${slug(words)}-jobs-in-india?experience=${years}`],
    ['LinkedIn', `https://www.linkedin.com/jobs/search/?keywords=${q}&location=India${fresher ? '&f_E=1%2C2' : ''}`],
    ['Unstop', `https://unstop.com/jobs?searchTerm=${q}`],
    ['Foundit', `https://www.foundit.in/srp/results?query=${q}${fresher ? '&experienceRanges=0~1' : ''}`],
    ['Indeed India', `https://in.indeed.com/jobs?q=${q}${fresher ? '+fresher' : ''}&l=India`],
  ];
};

const MoreSites = ({ role, years }) => (
  <section className="more-sites" aria-labelledby="more-title">
    <h2 id="more-title">Search the big sites too</h2>
    <p className="muted">These sites do not allow apps to read their jobs. Each link opens your search there.</p>
    <ul>
      {sites(role || 'Software Engineer', years ?? 0).map(([name, url]) => (
        <li key={name}><a href={url} target="_blank" rel="noopener noreferrer">{name} <ExternalLink size={14} aria-hidden="true" /></a></li>
      ))}
    </ul>
  </section>
);

export default MoreSites;
