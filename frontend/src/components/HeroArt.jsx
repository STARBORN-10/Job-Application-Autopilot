import React from 'react';

// Decorative hero artwork: an isometric "glass city" of translucent blocks (think: companies), a few
// with glowing lime tops (think: your matches). Pure SVG built from math, so no image file and it stays
// sharp at any size. Purely visual, hidden from screen readers.

const N = 7;      // grid is N x N cells
const TW = 60;    // tile width on screen
const TH = 34;    // tile height on screen (isometric squash)

// Isometric projection: grid cell (i, j) at height z -> screen point (x, y).
const proj = (i, j, z) => [((i - j) * TW) / 2, ((i + j) * TH) / 2 - z];
const path = (pts) => `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`;
// Small deterministic "random" so the city looks the same on every render.
const rand = (i, j) => (((i * 73856093) ^ (j * 19349663)) >>> 0) % 997;

const buildCity = () => {
  const blocks = [];
  const mid = (N - 1) / 2;
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      const r = rand(i + 3, j + 5);
      const dist = Math.abs(i - mid) + Math.abs(j - mid);
      if (r % 6 === 0 || dist > 5) continue; // leave gaps so it reads as a city, not a slab
      const h = 12 + (r % 5) * 12 + Math.max(0, 4 - dist) * 16; // taller towards the centre
      blocks.push({ i, j, h, lime: r % 9 === 0 || (i === 3 && j === 2) });
    }
  }
  // Painter's order: draw the back blocks first.
  return blocks.sort((a, b) => a.i + a.j - (b.i + b.j) || a.i - b.i);
};

// The city never changes, so build it once when the file loads.
const BLOCKS = buildCity();

const HeroArt = () => {
  return (
    <svg viewBox="-215 -150 430 400" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="ha-top" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#d9f99d" stopOpacity="0.18" />
        </linearGradient>
        <linearGradient id="ha-left" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e7f5d4" stopOpacity="0.32" />
          <stop offset="1" stopColor="#7c8f6a" stopOpacity="0.12" />
        </linearGradient>
        <linearGradient id="ha-right" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4d5a45" stopOpacity="0.5" />
          <stop offset="1" stopColor="#2a3126" stopOpacity="0.25" />
        </linearGradient>
        <radialGradient id="ha-shadow">
          <stop offset="0" stopColor="#1b2019" stopOpacity="0.45" />
          <stop offset="1" stopColor="#1b2019" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="0" cy="215" rx="210" ry="40" fill="url(#ha-shadow)" />

      {BLOCKS.map(({ i, j, h, lime }) => {
        const top = [proj(i, j, h), proj(i + 1, j, h), proj(i + 1, j + 1, h), proj(i, j + 1, h)];
        const right = [proj(i + 1, j, h), proj(i + 1, j + 1, h), proj(i + 1, j + 1, 0), proj(i + 1, j, 0)];
        const left = [proj(i, j + 1, h), proj(i + 1, j + 1, h), proj(i + 1, j + 1, 0), proj(i, j + 1, 0)];
        // A floor line every 12px on the front faces gives the "glass building" look.
        const floors = [];
        for (let z = 12; z < h; z += 12) {
          floors.push(path([proj(i, j + 1, z), proj(i + 1, j + 1, z), proj(i + 1, j, z)]).replace('Z', ''));
        }
        return (
          <g key={`${i}-${j}`} stroke="rgba(238, 255, 214, 0.55)" strokeWidth="0.7" strokeLinejoin="round">
            <path d={path(left)} fill="url(#ha-left)" />
            <path d={path(right)} fill="url(#ha-right)" />
            {floors.map((d) => <path key={d} d={d} fill="none" stroke="rgba(238, 255, 214, 0.22)" />)}
            <path d={path(top)} fill={lime ? '#c0fc01' : 'url(#ha-top)'} className={lime ? 'iso-glow' : undefined}
              stroke={lime ? '#e6ff9a' : undefined} />
          </g>
        );
      })}
    </svg>
  );
};

export default HeroArt;
