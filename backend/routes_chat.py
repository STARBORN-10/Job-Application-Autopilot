"""
Assistant chat endpoints: /api/chat/*

Answers are streamed with Server-Sent Events (SSE): the response stays open and the server writes small events
as they happen, so the page can show "Searching jobs..." and the answer word by word instead of waiting for the end.
Each event is two lines and a blank line:

    event: token
    data: {"type": "token", "text": "Here are"}

Event types: conversation (id of a new conversation), token, tool_call, tool_result, approval_required,
done (final reply; pending_approval when the assistant is waiting for Approve / Cancel) and error.

POST /api/chat/messages                         send a message (starts a new conversation without conversation_id)
POST /api/chat/conversations/{id}/approval      answer an Approve / Cancel card (needs X-Admin-Key when
                                                ADMIN_API_KEY is set, like the dashboard's Approve button)
GET  /api/chat/conversations                    the user's conversations, newest first
GET  /api/chat/conversations/{id}               messages and any waiting approval
DELETE /api/chat/conversations/{id}             forget a conversation
GET  /api/chat/status                           is the assistant available, which providers, which tools
POST /api/chat/transcribe                       voice input: an audio recording -> its text (Whisper on Groq)

The app-wide sign-in check (auth.authenticate) runs first, so every endpoint knows the user, and everything here is
scoped to that user: their conversations, their memory threads, and tools that only see their jobs.
"""
import collections
import json
import logging
import os
import threading
import time
import uuid
from typing import Iterator, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

import auth
import crud
import tenancy
from database import get_db
from security import require_admin
from services.agent import conversations, speech
from services.agent import graph as agent_graph
from services.agent.graph import AgentUnavailable, ConversationError
from services.agent.tools import list_tools

logger = logging.getLogger("chat_routes")
router = APIRouter(prefix="/api/chat", tags=["assistant"])

CONVERSATION_ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"
SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}   # no proxy buffering: events arrive live


class MessageIn(BaseModel):
    message: str = Field(..., min_length=1, max_length=agent_graph.MAX_MESSAGE_CHARS)
    conversation_id: Optional[str] = Field(None, pattern=CONVERSATION_ID_PATTERN)
    voice: bool = Field(False, description="Voice mode: short replies that read well aloud.")


class ApprovalIn(BaseModel):
    approved: Optional[bool] = Field(None, description="One answer for every action on the card.")
    decisions: Optional[dict[str, bool]] = Field(None, description="One answer per action id.")
    voice: bool = False


# ---------------------------------------------------------------------------
# Free-tier protection: at most N assistant turns per user per minute
# ---------------------------------------------------------------------------
class RateLimiter:
    def __init__(self, env_name: str, default_per_minute: int):
        self.env_name = env_name
        self.default = default_per_minute
        self._hits: dict[str, collections.deque] = {}
        self._lock = threading.Lock()

    def limit(self) -> int:
        try:
            return max(1, int(os.getenv(self.env_name, self.default)))
        except (TypeError, ValueError):
            return self.default

    def check(self) -> None:
        """Raise 429 when the current user already used their turns in the last 60 seconds."""
        now, key, limit = time.monotonic(), tenancy.current_key(), self.limit()
        with self._lock:
            hits = self._hits.setdefault(key, collections.deque())
            while hits and now - hits[0] > 60:
                hits.popleft()
            if len(hits) >= limit:
                wait = int(60 - (now - hits[0])) + 1
                raise HTTPException(status_code=429, headers={"Retry-After": str(wait)},
                                    detail=f"You are sending messages quickly. Please wait {wait} second(s).")
            hits.append(now)


rate_limiter = RateLimiter("ASSISTANT_MAX_TURNS_PER_MINUTE", 15)
transcribe_limiter = RateLimiter("ASSISTANT_MAX_TRANSCRIPTIONS_PER_MINUTE", 12)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def sse(event: dict) -> str:
    return f"event: {event['type']}\ndata: {json.dumps(event, ensure_ascii=False, default=str)}\n\n"


def _sse_stream(events: Iterator[dict], first: Optional[dict] = None) -> Iterator[str]:
    if first is not None:
        yield sse(first)
    try:
        for event in events:
            yield sse(event)
    except Exception:
        logger.exception("Assistant turn failed while streaming")
        yield sse({"type": "error", "message": "Something went wrong while answering. Please try again."})


def _start(events_factory) -> Iterator[dict]:
    """Run the assistant's checks; known problems become normal HTTP errors before streaming starts."""
    try:
        return events_factory()
    except ConversationError as exc:
        raise HTTPException(status_code=409 if "still answering" in str(exc) or "no action waiting" in str(exc)
                            else 422, detail=str(exc))
    except AgentUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))


