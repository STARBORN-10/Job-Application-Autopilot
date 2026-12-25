import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Maximize2, Mic, SquarePen, X } from 'lucide-react';
import { useAssistant } from '../../context/contexts';
import AssistantMark from './AssistantMark';
import Composer, { SpeakToggle } from './Composer';
import Conversation from './Conversation';

const JOB_PROMPTS = ['Why did this job get its score?', 'Tailor my resume for this job', 'Skip this job'];
const PAGE_PROMPTS = {
  '/tracker': ['Which applications are still waiting?', 'How is my job search going?', 'What should I apply to next?'],
  '/applications': ['Show my latest applications', 'Did any application fail?', 'What should I apply to next?'],
  '/analytics': ['How is my job search going?', 'Show my top 5 jobs', 'Why did my best job get its score?'],
  '/resumes': ['Tailor my resume for my best job', 'Show my top 5 jobs', 'Why did my best job get its score?'],
};
const DEFAULT_PROMPTS = ['Show my top 5 jobs', 'Which remote jobs fit me best?', 'Find new jobs for me'];

const PHASE_LABEL = {
  listening: 'Listening',
  thinking: 'Working on it',
  speaking: 'Speaking',
  approval: 'Needs your approval',
  idle: 'Ready',
};

// The floating assistant, on every page except the full Assistant page (which shows the same conversation).
const AssistantDock = () => {
  const { pathname } = useLocation();
  const { open, setOpen, phase, turns, messages, busy, unavailable, status, screenJob, send, newChat, recording, recorder,
    voiceReady, startRecording, handsFree, setHandsFree } = useAssistant();
  const [seenTurns, setSeenTurns] = useState(0);
  const launcherRef = useRef(null);
  const onPage = pathname === '/assistant';
  const showing = open && !onPage;

  // Answers that finish while the panel is closed leave a dot on the button.
  if ((showing || onPage) && seenTurns !== turns) setSeenTurns(turns);
  const unread = turns > seenTurns;

  const close = useCallback(() => {
    setHandsFree(false);
    if (recording) recorder.cancel();     // never keep the mic on behind a closed panel
    setOpen(false);
    requestAnimationFrame(() => launcherRef.current?.focus({ preventScroll: true }));
  }, [recording, recorder, setOpen, setHandsFree]);

  // Ctrl+/ (Cmd+/) opens and closes it from anywhere.
  useEffect(() => {
    if (onPage) return undefined;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        if (open) close(); else setOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onPage, open, close, setOpen]);

  if (onPage) return null;

  if (!showing) {
    const note = phase !== 'idle' ? PHASE_LABEL[phase] : unread ? 'Reply ready' : null;
    return (
      <div className="dock-launcher">
        {note && <span className={`dock-note dock-note-${phase}`} role="status">{note}</span>}
        <div className="dock-pod">
          {voiceReady && (
            <button type="button" className="dock-mic" onClick={() => { setOpen(true); startRecording(); }} disabled={busy}
              aria-label="Talk to the assistant" title="Talk to the assistant">
              <Mic size={19} />
            </button>
          )}
          <button type="button" ref={launcherRef} className="dock-open" onClick={() => setOpen(true)}
            aria-label="Open the assistant" title="Ask the assistant (Ctrl + /)">
            <AssistantMark size={34} phase={phase} />
            <span className="dock-word">Assistant</span>
            {(unread || phase === 'approval') && <span className="dock-dot" />}
          </button>
        </div>
      </div>
    );
  }

  const prompts = screenJob ? JOB_PROMPTS : PAGE_PROMPTS[pathname] || DEFAULT_PROMPTS;
  const onKeyDown = (e) => {
    if (e.key === 'Escape') close();
    // Page shortcuts (A = approve, S = skip, J / K) must not fire while you are in here.
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
  };

  return (
    <section className={`dock${messages.length ? '' : ' dock-new'}`} role="dialog" aria-label="Assistant" onKeyDown={onKeyDown}>
      <header className="dock-head">
        <AssistantMark size={36} phase={phase} />
        <div className="min0 dock-title">
          <strong>Assistant</strong>
          <span className="small muted" role="status">{unavailable ? 'Not available' : handsFree && phase === 'idle' ? 'Keep talking is on' : PHASE_LABEL[phase]}</span>
        </div>
        <SpeakToggle />
        <button type="button" className="icon-btn" onClick={newChat} disabled={busy || messages.length === 0}
          aria-label="New chat" title="New chat"><SquarePen size={17} /></button>
        <Link to="/assistant" className="icon-btn" aria-label="Open the full page" title="Open the full page"><Maximize2 size={16} /></Link>
        <button type="button" className="icon-btn" onClick={close} aria-label="Close" title="Close (Esc)"><X size={19} /></button>
      </header>

      <Conversation welcome={(
        <div className="dock-welcome">
          <p className="dock-hello">{screenJob ? 'Ask about the job on your screen.' : 'What do you want to do?'}</p>
          {voiceReady && <p className="muted small">Tap the microphone and speak normally. It waits while you think and stops when you are done.</p>}
          {unavailable
            ? <p className="muted small">{status.message || 'The assistant is not set up on the server yet.'}</p>
            : (
              <div className="dock-prompts">
                {prompts.map((p) => <button key={p} type="button" onClick={() => send(p)} disabled={busy}>{p}</button>)}
              </div>
            )}
        </div>
      )} />

      {screenJob && (
        <p className="dock-context small" title={`"This job" means job #${screenJob.id}`}>
          <span className="muted">This job:</span> {screenJob.title}{screenJob.company ? `, ${screenJob.company}` : ''}
        </p>
      )}
      <Composer autoFocus />
    </section>
  );
};

export default AssistantDock;
