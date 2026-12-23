// Airport codes for job locations, printed on the boarding passes ("Bengaluru, IN" -> BLR).
const CODES = [
  [/remote|work from home|\bwfh\b|anywhere/i, 'WFH', 'Remote'],
  [/bengaluru|bangalore/i, 'BLR'], [/pune/i, 'PNQ'], [/hyderabad/i, 'HYD'], [/navi mumbai|mumbai|thane/i, 'BOM'],
  [/delhi|gurugram|gurgaon|noida|ghaziabad|faridabad/i, 'DEL'], [/chennai/i, 'MAA'], [/kolkata/i, 'CCU'], [/ahmedabad|gandhinagar/i, 'AMD'],
  [/jaipur/i, 'JAI'], [/kochi|cochin/i, 'COK'], [/chandigarh|mohali/i, 'IXC'], [/indore/i, 'IDR'], [/nagpur/i, 'NAG'], [/coimbatore/i, 'CJB'],
  [/trivandrum|thiruvananthapuram/i, 'TRV'], [/lucknow/i, 'LKO'], [/bhubaneswar/i, 'BBI'], [/visakhapatnam|vizag/i, 'VTZ'], [/vadodara|baroda/i, 'BDQ'],
  [/\bgoa\b/i, 'GOI'], [/london/i, 'LHR'], [/new york/i, 'JFK'], [/san francisco/i, 'SFO'], [/singapore/i, 'SIN'], [/dubai/i, 'DXB'], [/berlin/i, 'BER'],
];

// { code, city } for a location; an unlisted city uses its first three letters, a missing one says TBA.
export const placeOf = (location) => {
  const text = (location || '').trim();
  const city = text.split(',')[0].trim();
  const hit = CODES.find(([re]) => re.test(text));
  if (hit) return { code: hit[1], city: hit[2] || city };
  const letters = city.normalize('NFD').replace(/[^a-z]/gi, '');
  return letters.length >= 3 ? { code: letters.slice(0, 3).toUpperCase(), city } : { code: 'TBA', city: 'Location not stated' };
};
