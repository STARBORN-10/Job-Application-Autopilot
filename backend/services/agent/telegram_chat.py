"""
The assistant in Telegram: send the bot a text or a voice note ("show my top 5 jobs", "skip the second one") and it
answers with the same agent as the website.

- Voice notes are downloaded from Telegram and turned into text with Whisper (services/agent/speech.py); the bot
  first shows what it heard, then answers in short, spoken-style text.
- Each chat is one ongoing conversation (thread "u<user>:tg<chat id>"), listed with the website's chats; /new
  starts over.
- Actions that change data (approve, skip, tailor, new search) send a card with Approve / Cancel buttons. Replying
  "confirm" or "cancel" (typed or spoken) works too; anything else cancels the card, like on the website.

Called from services/telegram_bot.py after the chat has been matched to its account, inside that user's tenant scope.
"""
import logging
import os
import re
from typing import Any, Optional

import httpx

from services import notification_service as tg
from services.agent import conversations, speech
from services.agent import graph as agent_graph
from services.agent.graph import AgentUnavailable, ConversationError

logger = logging.getLogger("telegram_chat")

CALLBACK_APPROVE = "chat:yes"
CALLBACK_CANCEL = "chat:no"
MAX_VOICE_SECONDS = 60
AUDIO_EXTENSIONS = {"audio/ogg": "ogg", "audio/opus": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a",
                    "audio/m4a": "m4a", "audio/x-m4a": "m4a", "audio/aac": "m4a", "audio/wav": "wav", "audio/x-wav": "wav",
                    "audio/flac": "flac", "audio/webm": "webm"}
HELP = ("I'm your job search assistant. Ask me things like \"show my top 5 jobs\", \"why is the second one scored "
        "lower?\" or \"skip it\" - by text or voice note. Anything that changes your data waits for your OK.\n"
        "/new starts a new conversation.")

_YES = re.compile(r"^(?:(?:yes|yeah|ok|okay)\s+)?(?:please\s+)?(?:confirm(?:ed)?|approve(?:d)?|go ahead|do it)"
                  r"(?:\s+(?:it|please|that))*$")
_NO = re.compile(r"^(?:no|nope|cancel|stop|abort|never ?mind|don'?t|do not)(?:\s+\w+){0,3}$")


def conversation_id(chat_id: Any) -> str:
    """Thread-safe id for this chat (group chat ids are negative: "-100..." -> "tgn100...")."""
    return "tg" + re.sub(r"[^0-9A-Za-z]", "n", str(chat_id))[:60]


def parse_answer(text: str) -> Optional[bool]:
    """A reply to a waiting card: True = approve, False = cancel, None = a normal message (same rules as the website)."""
    t = re.sub(r"\s+", " ", re.sub(r"[^a-z' ]+", " ", (text or "").lower())).strip()
    if not t or len(t.split()) > 6:
        return None
    if _NO.match(t):
        return False
    if _YES.match(t):
        return True
    return None


def plain(text: str) -> str:
    """Assistant markdown -> readable plain Telegram text."""
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text or "")
    text = re.sub(r"(?m)^(\s*)[*-]\s+", r"\1• ", text)
    text = re.sub(r"\*([^*\s][^*]*)\*", r"\1", text)
    return text.strip()


def card_text(actions: list[dict]) -> str:
    lines = ["Needs your approval:"]
    for a in actions:
        lines.append(f"\n{a.get('title', '')}" + (f" - {a['summary']}" if a.get("summary") else ""))
        lines += [f"• {s}" for s in a.get("steps") or []]
    lines.append("\nTap a button, or reply \"confirm\" / \"cancel\".")
    return "\n".join(lines)


CARD_KEYBOARD = {"inline_keyboard": [[{"text": "Approve", "callback_data": CALLBACK_APPROVE},
                                      {"text": "Cancel", "callback_data": CALLBACK_CANCEL}]]}


