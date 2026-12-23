import React from 'react';

// The assistant's face: an artificial horizon, the cockpit dial that shows which way is up.
// Sky above, ground below, and fixed wings in the middle (you). `phase` moves the horizon:
// it banks while thinking, bobs while listening or speaking, and rests level when idle.
const AssistantMark = ({ size = 40, phase = 'idle' }) => (
  <span className={`amark amark-${phase}`} style={{ width: size, height: size }} aria-hidden="true">
    <svg viewBox="0 0 48 48" focusable="false">
      <g className="amark-horizon">
        <rect x="-30" y="-40" width="108" height="65" className="amark-sky" />
        <rect x="-30" y="25" width="108" height="65" className="amark-ground" />
        <path d="M-30 25H78" className="amark-line" />
        <path d="M19 17H29M21 11.5H27M19 33H29M21 38.5H27" className="amark-ticks" />
      </g>
      <path d="M8 25H17L20 29M40 25H31L28 29" className="amark-wings" />
      <circle cx="24" cy="25" r="2.2" className="amark-dot" />
    </svg>
  </span>
);

export default AssistantMark;
