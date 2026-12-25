import React from 'react';

// The logo: a briefcase with a tick. A job that has been checked for you.
const BrandGlyph = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
    <path d="M8.500 6.500V5.250A2.250 2.250 0 0 1 10.750 3h2.500a2.250 2.250 0 0 1 2.250 2.250V6.500" stroke="currentColor" strokeWidth="2" />
    <rect x="1.500" y="6" width="21" height="15.500" rx="4" fill="currentColor" />
    <path d="m7.600 13.900 3.200 3.200 6-6.300" stroke="var(--color-light)" strokeWidth="2.500" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export default BrandGlyph;