# ---------------------------------------------------------------------------
# Telegram helpers (failures are logged, never raised: the user gets a message instead)
# ---------------------------------------------------------------------------
def _send(chat_id: str, text: str, client: Optional[httpx.Client], reply_markup: Optional[dict] = None) -> None:
    try:
        tg.send_telegram_notification(text, client=client, parse_mode=None, chat_id=chat_id, reply_markup=reply_markup)
    except tg.TelegramNotificationError as exc:
        logger.warning(f"Telegram sendMessage failed: {exc}")


def _call(method: str, payload: dict, client: Optional[httpx.Client]) -> Any:
    try:
        return tg.call_telegram(method, payload, client)
    except tg.TelegramNotificationError as exc:
        logger.warning(f"Telegram {method} failed: {exc}")
        return None


def _download_voice(file_id: str, client: Optional[httpx.Client]) -> bytes:
    info = tg.call_telegram("getFile", {"file_id": file_id}, client) or {}
    path = info.get("file_path")
    if not path:
        raise speech.SpeechError("Telegram did not give me the voice note. Please send it again.", 502)
    url = f"{tg.TELEGRAM_API_BASE}/file/bot{(os.getenv('TELEGRAM_BOT_TOKEN') or '').strip()}/{path}"
    try:
        response = (client.get(url, timeout=20) if client is not None else httpx.get(url, timeout=20))
    except httpx.HTTPError:
        raise speech.SpeechError("Could not download the voice note. Please send it again.", 502)
    if response.status_code != 200:
        raise speech.SpeechError("Could not download the voice note. Please send it again.", 502)
    return response.content


def _limit(limiter) -> Optional[str]:
    """Run a website rate limiter for this user; returns its message when the user must wait."""
    from fastapi import HTTPException
    try:
        limiter.check()
        return None
    except HTTPException as exc:
        return str(exc.detail)


# ---------------------------------------------------------------------------
# One assistant turn
# ---------------------------------------------------------------------------
def _run_turn(db, user_id: Optional[int], chat_id: str, client, *, message: Optional[str] = None,
              resume: Optional[dict] = None, voice: bool = False) -> dict:
    cid = conversation_id(chat_id)
    import routes_chat
    _call("sendChatAction", {"chat_id": chat_id, "action": "typing"}, client)
    try:
        events = agent_graph.get_assistant().stream(user_id, cid, message=message, resume=resume, voice=voice)
        if message is not None:
            routes_chat._forget(user_id, conversations.touch(db, cid, f"Telegram: {message}"))
        else:
            conversations.touch(db, cid)
        done = {}
        for event in events:
            if event["type"] == "done":
                done = event
            elif event["type"] == "error":
                done = {"reply": event.get("message")}
    except ConversationError as exc:
        _send(chat_id, f"{exc}", client)
        return {"handled": False, "reason": "conversation_error"}
    except AgentUnavailable as exc:
        _send(chat_id, str(exc), client)
        return {"handled": False, "reason": "assistant_unavailable"}

    reply = plain(done.get("reply") or "")
    pending = done.get("pending_approval")
    if reply:
        _send(chat_id, reply, client)
    if pending:
        _send(chat_id, card_text(pending), client, reply_markup=CARD_KEYBOARD)
    return {"handled": True, "action": "assistant", "reply": reply, "pending_approval": bool(pending)}


