import React from 'react';

// The assistant's icon: a chat bubble with a voice wave in it, because you can type to it or talk to it.
// `phase` moves the wave: with your voice while listening, a ripple while thinking or speaking, still when idle.
const BARS = [9, 17, 24, 14, 8];

const AssistantMark = ({ size = 40, phase = 'idle' }) => (
  <span className={`amark amark-${phase}`} style={{ width: size, height: size }} aria-hidden="true">
    <svg viewBox="0 0 48 48" focusable="false">
      <path className="amark-bubble" d="M24 3C11.8 3 2.5 11.2 2.5 21.6c0 6 3.1 11.2 8 14.6.4.3.6.8.5 1.3l-1.2 5.6c-.2 1 .8 1.8 1.7 1.3l6.6-3.6c.4-.2.8-.3 1.2-.2 1.5.3 3.1.4 4.7.4 12.2 0 21.5-8.6 21.5-19.4S36.2 3 24 3Z" />
      <g className="amark-wave">
        {BARS.map((h, i) => <rect key={h} x={12.4 + i * 5.1} y={22 - h / 2} width="2.9" height={h} rx="1.45" style={{ '--i': i }} />)}
      </g>
    </svg>
  </span>
);

export default AssistantMark;
