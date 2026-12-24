import React from 'react';
import { Link } from 'react-router-dom';
import BrandGlyph from '../components/BrandGlyph';
import PaperPlaneSky from '../components/PaperPlaneSky';
import './landing.css';

// The default weights of the score (backend/services/scoring/weights.py).
const PARTS = [
  [40, 'Skills', 'Skills the posting asks for that your resume shows.'],
  [20, 'Role', 'How close the job title is to the role you want.'],
  [15, 'Experience', 'Whether the years they ask for match yours.'],
  [15, 'Preferences', 'Your places and job types.'],
  [10, 'Freshness', 'How recently it was posted.'],
];

const SOURCES = [
  ['Job search services', ['JSearch', 'Adzuna', 'Jooble']],
  ['Company career boards', ['Greenhouse', 'Lever', 'Ashby', 'Amazon Jobs']],
  ['Optional, off until you turn them on', ['Internshala', 'Indeed and LinkedIn']],
];

const PHONE = { review: [780, 1500], tracker: [780, 1240] };

// A real screen of the app, with sample jobs. Phones get the phone layout, so it stays readable.
const Shot = ({ name, width, height, phone, alt }) => (
  <picture>
    <source media="(max-width: 47.5rem)" srcSet={`/landing/${name}-phone.webp`} width={phone[0]} height={phone[1]} />
    <img className="shot" src={`/landing/${name}.webp`} width={width} height={height} alt={alt} loading="lazy" />
  </picture>
);

// The first page a signed-out visitor sees.
const Landing = ({ config }) => {
  const canRegister = config?.signup_open !== false;   // unknown while the server wakes up: the next page decides
  const primary = canRegister
    ? <Link to="/register" className="btn btn-primary lp-btn">Create an account</Link>
    : <Link to="/signin" className="btn btn-primary lp-btn">Sign in</Link>;

  return (
    <div className="landing">
      <a className="lp-skip" href="#main">Skip to content</a>
      <header className="lp-hero">
        <PaperPlaneSky />
        <div className="lp-wrap lp-nav">
          <Link to="/" className="brand" aria-label="Autopilot home"><BrandGlyph size={24} /><span>Autopilot</span></Link>
          <nav className="lp-links" aria-label="Main">
            <a href="#score" className="navword lp-wide">How it scores</a>
            <a href="/workflow.html" target="_blank" rel="noopener" className="navword lp-wide">Workflow map</a>
            <Link to="/signin" className="navword lp-signin">Sign in</Link>
          </nav>
        </div>
        <div className="lp-wrap lp-lead">
          <h1>Send your resume where it fits.</h1>
          <p>Autopilot finds jobs, scores them against your resume, then asks you.</p>
          <div className="lp-actions">
            {primary}
            <a href="#review" className="btn btn-outline lp-btn">See it work</a>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="lp-wrap lp-review" id="review">
          <div className="lp-head">
            <h2>One job at a time, best match first</h2>
            <p>Each job comes with its score, the skills you have and the ones you are missing. Approve it, skip it, or leave it for later.</p>
          </div>
          <Shot name="review" width={2640} height={1320} phone={PHONE.review} alt="The review screen: a Python Backend Developer job scored 9.1, with matched skills and an Approve button. Sample jobs." />
        </section>

        <section className="lp-wrap lp-score" id="score">
          <h2>Five things make up the score</h2>
          <dl>
            {PARTS.map(([weight, name, line]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd className="lp-weight">{weight}<small>%</small></dd>
                <dd className="lp-line">{line}</dd>
              </div>
            ))}
          </dl>
          <p className="lp-note">These are the starting weights. You can change them in Settings.</p>
        </section>

        <section className="lp-band">
          <div className="lp-wrap lp-sources">
            <div className="lp-head">
              <h2>Many job boards, one list</h2>
              <p>The same opening on three sites shows up once.</p>
            </div>
            <ul>
              {SOURCES.map(([group, names]) => (
                <li key={group}><h3>{group}</h3><p>{names.join(', ')}</p></li>
              ))}
            </ul>
          </div>
        </section>

        <section className="lp-wrap lp-tracker">
          <Shot name="tracker" width={2640} height={1360} phone={PHONE.tracker} alt="The tracker: job cards in columns from To Apply to Offer. Sample jobs." />
          <div className="lp-head">
            <h2>Know where every application stands</h2>
            <p>Drag a card from To Apply to Interview. Your search stays in one place.</p>
          </div>
        </section>

        <section className="lp-close">
          <div className="lp-wrap">
            <h2>Nothing is sent until you say yes.</h2>
            <p>Autopilot prepares an application only after you approve the job.</p>
            {primary}
          </div>
        </section>
      </main>

      <footer className="lp-wrap lp-foot">
        <span className="lp-mast"><BrandGlyph size={44} />Autopilot</span>
        <nav aria-label="Footer">
          <a href="#review">Reviewing jobs</a>
          <a href="#score">How it scores</a>
          <a href="/workflow.html" target="_blank" rel="noopener">Workflow map</a>
          <Link to="/signin">Sign in</Link>
        </nav>
      </footer>
    </div>
  );
};

export default Landing;
