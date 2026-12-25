import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { answerChatApproval, fetchChatStatus, fetchConversation, sendChatMessage, transcribeAudio } from '../api';
import { useRecorder, useSpeaker } from '../components/assistant/useVoice';
import { approvalSpeech, isGoodbye, parseVoiceAnswer, withScreenJob } from '../components/assistant/voice';
import { AssistantContext, AssistantScreenContext, usePipeline } from './contexts';

// The assistant's brain on the client. It lives above the pages, so the floating assistant and the full
// Assistant page show the same conversation, and an answer keeps streaming while you move between pages.
// - Text: each event from the server updates the last assistant message (tool steps, text, jobs, approval card).
// - Voice: the mic records, the server turns it into text (Whisper), and the reply is read aloud by the browser.
//   Listening ends by itself when the user stops talking; in "keep talking" mode it starts again after each reply.
//   A waiting card can be answered by saying "confirm" or "cancel"; only these clear words count.
// - screenJob: the job currently on screen, so "skip this job" works without typing its number.

// Tools that change jobs: when one succeeds, the lists on the open page reload.
const WRITE_TOOLS = new Set(['approve_job', 'skip_job', 'tailor_resume']);

let counter = 0;
const localId = () => `m${Date.now()}-${counter++}`;

// Server history ({role, content}[] + a waiting approval) -> message objects.
const fromHistory = (data) => {
  const messages = (data.messages || []).map((m) => ({ id: localId(), role: m.role, text: m.content, steps: [] }));
  if (data.pending_approval) {
    messages.push({ id: localId(), role: 'assistant', text: '', steps: [], approval: { actions: data.pending_approval, answer: null } });
  }
  return messages;
};

