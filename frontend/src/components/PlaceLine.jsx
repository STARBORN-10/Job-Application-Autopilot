import React from 'react';
import { MapPin } from 'lucide-react';
import { placeOf } from '../lib/places';

// Where the job is, on one line: "Pune" or "Remote".
const PlaceLine = ({ location }) => (
  <p className="place-line"><MapPin size={17} strokeWidth={1.8} aria-hidden="true" /><span className="sr-only">Location: </span>{placeOf(location)}</p>
);

export default PlaceLine;
