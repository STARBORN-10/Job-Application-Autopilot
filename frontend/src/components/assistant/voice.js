// Small, pure helpers for the assistant's voice mode (no React here, so they are easy to test).

// Assistant text (may contain light markdown) -> plain text that sounds right when read aloud.
export const speakableText = (text) => (text || '')
  .replace(/https?:\/\/\S+/g, '')                 // links are not read out
  .replace(/\*\*([^*]+)\*\*/g, '$1')              // **bold**
  .replace(/\*([^*\s][^*]*)\*/g, '$1')            // *italic*
  .replace(/`([^`]*)`/g, '$1')
  .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')      // list markers
  .replace(/(?:\bjob\s+)?#(\d+)/gi, 'job $1')     // "#12" and "job #12" -> "job 12"
  .replace(/(\d+(?:\.\d+)?)\s*\/\s*10\b/g, '$1 out of 10')
  .replace(/\s*[–—]\s*/g, ', ')
  .replace(/[\u202f\u00a0]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// Split into sentences: Chrome stops reading a single long utterance after about 15 seconds.
export const sentences = (text) => (text.match(/[^.!?]+[.!?]*/g) || []).map((s) => s.trim()).filter(Boolean);

const YES = /^(?:(?:yes|yeah|ok|okay)\s+)?(?:please\s+)?(?:confirm(?:ed)?|approve(?:d)?|go ahead|do it)(?:\s+(?:it|please|that))*$/;
const NO = /^(?:no|nope|cancel|stop|abort|never ?mind|don'?t|do not)(?:\s+\w+){0,3}$/;

// A spoken reply to an Approve / Cancel card. Only clear, short answers count: "confirm", "yes, approve it",
// "go ahead" -> 'approve'; "cancel", "no", "don't do it" -> 'cancel'. Anything else -> null (a normal message).
// A plain "yes" is not enough on purpose: speech recognition mishears short words.
export const parseVoiceAnswer = (text) => {
  const t = (text || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 6) return null;
  if (NO.test(t)) return 'cancel';
  if (YES.test(t)) return 'approve';
  return null;
};

// "That's all, thanks" / "stop listening": the user is done talking.
export const isGoodbye = (text) => /^(?:ok(?:ay)?[, ]+)?(?:that'?s (?:all|it)|stop listening|bye|goodbye|nothing else|no thanks?|thank you|thanks)(?:[, ]+(?:thanks?|thank you|bye|for now))*[.! ]*$/i
  .test((text || '').trim());

// "Skip this job" -> "Skip this job (job #12)" when job 12 is on screen. Only added when the message points at
// something ("this", "this one") and does not already name a job; "this week" is about time, not a job.
export const withScreenJob = (text, job) => {
  const points = /\bthis\b(?!\s+(?:morning|afternoon|evening|week|weekend|month|year|time)\b)/i.test(text);
  return job && points && !/#\d+|\bjob\s+\d+/i.test(text) ? `${text} (job #${job.id})` : text;
};

// What to say when the assistant needs approval (the card is read back before anything happens).
export const approvalSpeech = (actions = []) => {
  const what = actions.map((a) => speakableText([a.title, a.summary].filter(Boolean).join(', '))).join('. Also, ');
  return `I need your approval to ${what ? what.charAt(0).toLowerCase() + what.slice(1) : 'do this'}. `
    + 'Say confirm or cancel, or tap a button.';
};

// Voice choice: the saved one if it still exists, else an Indian English voice (natural ones first), else
// another natural English voice, else any English voice.
export const pickVoice = (voices, savedName) => {
  const english = (voices || []).filter((v) => /^en[-_]/i.test(v.lang) || v.lang === 'en');
  const natural = (v) => /natural|neural|online/i.test(v.name);
  const indian = (v) => /^en[-_]IN$/i.test(v.lang);
  return english.find((v) => v.name === savedName)
    || english.find((v) => indian(v) && natural(v))
    || english.find(indian)
    || english.find(natural)
    || english.find((v) => v.default)
    || english[0]
    || null;
};

export const voiceLabel = (v) => `${v.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+-\s+.*$/, '')
  .replace(/\s*Online \(Natural\)/, ' (natural)')}, ${v.lang}`;

// Best recording format this browser supports (Chrome/Edge/Firefox: webm/ogg opus; Safari: mp4).
export const recordingType = () => {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
    .find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
};

export const extensionFor = (type) => (type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : 'webm');

// Microphone errors in plain words.
export const micErrorMessage = (err) => {
  if (!window.isSecureContext) return 'Voice input needs a secure page (https or localhost).';
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access is blocked. Allow the microphone in your browser (address bar) and try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone was found. Connect one and try again.';
    case 'NotReadableError':
      return 'The microphone is being used by another app. Close it and try again.';
    default:
      return 'Could not start the microphone.';
  }
};