def handle_message(db, message: dict, chat_id: str, user_id: Optional[int],
                   client: Optional[httpx.Client] = None) -> dict:
    """A text or voice message from a linked chat."""
    text = (message.get("text") or "").strip()
    voice_note = message.get("voice") or message.get("audio")

    if text.startswith("/"):
        command = text.split()[0].split("@")[0].lower()
        if command == "/new":
            cid = conversation_id(chat_id)
            conversations.remove(db, cid)
            import routes_chat
            routes_chat._forget(user_id, [cid])
            _send(chat_id, "Started a new conversation. What would you like to know?", client)
            return {"handled": True, "action": "new_conversation"}
        _send(chat_id, HELP, client)
        return {"handled": True, "action": "help"}

    if not text and not voice_note:
        _send(chat_id, "I can read text messages and voice notes.", client)
        return {"handled": False, "reason": "unsupported_message"}
    if not agent_graph.configured_providers():
        _send(chat_id, "The assistant is not set up on the server yet (it needs GROQ_API_KEY or GEMINI_API_KEY).",
              client)
        return {"handled": False, "reason": "assistant_unavailable"}

    import routes_chat
    is_voice = bool(voice_note)
    if is_voice:
        if (voice_note.get("duration") or 0) > MAX_VOICE_SECONDS:
            _send(chat_id, f"That voice note is too long. Please keep it under {MAX_VOICE_SECONDS} seconds.", client)
            return {"handled": False, "reason": "voice_too_long"}
        wait = _limit(routes_chat.transcribe_limiter)
        if wait:
            _send(chat_id, wait, client)
            return {"handled": False, "reason": "rate_limited"}
        try:
            audio = _download_voice(voice_note.get("file_id") or "", client)
            mime = voice_note.get("mime_type") or "audio/ogg"   # voice notes: ogg/opus; audio files: mp3, m4a...
            text = speech.transcribe(audio, f"voice.{AUDIO_EXTENSIONS.get(mime, 'ogg')}", mime)["text"]
        except (speech.SpeechError, tg.TelegramNotificationError) as exc:
            _send(chat_id, str(exc) if isinstance(exc, speech.SpeechError) else
                  "Could not download the voice note. Please send it again.", client)
            return {"handled": False, "reason": "voice_failed"}
        _send(chat_id, f"🎤 \"{text}\"", client)

    wait = _limit(routes_chat.rate_limiter)
    if wait:
        _send(chat_id, wait, client)
        return {"handled": False, "reason": "rate_limited"}

    assistant = agent_graph.get_assistant()
    decision = parse_answer(text)
    if decision is not None and assistant.pending_approval(user_id, conversation_id(chat_id)):
        result = _run_turn(db, user_id, chat_id, client, resume={"approved": decision}, voice=is_voice)
        result = {**result, "answered_card": "approved" if decision else "cancelled"}
        return {**result, "heard": text} if is_voice else result
    result = _run_turn(db, user_id, chat_id, client, message=text[:agent_graph.MAX_MESSAGE_CHARS], voice=is_voice)
    return {**result, "heard": text} if is_voice else result


def handle_callback(db, cq: dict, chat_id: str, user_id: Optional[int], client: Optional[httpx.Client] = None) -> dict:
    """An Approve / Cancel tap on an assistant card."""
    approved = cq.get("data") == CALLBACK_APPROVE
    message = cq.get("message") or {}

    def answer(text: str) -> None:
        _call("answerCallbackQuery", {"callback_query_id": cq.get("id"), "text": text}, client)

    def close_card(label: str) -> None:
        if message.get("message_id") is not None:
            _call("editMessageReplyMarkup", {"chat_id": message["chat"]["id"], "message_id": message["message_id"],
                                             "reply_markup": {"inline_keyboard": [[{"text": label,
                                                                                    "callback_data": "noop"}]]}},
                  client)

    try:
        pending = agent_graph.get_assistant().pending_approval(user_id, conversation_id(chat_id))
    except AgentUnavailable:
        pending = None
    if not pending:
        answer("Nothing is waiting for approval")
        close_card("No longer waiting")
        return {"handled": False, "reason": "nothing_waiting"}
    answer("Approved" if approved else "Cancelled")
    close_card("Approved" if approved else "Cancelled")
    result = _run_turn(db, user_id, chat_id, client, resume={"approved": approved})
    return {**result, "answered_card": "approved" if approved else "cancelled"}
