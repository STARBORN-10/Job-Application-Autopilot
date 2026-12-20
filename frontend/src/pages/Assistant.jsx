import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import {
  Bot, MessageSquarePlus, MessagesSquare, Mic, SendHorizontal, Sparkles, Square, Trash, Volume2, VolumeX, X,
} from 'lucide-react';
import {
  answerChatApproval, deleteConversation, fetchChatStatus, fetchConversation, fetchConversations, sendChatMessage,
  transcribeAudio,
} from '../api';
import { useToast } from '../context/contexts';
import { ErrorState, Spinner } from '../components/Feedback';
import ChatMessage from '../components/assistant/ChatMessage';
import { useRecorder, useSpeaker } from '../components/assistant/useVoice';
import { approvalSpeech, parseVoiceAnswer, voiceLabel } from '../components/assistant/voice';

// Assistant page: chat with the AI about your job search. The answer streams in live (see sendChatMessage):
// each event from the server updates the last assistant message - tool steps, text, job results, approval card.
// Voice: the mic records a message, the server turns it into text (Whisper), and it is sent as a voice message;
// the reply (short, spoken style) is read aloud by the browser. A waiting card can be answered by saying
// "confirm" or "cancel" - the card is read out first, and only these clear words count.

const SUGGESTIONS = [
  'Show my top 5 jobs',
  'Which remote jobs score above 75%?',
  'Why did my best job get its score?',
  'How is my job search going?',
  'Find new jobs for me',
];

let counter = 0;
const localId = () => `m${Date.now()}-${counter++}`;

const ago = (iso) => {
  try { return formatDistanceToNow(new Date(iso), { addSuffix: true }); } catch { return ''; }
};

// Server history ({role, content}[] + a waiting approval) -> the page's message objects.
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const fromHistory = (data) => {
  const messages = (data.messages || []).map((m) => ({ id: localId(), role: m.role, text: m.content, steps: [] }));
  if (data.pending_approval) {
    messages.push({ id: localId(), role: 'assistant', text: '', steps: [], approval: { actions: data.pending_approval, answer: null } });
  }
  return messages;
};