def _forget(user_id: Optional[int], conversation_ids: list[str]) -> None:
    for cid in conversation_ids:
        try:
            agent_graph.get_assistant().delete(user_id, cid)
        except Exception:
            logger.warning(f"Could not delete assistant memory for conversation {cid}")


def forget_all_conversations(db: Session, user_id: Optional[int]) -> None:
    """Delete every saved assistant conversation of this user (used when the account is deleted)."""
    _forget(user_id, [c["id"] for c in conversations.list_conversations(db)])


def _streaming(events: Iterator[dict], first: Optional[dict] = None) -> StreamingResponse:
    return StreamingResponse(_sse_stream(events, first), media_type="text/event-stream", headers=SSE_HEADERS)


# ---------------------------------------------------------------------------
# Endpoints (plain `def`: FastAPI runs them in a worker thread, so a slow LLM call never blocks the server)
# ---------------------------------------------------------------------------
@router.get("/status")
def chat_status():
    providers = agent_graph.configured_providers()
    return {
        "available": bool(providers),
        "providers": providers,
        "message": None if providers else "Set GROQ_API_KEY or GEMINI_API_KEY in backend/.env (both have free tiers).",
        "max_turns_per_minute": rate_limiter.limit(),
        "voice_input": speech.available(),
        "max_audio_mb": round(speech.max_audio_bytes() / (1024 * 1024), 1),
        "tools": [{"name": t.name, "needs_approval": t.needs_approval} for t in list_tools()],
    }


def _spoken_names(db: Session) -> list[str]:
    """Names the user is likely to say: companies and roles from their newest jobs, and where they want to work."""
    try:
        settings = crud.get_general_settings(db)
        jobs = crud.get_jobs(db, limit=25)
        return [settings.active_role, *settings.preferred_locations.split(","), *(j.company for j in jobs), *(j.title for j in jobs[:6])]
    except Exception:
        logger.warning("Could not read names for the speech hint")
        return []


@router.post("/transcribe")
def transcribe_audio(audio: UploadFile = File(..., description="A short voice recording (webm, ogg, mp4, wav...)"),
                     db: Session = Depends(get_db)):
    """Voice input: returns {"text"} for the page to send as a normal (voice) message. Nothing is stored."""
    limit = speech.max_audio_bytes()
    data = audio.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status_code=413, detail=f"The recording is too long (limit {limit // (1024 * 1024)} MB).")
    transcribe_limiter.check()
    try:
        return speech.transcribe(data, audio.filename or "voice.webm", audio.content_type, words=_spoken_names(db))
    except speech.SpeechError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc))


@router.post("/messages")
def send_message(payload: MessageIn, request: Request, db: Session = Depends(get_db)):
    user_id = auth.current_user_id(request)
    is_new = payload.conversation_id is None
    conversation_id = payload.conversation_id or uuid.uuid4().hex
    rate_limiter.check()
    events = _start(lambda: agent_graph.get_assistant().stream(user_id, conversation_id, message=payload.message,
                                                               voice=payload.voice))
    _forget(user_id, conversations.touch(db, conversation_id, payload.message))
    return _streaming(events, {"type": "conversation", "conversation_id": conversation_id, "new": is_new})


@router.post("/conversations/{conversation_id}/approval", dependencies=[Depends(require_admin)])
def answer_approval(conversation_id: str, payload: ApprovalIn, request: Request, db: Session = Depends(get_db)):
    if payload.approved is None and not payload.decisions:
        raise HTTPException(status_code=422, detail="Send approved (true/false) or decisions ({action id: true/false}).")
    user_id = auth.current_user_id(request)
    _check_id(conversation_id)
    rate_limiter.check()
    resume = {"decisions": payload.decisions} if payload.decisions else {"approved": bool(payload.approved)}
    events = _start(lambda: agent_graph.get_assistant().stream(user_id, conversation_id, resume=resume,
                                                               voice=payload.voice))
    conversations.touch(db, conversation_id)
    return _streaming(events)


@router.get("/conversations")
def list_conversations(db: Session = Depends(get_db)):
    return conversations.list_conversations(db)


@router.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: str, request: Request, db: Session = Depends(get_db)):
    _check_id(conversation_id)
    info = conversations.get(db, conversation_id)
    if info is None:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    user_id = auth.current_user_id(request)
    assistant = agent_graph.get_assistant()
    try:
        messages = assistant.history(user_id, conversation_id)
        pending = assistant.pending_approval(user_id, conversation_id)
    except AgentUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    return {**info, "messages": messages, "pending_approval": pending}


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, request: Request, db: Session = Depends(get_db)):
    _check_id(conversation_id)
    if not conversations.remove(db, conversation_id):
        raise HTTPException(status_code=404, detail="Conversation not found.")
    _forget(auth.current_user_id(request), [conversation_id])
    return {"deleted": conversation_id}


def _check_id(conversation_id: str) -> None:
    try:
        agent_graph.thread_key(None, conversation_id)
    except ConversationError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
