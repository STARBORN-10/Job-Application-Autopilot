// The city of a job location, short enough for a list row ("Bengaluru, IN" -> "Bengaluru").
const REMOTE = /remote|work from home|\bwfh\b|anywhere/i;

export const placeOf = (location) => {
  const text = (location || '').trim();
  if (REMOTE.test(text)) return 'Remote';
  return text.split(',')[0].trim() || 'Location not stated';
};
