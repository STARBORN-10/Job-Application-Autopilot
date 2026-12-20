import { useCallback, useEffect, useRef, useState } from 'react';
import { extensionFor, micErrorMessage, pickVoice, recordingType, sentences, speakableText } from './voice';

const MAX_SECONDS = 60;
const SPEAK_KEY = 'assistant_speak_replies';
const VOICE_KEY = 'assistant_voice';

const stored = (key, fallback) => {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
};
const store = (key, value) => {
  try { localStorage.setItem(key, value); } catch { /* private mode: the choice just isn't remembered */ }
};

// Microphone: record a short message with MediaRecorder. onRecorded(blob, filename) gets the audio when the user
// stops (or after 60 seconds); cancel() throws the recording away.
export const useRecorder = (onRecorded) => {
  const [state, setState] = useState('idle');          // idle | starting | recording
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState(null);
  const recorder = useRef(null);
  const timer = useRef(null);
  const keep = useRef(true);
  const callback = useRef(onRecorded);
  useEffect(() => { callback.current = onRecorded; }, [onRecorded]);

  const supported = typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && recordingType() !== null;

  const cleanup = () => {
    clearInterval(timer.current);
    recorder.current?.stream?.getTracks().forEach((t) => t.stop());   // turn the mic (and its browser indicator) off
    recorder.current = null;
  };

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }, []);

  const cancel = useCallback(() => {
    keep.current = false;
    stop();
  }, [stop]);

  const start = useCallback(async () => {
    if (recorder.current) return;
    setError(null);
    if (!supported) {
      setError(micErrorMessage(null));
      return;
    }
    setState('starting');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      setState('idle');
      setError(micErrorMessage(err));
      return;
    }
    const type = recordingType();
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    keep.current = true;
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    rec.onstop = () => {
      const mime = rec.mimeType || type || 'audio/webm';
      cleanup();
      setState('idle');
      setSeconds(0);
      if (keep.current && chunks.length) callback.current(new Blob(chunks, { type: mime }), `voice.${extensionFor(mime)}`);
    };
    recorder.current = rec;
    rec.start();
    setState('recording');
    setSeconds(0);
    const began = Date.now();
    timer.current = setInterval(() => {
      const s = Math.floor((Date.now() - began) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) rec.stop();
    }, 250);
  }, [supported]);

  useEffect(() => () => { keep.current = false; if (recorder.current?.state === 'recording') recorder.current.stop(); cleanup(); }, []);

  return { state, seconds, error, setError, supported, start, stop, cancel, maxSeconds: MAX_SECONDS };
};

// Speaker: read replies aloud with the browser's own voices (free, nothing leaves the computer).
export const useSpeaker = () => {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  const [voices, setVoices] = useState([]);
  const [voiceName, setVoiceName] = useState(() => stored(VOICE_KEY, ''));
  const [enabled, setEnabled] = useState(() => stored(SPEAK_KEY, 'true') !== 'false');
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!synth) return undefined;
    const load = () => setVoices(synth.getVoices());
    load();
    synth.addEventListener?.('voiceschanged', load);
    return () => { synth.removeEventListener?.('voiceschanged', load); synth.cancel(); };
  }, [synth]);

  const voice = pickVoice(voices, voiceName);

  const stopSpeaking = useCallback(() => {
    synth?.cancel();
    setSpeaking(false);
  }, [synth]);

  const speak = useCallback((text) => {
    const clean = speakableText(text);
    if (!synth || !enabled || !clean) return;
    synth.cancel();
    const parts = sentences(clean);
    parts.forEach((part, i) => {
      const u = new SpeechSynthesisUtterance(part);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.rate = 1.02;
      if (i === 0) u.onstart = () => setSpeaking(true);
      if (i === parts.length - 1) { u.onend = () => setSpeaking(false); u.onerror = () => setSpeaking(false); }
      synth.speak(u);
    });
  }, [synth, enabled, voice]);

  const toggle = () => setEnabled((on) => {
    store(SPEAK_KEY, String(!on));
    if (on) synth?.cancel();
    return !on;
  });

  const chooseVoice = (name) => {
    setVoiceName(name);
    store(VOICE_KEY, name);
  };

  const english = voices.filter((v) => /^en([-_]|$)/i.test(v.lang))
    .sort((a, b) => (/^en[-_]IN$/i.test(b.lang) - /^en[-_]IN$/i.test(a.lang)) || a.name.localeCompare(b.name));

  return { supported: !!synth, voices: english, voice, enabled, toggle, chooseVoice, speak, stopSpeaking, speaking };
};