const Assistant = () => {
  const { notify } = useToast();
  const [params, setParams] = useSearchParams();
  const conversationId = params.get('c');
  const [status, setStatus] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const createdHere = useRef(null);   // id of the conversation this page just started (its messages are already shown)
  const [transcribing, setTranscribing] = useState(false);
  const speaker = useSpeaker();

  const refreshConversations = useCallback(() => {
    fetchConversations().then(setConversations).catch(() => { /* the list is a convenience; the chat still works */ });
  }, []);

  useEffect(() => {
    fetchChatStatus().then(setStatus).catch((err) => setStatus({ available: false, message: err.message }));
    refreshConversations();
  }, [refreshConversations]);

  // Open the conversation named in the URL (?c=...), so a reload or a shared link shows the same chat.
  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setLoadError(null);
      return;
    }
    if (createdHere.current === conversationId) return;
    let alive = true;
    setLoading(true);
    setLoadError(null);
    fetchConversation(conversationId)
      .then((data) => { if (alive) setMessages(fromHistory(data)); })
      .catch((err) => { if (alive) { setMessages([]); setLoadError(err.message); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [conversationId]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages]);

  const update = (id, change) => setMessages((ms) => ms.map((m) => (m.id === id ? change(m) : m)));

  // One streamed event -> one small change to the assistant message being written.
  const onEvent = (id, voice) => (e) => {
    switch (e.type) {
      case 'conversation':
        if (e.new) {
          createdHere.current = e.conversation_id;
          setParams({ c: e.conversation_id }, { replace: true });
        }
        break;
      case 'tool_call':
        update(id, (m) => ({ ...m, steps: [...m.steps, { id: e.id, name: e.name, args: e.args, status: 'running' }] }));
        break;
      case 'tool_result': {
        // The step may belong to an earlier message: after Approve / Cancel the result arrives in the new turn.
        const status = e.result?.declined ? 'declined' : e.ok ? 'done' : 'failed';
        setMessages((ms) => ms.map((m) => {
          const steps = m.steps?.some((s) => s.id === e.id)
            ? m.steps.map((s) => (s.id === e.id ? { ...s, status, error: e.result?.error } : s))
            : m.steps;
          const jobs = m.id === id && e.name === 'search_jobs' && e.result?.jobs?.length ? e.result.jobs : m.jobs;
          return steps === m.steps && jobs === m.jobs ? m : { ...m, steps, jobs };
        }));
        break;
      }
      case 'token':
        update(id, (m) => ({ ...m, text: m.text + e.text }));
        break;
      case 'approval_required':
        update(id, (m) => ({ ...m, approval: { actions: e.actions, answer: null } }));
        break;
      case 'done':
        update(id, (m) => ({
          ...m,
          streaming: false,
          text: e.reply || m.text,
          approval: e.pending_approval ? { actions: e.pending_approval, answer: null } : m.approval,
        }));
        // Voice turn: read the answer aloud, or read the card back so nothing is approved unheard.
        if (voice) speaker.speak(e.pending_approval ? approvalSpeech(e.pending_approval) : e.reply);
        break;
      case 'error':
        update(id, (m) => ({ ...m, streaming: false, error: e.message }));
        break;
      default:
    }
  };

  // Add an empty assistant message, stream the answer into it, and report whether it worked.
  const runTurn = async (start, { voice = false } = {}) => {
    const id = localId();
    setMessages((ms) => [...ms, { id, role: 'assistant', text: '', steps: [], streaming: true, voice }]);
    setBusy(true);
    let ok = true;
    try {
      await start(onEvent(id, voice));
    } catch (err) {
      ok = false;
      update(id, (m) => ({ ...m, error: err.message }));
    } finally {
      update(id, (m) => ({ ...m, streaming: false }));
      setBusy(false);
      refreshConversations();
      inputRef.current?.focus();
    }
    return ok;
  };

  const send = async (raw, { voice = false } = {}) => {
    const text = (raw ?? input).trim();
    if (!text || busy) return;
    speaker.stopSpeaking();
    if (!voice) setInput('');
    if (inputRef.current) inputRef.current.style.height = '';
    // A card still waiting is cancelled by a new message (the server does the same).
    setMessages((ms) => [
      ...ms.map((m) => (m.approval && !m.approval.answer ? { ...m, approval: { ...m.approval, answer: 'superseded' } } : m)),
      { id: localId(), role: 'user', text, voice },
    ]);
    await runTurn((handler) => sendChatMessage({ message: text, conversationId, voice }, handler), { voice });
  };

  const answer = async (messageId, approved, { voice = false } = {}) => {
    speaker.stopSpeaking();
    update(messageId, (m) => ({ ...m, approval: { ...m.approval, answer: approved ? 'approved' : 'cancelled' } }));
    const ok = await runTurn((handler) => answerChatApproval(conversationId, { approved }, handler, { voice }), { voice });
    if (!ok) update(messageId, (m) => ({ ...m, approval: { ...m.approval, answer: null } }));   // let the user try again
  };

  // A finished recording -> text -> either the answer to a waiting card ("confirm" / "cancel") or a new message.
  const onRecorded = async (blob, filename) => {
    setTranscribing(true);
    try {
      const { text } = await transcribeAudio(blob, filename);
      const waiting = [...messages].reverse().find((m) => m.approval && !m.approval.answer);
      const decision = waiting ? parseVoiceAnswer(text) : null;
      if (decision) {
        setMessages((ms) => [...ms, { id: localId(), role: 'user', text, voice: true }]);
        await answer(waiting.id, decision === 'approve', { voice: true });
      } else {
        await send(text, { voice: true });
      }
    } catch (err) {
      recorder.setError(err.message);
    } finally {
      setTranscribing(false);
    }
  };
  const recorder = useRecorder(onRecorded);

  const startRecording = () => {
    speaker.stopSpeaking();
    recorder.start();
  };

  const newChat = () => {
    createdHere.current = null;
    setParams({});
    setHistoryOpen(false);
    inputRef.current?.focus();
  };

  const openChat = (id) => {
    createdHere.current = null;
    setParams({ c: id });
    setHistoryOpen(false);
  };

  const removeChat = async (chat) => {
    if (!window.confirm(`Delete the conversation "${chat.title}"? This cannot be undone.`)) return;
    try {
      await deleteConversation(chat.id);
      if (chat.id === conversationId) newChat();
      refreshConversations();
      notify({ type: 'success', title: 'Conversation deleted' });
    } catch (err) {
      notify({ type: 'error', title: 'Could not delete the conversation', message: err.message });
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const grow = (e) => {
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
  };

  const unavailable = status && !status.available;
  const recording = recorder.state !== 'idle';
  const voiceReady = !!status?.voice_input && recorder.supported;
  const micTitle = !recorder.supported ? 'Voice input needs a browser with microphone support on https or localhost'
    : status && !status.voice_input ? 'Voice input needs GROQ_API_KEY on the server' : 'Talk instead of typing';

  return (
    <div className="assistant-page">
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title"><Sparkles size={24} className="text-primary" aria-hidden="true" /> Assistant</h1>
          <p className="page-description">Ask about your jobs in plain English. Anything that changes your data waits for your approval.</p>
        </div>
        <div className="btn-group">
          <button type="button" className="btn btn-outline chat-history-toggle" onClick={() => setHistoryOpen((o) => !o)}
            aria-expanded={historyOpen}>
            <MessagesSquare size={16} /> Chats
          </button>
          <button type="button" className="btn btn-primary" onClick={newChat} disabled={busy}>
            <MessageSquarePlus size={16} /> New chat
          </button>
        </div>
      </div>

      {unavailable && <ErrorState title="The assistant is not set up yet" message={status.message} />}

      <div className="chat-layout">
        <aside className={`chat-history card${historyOpen ? ' open' : ''}`} aria-label="Your conversations">
          <div className="chat-history-title">Recent chats</div>
          {conversations.length === 0 && <p className="small muted">No conversations yet.</p>}
          <ul>
            {conversations.map((c) => (
              <li key={c.id} className={c.id === conversationId ? 'active' : undefined}>
                <button type="button" className="chat-history-item" onClick={() => openChat(c.id)} disabled={busy}>
                  <span className="chat-history-name" title={c.title}>{c.title}</span>
                  <span className="small muted">{ago(c.updated_at)}</span>
                </button>
                <button type="button" className="icon-btn" onClick={() => removeChat(c)} aria-label={`Delete "${c.title}"`}
                  title="Delete" disabled={busy}>
                  <Trash size={15} />
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="chat-panel card" aria-label="Conversation">
          <div className="chat-messages" aria-live="polite">
            {loading && <div className="center-row"><Spinner size={24} label="Loading the conversation" /></div>}
            {loadError && <ErrorState title="Could not open this conversation" message={loadError} onRetry={newChat} />}
            {!loading && !loadError && messages.length === 0 && (
              <div className="chat-welcome">
                <div className="chat-welcome-icon"><Bot size={30} aria-hidden="true" /></div>
                <h2>How can I help with your job search?</h2>
                <p className="muted">I can find and compare your jobs, explain scores, show your applications, and - with your
                  approval - approve or skip jobs, tailor your resume or start a new search.</p>
                <div className="chat-suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" className="chip-btn" onClick={() => send(s)} disabled={busy || unavailable}>{s}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <ChatMessage key={m.id} message={m} busy={busy} onAnswer={(approved) => answer(m.id, approved)} />
            ))}
            <div ref={endRef} />
          </div>

          <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <textarea
              ref={inputRef}
              className="form-control"
              rows={1}
              value={input}
              placeholder={unavailable ? 'The assistant is not available'
                : recording ? 'Listening... tap stop when you are done' : transcribing ? 'Turning your voice into text...'
                  : 'Ask about your jobs...'}
              onChange={(e) => setInput(e.target.value)}
              onInput={grow}
              onKeyDown={onKeyDown}
              maxLength={2000}
              disabled={unavailable || recording || transcribing}
              aria-label="Message"
            />
            {recording ? (
              <>
                <span className="rec-timer" aria-live="polite"><span className="rec-dot" /> {mmss(recorder.seconds)}</span>
                <button type="button" className="btn btn-outline" onClick={recorder.cancel} aria-label="Cancel recording"
                  title="Cancel">
                  <X size={18} />
                </button>
                <button type="button" className="btn btn-danger mic-btn" onClick={recorder.stop}
                  aria-label="Stop and send" title="Stop and send" disabled={recorder.state === 'starting'}>
                  <Square size={16} fill="currentColor" />
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-outline mic-btn" onClick={startRecording}
                disabled={busy || unavailable || transcribing || !voiceReady} aria-label="Speak a message" title={micTitle}>
                {transcribing ? <Spinner size={16} label="Transcribing" /> : <Mic size={18} />}
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy || !input.trim() || unavailable || recording}
              aria-label="Send">
              {busy ? <Spinner size={16} label="Answering" /> : <SendHorizontal size={18} />}
            </button>
          </form>
          {recorder.error && (
            <div className="chat-voice-error small" role="alert">
              <span>{recorder.error}</span>
              <button type="button" className="icon-btn" onClick={() => recorder.setError(null)} aria-label="Dismiss">
                <X size={14} />
              </button>
            </div>
          )}
          <div className="chat-hint small muted">
            <span>Enter to send · Shift+Enter for a new line{voiceReady ? ' · tap the mic to talk' : ''}</span>
            {speaker.supported && (
              <span className="chat-voice-controls">
                {speaker.speaking && (
                  <button type="button" className="link-btn" onClick={speaker.stopSpeaking}>Stop speaking</button>
                )}
                <button type="button" className="icon-btn" onClick={speaker.toggle} aria-pressed={speaker.enabled}
                  title={speaker.enabled ? 'Voice replies on: answers to spoken messages are read aloud' : 'Voice replies off'}
                  aria-label={speaker.enabled ? 'Turn voice replies off' : 'Turn voice replies on'}>
                  {speaker.enabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                </button>
                {speaker.enabled && speaker.voices.length > 0 && (
                  <select className="voice-select" value={speaker.voice?.name || ''} aria-label="Reply voice"
                    onChange={(e) => speaker.chooseVoice(e.target.value)}>
                    {speaker.voices.map((v) => <option key={v.name} value={v.name}>{voiceLabel(v)}</option>)}
                  </select>
                )}
              </span>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

export default Assistant;
