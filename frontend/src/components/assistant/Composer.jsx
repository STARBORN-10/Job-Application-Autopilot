import React, { useEffect, useRef } from 'react';
import { Mic, Repeat, SendHorizontal, Square, Volume2, VolumeX, X } from 'lucide-react';
import { useAssistant } from '../../context/contexts';
import { Spinner } from '../Feedback';
import AssistantMark from './AssistantMark';
import { voiceLabel } from './voice';

// What the user sees while speaking, so a thinking pause never feels like being cut off.
const HEARING = { waiting: 'Listening. Go ahead.', speaking: 'I hear you...', pause: 'Take your time. I send it when you are done.' };

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// Message box with the mic, shared by the floating assistant and the Assistant page (`full` adds the voice picker).
const Composer = ({ full = false, autoFocus = false }) => {
  const { draft, setDraft, send, busy, unavailable, recording, transcribing, recorder, speaker, voiceReady, micTitle,
    startRecording, handsFree, setHandsFree } = useAssistant();
  const inputRef = useRef(null);
  const locked = unavailable || recording || transcribing;

  // Ready to type when it opens, and again after each answer.
  useEffect(() => { if (autoFocus && !busy && !locked) inputRef.current?.focus({ preventScroll: true }); }, [autoFocus, busy, locked]);

  // Grow with the text, up to about six lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 160)}px`;
  }, [draft]);

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const placeholder = unavailable ? 'The assistant is not available'
    : recording ? 'Listening...' : transcribing ? 'Turning your voice into text...' : 'Ask about your jobs';

  return (
    <div className="composer">
      {recorder.error && (
        <div className="chat-voice-error small" role="alert">
          <span>{recorder.error}</span>
          <button type="button" className="icon-btn" onClick={() => recorder.setError(null)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {recording ? (
          <div className="listening" role="status">
            <AssistantMark size={34} phase="listening" />
            <span>{HEARING[recorder.hearing]}<small>{mmss(recorder.seconds)}</small></span>
          </div>
        ) : <textarea ref={inputRef} rows={1} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown} maxLength={1980} disabled={locked} aria-label="Message" />}
        {recording ? (
          <>
            <button type="button" className="composer-btn" onClick={recorder.cancel} aria-label="Cancel recording" title="Cancel">
              <X size={18} />
            </button>
            <button type="button" className="composer-btn composer-stop" onClick={recorder.stop} aria-label="Send now"
              title="Send now (it also sends by itself when you stop talking)" disabled={recorder.state === 'starting'}>
              <Square size={14} fill="currentColor" />
            </button>
          </>
        ) : (
          <>
            <button type="button" className="composer-btn" onClick={startRecording} disabled={busy || transcribing || !voiceReady}
              aria-label="Speak a message" title={micTitle}>
              {transcribing ? <Spinner size={16} label="Transcribing" /> : <Mic size={18} />}
            </button>
            <button type="submit" className="composer-btn composer-send" disabled={busy || !draft.trim() || unavailable} aria-label="Send">
              {busy ? <Spinner size={16} label="Answering" /> : <SendHorizontal size={17} />}
            </button>
          </>
        )}
      </form>
      {voiceReady && speaker.supported && (
        <button type="button" className={`keep-talking${handsFree ? ' on' : ''}`} aria-pressed={handsFree}
          onClick={() => { const next = !handsFree; setHandsFree(next); if (next && !recording && !busy) startRecording(); }}>
          <Repeat size={14} aria-hidden="true" /> {handsFree ? 'Keep talking: on. Say "that\'s all" to stop' : 'Keep talking (hands-free)'}
        </button>
      )}
      {full && (
        <div className="chat-hint small muted">
          <span>Enter to send, Shift+Enter for a new line</span>
          {speaker.supported && (
            <span className="chat-voice-controls">
              {speaker.speaking && <button type="button" className="link-btn" onClick={speaker.stopSpeaking}>Stop speaking</button>}
              <SpeakToggle />
              {speaker.enabled && speaker.voices.length > 0 && (
                <select className="voice-select" value={speaker.voice?.name || ''} aria-label="Reply voice"
                  onChange={(e) => speaker.chooseVoice(e.target.value)}>
                  {speaker.voices.map((v) => <option key={v.name} value={v.name}>{voiceLabel(v)}</option>)}
                </select>
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

export const SpeakToggle = () => {
  const { speaker } = useAssistant();
  if (!speaker.supported) return null;
  return (
    <button type="button" className="icon-btn" onClick={speaker.toggle} aria-pressed={speaker.enabled}
      title={speaker.enabled ? 'Voice replies on: answers to spoken messages are read aloud' : 'Voice replies off'}
      aria-label="Voice replies">
      {speaker.enabled ? <Volume2 size={17} /> : <VolumeX size={17} />}
    </button>
  );
};

export default Composer;
