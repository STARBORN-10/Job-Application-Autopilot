"""
Offline tests for the assistant in Telegram (services/agent/telegram_chat.py via telegram_bot.handle_update): text
messages, follow-ups in one ongoing conversation, Approve / Cancel cards with buttons, answering a card by typing
"confirm" / "cancel", voice notes (download from Telegram -> Whisper -> answer in voice mode), limits, /new and /help.
The LLM is the scripted fake model; Telegram and Groq are mock transports, so nothing goes online.
"""
import json
import os
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))

from testing_utils import Checker, mock_client, use_temp_database

use_temp_database()
os.environ.update({"AUTO_TAILOR_ON_APPROVE": "false", "TELEGRAM_BOT_TOKEN": "123:abc", "TELEGRAM_CHAT_ID": "555",
                   "GROQ_API_KEY": "test-key"})

import httpx
from langchain_core.messages import AIMessage
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy.orm import sessionmaker

import crud, models, schemas
import db_migrations
import routes_chat
from database import engine
from services import telegram_bot
from services.agent import conversations, speech, telegram_chat
from services.agent import graph as agent_graph
from services.agent.graph import Assistant
from agent_test_utils import ScriptedModel, answer_from, call

db_migrations.upgrade_database(engine)
Session = sessionmaker(bind=engine)
CHAT = 555
CID = telegram_chat.conversation_id(CHAT)


class FakeTelegram:
    def __init__(self):
        self.calls = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        if "/file/bot" in request.url.path:
            self.calls.append(("download", request.url.path))
            return httpx.Response(200, content=b"OggS fake voice")
        method = request.url.path.rsplit("/", 1)[-1]
        body = json.loads(request.read() or b"{}")
        self.calls.append((method, body))
        if method == "getFile":
            return httpx.Response(200, json={"ok": True, "result": {"file_id": body["file_id"], "file_path": "voice/f1.oga"}})
        return httpx.Response(200, json={"ok": True, "result": {"message_id": 9} if method == "sendMessage" else True})

    def client(self):
        return mock_client({"api.telegram.org": self.handler})

    def sent(self):
        return [b for m, b in self.calls if m == "sendMessage"]

    def methods(self):
        return [m for m, _ in self.calls]


def groq_whisper(text):
    return lambda: mock_client({"api.groq.com": lambda r: httpx.Response(200, json={
        "text": text, "language": "English", "duration": 2.0, "segments": [{"no_speech_prob": 0.02}]})})


def use_model(*script) -> ScriptedModel:
    model = ScriptedModel(script=list(script))
    agent_graph._assistant = Assistant(model=model, checkpointer=InMemorySaver())
    routes_chat.rate_limiter._hits.clear()
    routes_chat.transcribe_limiter._hits.clear()
    return model


def text(msg, chat=CHAT):
    return {"update_id": 1, "message": {"message_id": 3, "chat": {"id": chat}, "text": msg}}


def voice(duration=3, chat=CHAT):
    return {"update_id": 2, "message": {"message_id": 4, "chat": {"id": chat},
                                        "voice": {"file_id": "VOICE1", "duration": duration, "mime_type": "audio/ogg"}}}


def tap(data, chat=CHAT):
    return {"update_id": 3, "callback_query": {"id": "cq9", "from": {"id": chat}, "data": data,
                                               "message": {"message_id": 21, "chat": {"id": chat}, "text": "card"}}}


