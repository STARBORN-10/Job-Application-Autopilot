import React from 'react';
import { Link } from 'react-router-dom';
import { Check, Search } from 'lucide-react';
import AssistantMark from '../components/assistant/AssistantMark';
import BrandGlyph from '../components/BrandGlyph';
import { CompanyTile } from '../components/JobCard';
import './landing.css';

// Every number and name on this page is true of the app: see backend/services/sources.
const BOARDS = ['Internshala', 'Shine', 'Adzuna', 'Jooble', 'Google Jobs', 'Himalayas'];
const COMPANIES = ['Swiggy', 'Razorpay', 'CRED', 'Meesho', 'Freshworks', 'Bosch', 'Groww', 'Nagarro', 'Paytm', 'InMobi', 'Amazon', 'Sarvam AI'];
const SAMPLE = [
  { company: 'Northlane Systems', title: 'Python Backend Developer', place: 'Pune', years: '0-2 years', score: '9.1' },
  { company: 'Fernhill Labs', title: 'Associate ML Engineer', place: 'Bengaluru', years: 'Fresher', score: '8.7' },
  { company: 'Marigold AI', title: 'AI Engineer Intern', place: 'Remote', years: 'Fresher', score: '8.0' },
];
const LEFT_OUT = [['Senior ML Engineer', 'asks for 5+ years'], ['Data Scientist, Toronto', 'not in India'], ['AI Engineer', 'does not say how much experience']];

// The first page a signed-out visitor sees.
const Landing = ({ config }) => {
  const canRegister = config?.signup_open !== false;   // unknown while the server wakes up: the next page decides
  const start = canRegister ? ['/register', 'Create an account'] : ['/signin', 'Sign in'];

  return (
    <div className="landing">
      <a className="lp-skip" href="#main">Skip to content</a>
      <div className="lp-top">
        <header className="lp-wrap lp-nav">
          <Link to="/" className="brand" aria-label="Autopilot home"><BrandGlyph size={28} /><span>Autopilot</span></Link>
          <nav aria-label="Main">
            <a href="#fit" className="lp-wide">How matching works</a>
            <a href="#where" className="lp-wide">Where it looks</a>
            <a href="#assistant" className="lp-wide">Assistant</a>
          </nav>
          <Link to="/signin" className="btn btn-primary">Sign in</Link>
        </header>

        <div className="lp-wrap lp-hero">
          <div className="lp-lead">
            <h1>Find the job that fits you</h1>
            <p>Set your role, experience and city once. Autopilot searches Indian job boards and shows only what you can apply for.</p>
            <Link to={start[0]} className="lp-search">
              <Search size={20} aria-hidden="true" /><span>AI/ML Engineer, Fresher, Pune</span><b className="btn btn-primary">{start[1]}</b>
            </Link>
            <dl className="lp-facts">
              <div><dt>40+</dt><dd>company career pages checked directly</dd></div>
              <div><dt>0</dt><dd>applications sent without your yes</dd></div>
            </dl>
          </div>
          <div className="lp-stage">
            <img src="/photos/window.webp" width="560" height="580" alt="A person at a desk by a large window, reading on a laptop" fetchPriority="high" />
            <div className="lp-float lp-float-a"><AssistantMark size={34} /><span><strong>3 new fresher jobs</strong><small>in Pune and remote</small></span></div>
            <div className="lp-float lp-float-b">
              <CompanyTile name="Fernhill Labs" />
              <span><strong>Associate ML Engineer</strong><small>Bengaluru, Fresher</small></span>
              <b>8.7</b>
            </div>
          </div>
        </div>
      </div>

      <main id="main">
        <section className="lp-strip">
          <div className="lp-wrap">
            <h2>We read the career pages of</h2>
            <ul>{COMPANIES.map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        </section>

        <section className="lp-wrap lp-fit" id="fit">
          <div className="lp-copy">
            <h2>A fresher should not see “5+ years”</h2>
            <p>Many ads hide the experience they want deep in the text. Autopilot reads the whole posting, then keeps or drops the job, and tells you why.</p>
            <Link to={start[0]} className="btn btn-primary">{start[1]}</Link>
          </div>
          <div className="lp-board" role="img" aria-label="Example: three jobs that fit a fresher in India are kept, three that do not fit are left out">
            <table>
              <thead><tr><th>Job</th><th>City</th><th>Experience</th><th>Match</th></tr></thead>
              <tbody>
                {SAMPLE.map((j) => (
                  <tr key={j.title}><td><CompanyTile name={j.company} size="sm" /><span><strong>{j.title}</strong><small>{j.company}</small></span></td><td>{j.place}</td><td>{j.years}</td><td><b>{j.score}</b></td></tr>
                ))}
              </tbody>
            </table>
            <ul>{LEFT_OUT.map(([t, why]) => <li key={t}><s>{t}</s> {why}</li>)}</ul>
            <p>Example jobs</p>
          </div>
        </section>

        <section className="lp-dark" id="assistant">
          <div className="lp-wrap">
            <div className="lp-copy">
              <h2>Talk to it like a person</h2>
              <p>Say it out loud, pauses and all. The assistant finds jobs, explains a score, tailors your resume and prepares the application.</p>
              <p className="lp-promise"><Check size={18} aria-hidden="true" /> It asks before it changes anything.</p>
            </div>
            <div className="lp-chat" role="img" aria-label="Example conversation with the assistant">
              <p className="me">Umm, any AI jobs in Pune for freshers?</p>
              <p className="it"><AssistantMark size={28} phase="idle" /><span>Two fit you. The best is Python Backend Developer at Northlane Systems, 9.1 out of 10. You have Python, FastAPI and SQL.</span></p>
              <p className="me">Approve that one.</p>
              <div className="card-ask"><strong>Approve this job?</strong><span>I will tailor your resume and write a cover letter. Nothing is sent yet.</span><i>Approve</i><i>Cancel</i></div>
            </div>
          </div>
        </section>

        <section className="lp-wrap lp-where" id="where">
          <h2>One search, all of these</h2>
          <ul>{BOARDS.map((b) => <li key={b}>{b}</li>)}<li className="more">and 40+ company career pages</li></ul>
          <p>The same job on three sites is shown once.</p>
        </section>

        <section className="lp-end">
          <div className="lp-wrap">
            <h2>Start with jobs you can actually get.</h2>
            <Link to={start[0]} className="btn btn-go">{start[1]}</Link>
          </div>
        </section>
      </main>

      <footer className="lp-wrap lp-foot">
        <Link to="/" className="brand"><BrandGlyph size={24} /><span>Autopilot</span></Link>
        <nav aria-label="Footer"><a href="/workflow.html" target="_blank" rel="noopener">How the system works</a><Link to="/signin">Sign in</Link></nav>
        <small>Photograph: Matthew Henry, StockSnap (CC0). Company names show where we look for jobs; they do not endorse this site.</small>
      </footer>
    </div>
  );
};

export default Landing;
