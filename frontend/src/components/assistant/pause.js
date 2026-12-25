// Knows when someone has finished speaking (no React, no browser: easy to test).
//
// People pause to think ("find me... umm... jobs in Pune"), so a pause only counts as the end after a while, and
// that while is longer when little has been said yet. The room's own noise is measured all the time, so a fan or
// traffic is not mistaken for speech.

const MIN_LEVEL = 0.012;          // quieter than this is never speech
const START_MS = 180;             // sound must last this long to be a voice, not a click or a cough
export const NO_SPEECH_MS = 9000; // nothing said at all: stop listening

export const createPauseDetector = () => {
  let noise = 0.006;
  let last = null;
  let loudMs = 0;                 // length of the current sound
  let spokenMs = 0;               // speech so far
  let quietSince = null;
  let started = false;
  let began = null;

  // Feed one loudness reading (RMS, 0-1) with its time in ms. Returns 'waiting' | 'speaking' | 'pause' | 'done' | 'nothing'.
  return (level, now) => {
    const dt = last === null ? 0 : Math.min(200, now - last);
    last = now;
    began ??= now;
    const threshold = Math.max(MIN_LEVEL, noise * (started ? 2.2 : 3));
    if (level > threshold) {
      loudMs += dt;
      quietSince = null;
      if (loudMs >= START_MS) { started = true; spokenMs += dt; }
      noise += (level - noise) * 0.002;                              // a steady loud room is learned slowly
      return started ? 'speaking' : 'waiting';
    }
    loudMs = 0;
    noise += (level - noise) * 0.08;
    if (!started) return now - began > NO_SPEECH_MS ? 'nothing' : 'waiting';
    quietSince ??= now;
    const patience = spokenMs < 700 ? 2600 : spokenMs < 2500 ? 2100 : 1700;
    return now - quietSince >= patience ? 'done' : 'pause';
  };
};

// Loudness (RMS) of one block of samples.
export const loudness = (samples) => {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (samples.length || 1));
};
