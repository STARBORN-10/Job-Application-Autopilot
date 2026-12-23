import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { MessagesSquare, SquarePen, Trash } from 'lucide-react';
import { deleteConversation, fetchConversations } from '../api';
import { useAssistant, useToast } from '../context/contexts';
import { ErrorState } from '../components/Feedback';
import AssistantMark from '../components/assistant/AssistantMark';
import Composer from '../components/assistant/Composer';
import Conversation from '../components/assistant/Conversation';

// Assistant page: the full-size view of the conversation, plus past chats. The chat itself lives in
// AssistantProvider and is shared with the floating assistant.

const SUGGESTIONS = [
  'Show my top 5 jobs',
  'Which remote jobs score above 75%?',
  'Why did my best job get its score?',
  'How is my job search going?',
  'Find new jobs for me',
];

const ago = (iso) => {
  try { return formatDistanceToNow(new Date(iso), { addSuffix: true }); } catch { return ''; }
};

const Assistant = () => {
  const { notify } = useToast();
  const { status, unavailable, conversationId, busy, phase, turns, send, newChat, openConversation } = useAssistant();
  const [params, setParams] = useSearchParams();
  const urlId = params.get('c');
  const [conversations, setConversations] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  const refreshConversations = useCallback(() => {
    fetchConversations().then(setConversations).catch(() => { /* the list is a convenience; the chat still works */ });
  }, []);
  useEffect(() => { refreshConversations(); }, [refreshConversations, turns]);

  // The conversation is named in the URL (?c=...), so a reload or a shared link shows the same chat.
  // URL -> chat: a link, a reload or the Back button.
  const current = useRef(conversationId);
  useEffect(() => { current.current = conversationId; }, [conversationId]);
  useEffect(() => {
    if (urlId && urlId !== current.current) {
      current.current = urlId;
      openConversation(urlId);
    }
  }, [urlId, openConversation]);
  // Chat -> URL: a new conversation got its id, or the page opened on a chat started in the floating assistant.
  const written = useRef(urlId ? conversationId : undefined);
  useEffect(() => {
    if (written.current === conversationId) return;
    written.current = conversationId;
    if (urlId !== conversationId) setParams(conversationId ? { c: conversationId } : {}, { replace: true });
  }, [conversationId, urlId, setParams]);

  const startNew = () => { newChat(); setHistoryOpen(false); };
  const openChat = (id) => { setParams({ c: id }); setHistoryOpen(false); };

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

  return (
    <div className="assistant-page">
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Assistant</h1>
          <p className="page-description">Ask in plain English, by text or voice. Anything that changes your data waits for your approval.</p>
        </div>
        <div className="btn-group">
          <button type="button" className="btn btn-outline chat-history-toggle" onClick={() => setHistoryOpen((o) => !o)}
            aria-expanded={historyOpen}>
            <MessagesSquare size={16} /> Chats
          </button>
          <button type="button" className="btn btn-outline" onClick={startNew} disabled={busy}>
            <SquarePen size={16} /> New chat
          </button>
        </div>
      </div>

      {unavailable && <ErrorState title="The assistant is not set up yet" message={status.message} />}

      <div className="chat-layout">
        <aside className={`chat-history${historyOpen ? ' open' : ''}`} aria-label="Your conversations">
          <h2 className="chat-history-title">Recent chats</h2>
          {conversations.length === 0 && <p className="small muted">Your chats will be listed here.</p>}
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
          <Conversation welcome={(
            <div className="chat-welcome">
              <AssistantMark size={84} phase={phase} />
              <h2>How can I help with your job search?</h2>
              <p className="muted">I can find and compare your jobs, explain scores and show your applications. With your
                approval I can also approve or skip jobs, tailor your resume or start a new search.</p>
              <div className="chat-suggestions">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="chip-btn" onClick={() => send(s)} disabled={busy || unavailable}>{s}</button>
                ))}
              </div>
            </div>
          )} />
          <Composer full autoFocus />
        </section>
      </div>
    </div>
  );
};

export default Assistant;