def run():
    check = Checker("RUNNING OFFLINE TELEGRAM ASSISTANT TESTS")
    db = Session()
    job = crud.create_job(db, schemas.JobCreate(title="Python Backend Engineer", company="Acme", location="Pune",
                                                score=8.4, url="https://jobs.example.in/acme", description="Python"))
    job_id = job.id

    def status():
        db.expire_all()
        return db.get(models.Job, job_id).approval_status

    check.section("1. Helpers")
    check(telegram_chat.conversation_id(-100123) == "tgn100123" and telegram_chat.conversation_id(555) == "tg555",
          "Chat id -> safe conversation id (group ids are negative)")
    check([telegram_chat.parse_answer(t) for t in ["Confirm.", "go ahead", "Cancel", "no", "yes", "skip job 3"]]
          == [True, True, False, False, None, None], "Card answers: only clear words count")
    check(telegram_chat.plain("**#1** Backend\n* *Why:* fit") == "#1 Backend\n• Why: fit", "Markdown -> plain text")

    check.section("2. A text message")
    model = use_model(call("search_jobs", {}, "s1"),
                      answer_from("s1", lambda r: f"Your best job is **#{r['jobs'][0]['id']} {r['jobs'][0]['title']}**."))
    fake = FakeTelegram()
    res = telegram_bot.handle_update(db, text("show my top jobs"), fake.client())
    check(res["handled"] and res["reply"] == f"Your best job is #{job_id} Python Backend Engineer.", "Answered with tools")
    check(fake.methods()[0] == "sendChatAction" and fake.sent()[-1]["text"] == res["reply"]
          and fake.sent()[-1]["chat_id"] == "555", "Typing indicator, then the plain-text reply to this chat")
    listed = conversations.get(db, CID)
    check(listed and listed["title"] == "Telegram: show my top jobs", "Conversation listed with the website's chats")
    check("Voice mode is ON" not in model.calls[0][0].content, "Typed message: normal (not voice) mode")

    check.section("3. Card with buttons: Cancel")
    use_model(call("skip_job", {"job_id": job_id}, "k1"), AIMessage(content="Okay, I left it as it is."))
    fake = FakeTelegram()
    res = telegram_bot.handle_update(db, text("skip it"), fake.client())
    card = fake.sent()[-1]
    check(res["pending_approval"] and card["reply_markup"]["inline_keyboard"][0][0]["callback_data"] == "chat:yes"
          and "Skip job" in card["text"] and "confirm" in card["text"], "Card sent with Approve / Cancel buttons")
    check(status() == "pending", "Nothing changed yet")
    fake = FakeTelegram()
    res = telegram_bot.handle_update(db, tap("chat:no"), fake.client())
    check(res["answered_card"] == "cancelled" and status() == "pending", "Cancel tap: declined, job unchanged")
    check(fake.methods()[:2] == ["answerCallbackQuery", "editMessageReplyMarkup"]
          and fake.calls[1][1]["reply_markup"]["inline_keyboard"][0][0]["text"] == "Cancelled"
          and fake.sent()[-1]["text"] == "Okay, I left it as it is.", "Button replaced by the outcome; reply sent")

    check.section("4. Answering a card by typing 'confirm'")
    use_model(call("skip_job", {"job_id": job_id}, "k2"), AIMessage(content="Done, I skipped it."))
    telegram_bot.handle_update(db, text("skip it"), FakeTelegram().client())
    fake = FakeTelegram()
    res = telegram_bot.handle_update(db, text("Confirm"), fake.client())
    check(res["answered_card"] == "approved" and status() == "skipped", "'Confirm' approves the waiting card")
    check(fake.sent()[-1]["text"] == "Done, I skipped it.", "Reply after the action")
    fake = FakeTelegram()
    res = telegram_bot.handle_update(db, tap("chat:yes"), fake.client())
    check(res["reason"] == "nothing_waiting" and "Nothing is waiting" in fake.calls[0][1]["text"],
          "A stale button: nothing waiting, no action")

    check.section("5. Voice notes")
    model = use_model(call("search_jobs", {}, "v1"), AIMessage(content="Your best job is the one at Acme."))
    fake = FakeTelegram()
    with patch.object(speech, "_client", groq_whisper("What is my best job?")):
        res = telegram_bot.handle_update(db, voice(), fake.client())
    check(res["handled"] and res["heard"] == "What is my best job?", "Voice note transcribed and answered")
    check(fake.methods()[:2] == ["getFile", "download"] and fake.calls[1][1].endswith("/bot123:abc/voice/f1.oga"),
          "Downloaded through getFile")
    texts = [b["text"] for b in fake.sent()]
    check(texts == ['🎤 "What is my best job?"', "Your best job is the one at Acme."], "Shows what it heard, then answers")
    check("Voice mode is ON" in model.calls[0][0].content, "Voice notes use voice mode (short spoken-style replies)")

    use_model(call("skip_job", {"job_id": job_id}, "v2"), AIMessage(content="Cancelled."))
    job_row = db.get(models.Job, job_id)
    job_row.approval_status = "pending"
    db.commit()
    telegram_bot.handle_update(db, text("skip it"), FakeTelegram().client())
    with patch.object(speech, "_client", groq_whisper("Cancel.")):
        res = telegram_bot.handle_update(db, voice(), FakeTelegram().client())
    check(res["answered_card"] == "cancelled" and status() == "pending", "A spoken 'cancel' answers the card")

    fake = FakeTelegram()
    res = telegram_bot.handle_update(db, voice(duration=95), fake.client())
    check(res["reason"] == "voice_too_long" and "under 60 seconds" in fake.sent()[-1]["text"]
          and "getFile" not in fake.methods(), "Too long: refused before downloading")
    fake = FakeTelegram()
    with patch.object(speech, "_client", groq_whisper("Thank you.")):
        res = telegram_bot.handle_update(db, voice(), fake.client())
    check(res["reason"] == "voice_failed" and "couldn't hear" in fake.sent()[-1]["text"], "Silence: friendly message")
    with patch.dict(os.environ, {"ASSISTANT_MAX_TRANSCRIPTIONS_PER_MINUTE": "1"}):
        routes_chat.transcribe_limiter._hits.clear()
        with patch.object(speech, "_client", groq_whisper("Hi")):
            use_model(AIMessage(content="Hello!"))
            telegram_bot.handle_update(db, voice(), FakeTelegram().client())
            fake = FakeTelegram()
            res = telegram_bot.handle_update(db, voice(), fake.client())
        check(res["reason"] == "rate_limited" and "wait" in fake.sent()[-1]["text"], "Voice rate limit per user")

    check.section("6. Commands, limits and setup")
    fake = FakeTelegram()
    res = telegram_bot.handle_update(db, text("/new"), fake.client())
    check(res["action"] == "new_conversation" and conversations.get(db, CID) is None
          and agent_graph.get_assistant().history(None, CID) == [], "/new forgets this chat's conversation")
    fake = FakeTelegram()
    check(telegram_bot.handle_update(db, text("/help"), fake.client())["action"] == "help"
          and "/new" in fake.sent()[-1]["text"], "/help explains what to ask")
    with patch.dict(os.environ, {"ASSISTANT_MAX_TURNS_PER_MINUTE": "1"}):
        use_model(AIMessage(content="One."), AIMessage(content="Two."))
        telegram_bot.handle_update(db, text("hello"), FakeTelegram().client())
        fake = FakeTelegram()
        res = telegram_bot.handle_update(db, text("hello again"), fake.client())
        check(res["reason"] == "rate_limited", "Text turns share the website's rate limit")
    with patch.dict(os.environ, {"GROQ_API_KEY": "", "GEMINI_API_KEY": ""}):
        fake = FakeTelegram()
        res = telegram_bot.handle_update(db, text("hello"), fake.client())
        check(res["reason"] == "assistant_unavailable" and "not set up" in fake.sent()[-1]["text"], "No LLM key: explained")
    fake = FakeTelegram()
    res = telegram_bot.handle_update(db, text("hello", chat=999), fake.client())
    check(res["reason"] == "unauthorised_chat" and not fake.calls, "Other chats are ignored (no reply, no assistant)")

    db.close()
    check.done("TELEGRAM ASSISTANT")


if __name__ == "__main__":
    run()
