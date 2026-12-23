import React from 'react';
import { placeOf } from '../lib/places';
import BrandGlyph from './BrandGlyph';

// The route printed on a boarding pass: from you to the city of the job.
const TicketRoute = ({ location }) => {
  const { code, city } = placeOf(location);
  return (
    <div className="troute" role="img" aria-label={`Location: ${city}`}>
      <span className="troute-end"><b>YOU</b><small>Today</small></span>
      <span className="troute-line"><BrandGlyph size={22} /></span>
      <span className="troute-end"><b>{code}</b><small>{city}</small></span>
    </div>
  );
};

export default TicketRoute;
