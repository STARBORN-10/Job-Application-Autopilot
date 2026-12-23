import React, { useEffect, useRef } from 'react';
import { useAssistant } from '../../context/contexts';
import { ErrorState, Spinner } from '../Feedback';
import ChatMessage from './ChatMessage';

// The messages of the open conversation, or `welcome` when it is empty.
const Conversation = ({ welcome }) => {
  const { messages, loading, loadError, busy, answer, newChat } = useAssistant();
  const boxRef = useRef(null);

  // Keep the newest text in view. Scrolls only this box, never the page behind it.
  useEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight; }, [messages]);

  return (
    <div className="chat-messages" aria-live="polite" ref={boxRef}>
      {loading && <div className="center-row"><Spinner size={24} label="Loading the conversation" /></div>}
      {loadError && <ErrorState title="Could not open this conversation" message={loadError} onRetry={newChat} />}
      {!loading && !loadError && messages.length === 0 && welcome}
      {messages.map((m) => (
        <ChatMessage key={m.id} message={m} busy={busy} onAnswer={(approved) => answer(m.id, approved)} />
      ))}
    </div>
  );
};

export default Conversation;
