import React from 'react';
import { Link } from 'react-router-dom';
import BrandGlyph from './BrandGlyph';

// Your job search drawn as a climb: every stage from "found" to "offer" is a waypoint with its job count.
// The line is solid as far as your search has got and dashed for what is still ahead; the aircraft sits
// at the furthest stage reached.
const HEIGHT = [6, 14, 27, 44, 65, 88];   // how high each waypoint sits, in % of the drawing

const SearchRoute = ({ stages }) => {
  const n = stages.length;
  const pts = stages.map((_, i) => [((i + 0.5) / n) * 600, 100 - HEIGHT[i]]);
  // Smooth curve through the waypoints, as separate legs so each can be solid or dashed.
  const leg = ([x1, y1], [x2, y2]) => `M${x1},${y1}C${x1 + 50},${y1 - 3} ${x2 - 50},${y2 + 5} ${x2},${y2}`;
  const reached = stages.reduce((last, s, i) => (s.count > 0 ? i : last), 0);

  return (
    <nav className="route" aria-label="Your search, stage by stage">
      <svg className="route-line" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
        {pts.slice(1).map((p, i) => (
          <path key={stages[i + 1].label} d={leg(pts[i], p)} className={i < reached ? 'flown' : 'ahead'} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <ol>
        {stages.map(({ label, count, to, hint }, i) => {
          const body = (
            <>
              <span className="route-dot">{i === reached && <BrandGlyph size={20} />}</span>
              <span className="route-count">{count}</span>
              <span className="route-label">{label}</span>
            </>
          );
          const className = `route-stop${i === reached ? ' here' : i < reached ? ' passed' : ''}`;
          return (
            <li key={label} style={{ '--h': HEIGHT[i] }}>
              {to.startsWith('#')
                ? <a href={to} className={className} title={hint}>{body}</a>
                : <Link to={to} className={className} title={hint}>{body}</Link>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

export default SearchRoute;