const AssistantProvider = ({ children }) => {
  const { jobsChanged, refresh: refreshRun } = usePipeline();
  const [status, setStatus] = useState(null);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);            // the floating panel
  const [turns, setTurns] = useState(0);              // finished answers, used for the "new reply" dot
  const [screenJob, setScreenJob] = useState(null);
  const epoch = useRef(0);                            // changes when another conversation is opened
  const speaker = useSpeaker();
  const [handsFree, setHandsFree] = useState(false);  // keep talking: listen again after every spoken reply
  const listenAgain = useRef(() => {});

  useEffect(() => {
    fetchChatStatus().then(setStatus).catch((err) => setStatus({ available: false, message: err.message }));
  }, []);

  const update = (id, change) => setMessages((ms) => ms.map((m) => (m.id === id ? change(m) : m)));

  // One streamed event -> one small change to the assistant message being written.
  const onEvent = (id, voice, startedIn) => {
    const toolNames = {};
    return (e) => {
      switch (e.type) {
        case 'conversation':
          if (e.new && epoch.current === startedIn) setConversationId(e.conversation_id);
          break;
        case 'tool_call':
          toolNames[e.id] = e.name;
          update(id, (m) => ({ ...m, steps: [...m.steps, { id: e.id, name: e.name, args: e.args, status: 'running' }] }));
          break;
        case 'tool_result': {
          const name = e.name || toolNames[e.id];
          if (e.ok && !e.result?.declined) {
            if (WRITE_TOOLS.has(name)) jobsChanged();
            if (name === 'find_new_jobs') refreshRun();
          }
          // The step may belong to an earlier message: after Approve / Cancel the result arrives in the new turn.
          const stepStatus = e.result?.declined ? 'declined' : e.ok ? 'done' : 'failed';
          setMessages((ms) => ms.map((m) => {
            const steps = m.steps?.some((s) => s.id === e.id)
              ? m.steps.map((s) => (s.id === e.id ? { ...s, status: stepStatus, error: e.result?.error } : s))
              : m.steps;
            const jobs = m.id === id && name === 'search_jobs' && e.result?.jobs?.length ? e.result.jobs : m.jobs;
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
          if (voice && epoch.current === startedIn) {
            speaker.speak(e.pending_approval ? approvalSpeech(e.pending_approval) : e.reply, () => listenAgain.current());
          }
          break;
        case 'error':
          update(id, (m) => ({ ...m, streaming: false, error: e.message }));
          break;
        default:
      }
    };
  };

  // Add an empty assistant message, stream the answer into it, and report whether it worked.
  const runTurn = async (start, { voice = false } = {}) => {
    const id = localId();
    setMessages((ms) => [...ms, { id, role: 'assistant', text: '', steps: [], streaming: true, voice }]);
    setBusy(true);
    let ok = true;
    try {
      await start(onEvent(id, voice, epoch.current));
    } catch (err) {
      ok = false;
      update(id, (m) => ({ ...m, error: err.message }));
    } finally {
      update(id, (m) => ({ ...m, streaming: false }));
      setBusy(false);
      setTurns((n) => n + 1);
    }
    return ok;
  };

  const send = async (raw, { voice = false } = {}) => {
    const typed = (raw ?? draft).trim();
    if (!typed || busy) return;
    const text = withScreenJob(typed, screenJob);
    speaker.stopSpeaking();
    if (raw === undefined) setDraft('');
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

  const waiting = messages.findLast((m) => m.approval && !m.approval.answer);

  // A finished recording -> text -> either the answer to a waiting card ("confirm" / "cancel") or a new message.
  const onRecorded = async (blob, filename) => {
    setTranscribing(true);
    try {
      const { text } = await transcribeAudio(blob, filename);
      setTranscribing(false);
      if (isGoodbye(text)) {                          // "that's all, thanks" ends the conversation, it is not a question
        setHandsFree(false);
        return;
      }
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
  useEffect(() => { listenAgain.current = () => { if (handsFree && recorder.state === 'idle') recorder.start(); }; });

  // A word was misheard: put the sentence back in the box to correct it.
  const editMessage = (text) => { setHandsFree(false); setDraft(text.replace(/ \(job #\d+\)$/, '')); };

  const newChat = useCallback(() => {
    epoch.current += 1;
    setConversationId(null);
    setMessages([]);
    setLoadError(null);
    setLoading(false);
  }, []);

  const openConversation = useCallback(async (id) => {
    epoch.current += 1;
    const mine = epoch.current;
    setConversationId(id);
    setMessages([]);
    setLoadError(null);
    setLoading(true);
    try {
      const data = await fetchConversation(id);
      if (epoch.current === mine) setMessages(fromHistory(data));
    } catch (err) {
      if (epoch.current === mine) setLoadError(err.message);
    } finally {
      if (epoch.current === mine) setLoading(false);
    }
  }, []);

  const recording = recorder.state !== 'idle';
  const unavailable = Boolean(status && !status.available);
  const voiceReady = Boolean(status?.available && status.voice_input) && recorder.supported;
  // One word for what the assistant is doing right now; the dial and its label follow it.
  const phase = recording ? 'listening' : transcribing || busy ? 'thinking' : speaker.speaking ? 'speaking' : waiting ? 'approval' : 'idle';
  const micTitle = !recorder.supported ? 'Voice input needs a browser with microphone support on https or localhost'
    : status && !status.voice_input ? 'Voice input needs GROQ_API_KEY on the server' : 'Talk instead of typing';

  const value = {
    status, unavailable, conversationId, messages, loading, loadError, busy, transcribing, recording, draft, setDraft,
    open, setOpen, turns, screenJob, recorder, speaker, voiceReady, micTitle, phase,
    handsFree, setHandsFree, editMessage, send, answer, startRecording, newChat, openConversation,
  };
  // Pages only need the setter; a separate, stable object keeps them from re-rendering on every token.
  const screen = useMemo(() => ({ setScreenJob }), []);

  return (
    <AssistantContext.Provider value={value}>
      <AssistantScreenContext.Provider value={screen}>{children}</AssistantScreenContext.Provider>
    </AssistantContext.Provider>
  );
};

export default AssistantProvider;
