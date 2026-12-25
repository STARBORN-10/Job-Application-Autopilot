"""
Offline tests for the assistant's voice input (services/agent/speech.py and POST /api/chat/transcribe): what is
sent to Whisper on Groq (model, language, vocabulary hint, audio), silence and Whisper's "Thank you." on noise,
size / format / empty checks, every error from the service mapped to a clear message and status, the endpoint,
its rate limit and the status flag. Groq is replaced by a mock transport, so no key is used and nothing goes online.
"""
import os
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))

from testing_utils import Checker, mock_client, use_temp_database

use_temp_database()

import httpx
from fastapi.testclient import TestClient

import routes_chat
from main import app
from services.agent import speech

client = TestClient(app)
AUDIO = b"\x1aE\xdf\xa3" + b"\x00" * 2000       # starts like a webm file; the mock never decodes it


def groq(status=200, body=None, seen=None):
    def handler(request: httpx.Request) -> httpx.Response:
        if status != 200:
            return httpx.Response(status, json={"error": {"message": "nope"}})
        return httpx.Response(200, json=body if body is not None else {
            "text": " Show my top five  Python jobs in Pune. ", "language": "English", "duration": 3.4,
            "segments": [{"no_speech_prob": 0.01}]})
    return mock_client({"api.groq.com": handler}, seen)


def error_of(func):
    try:
        func()
    except speech.SpeechError as exc:
        return exc
    return None


def run():
    check = Checker("RUNNING OFFLINE VOICE INPUT TESTS")

    check.section("1. Not configured")
    os.environ.pop("GROQ_API_KEY", None)
    err = error_of(lambda: speech.transcribe(AUDIO, client=groq()))
    check(not speech.available() and err.status == 503 and "GROQ_API_KEY" in str(err), "No key -> 503 with a hint")
    check(client.get("/api/chat/status").json()["voice_input"] is False, "Status says voice input is off")
    os.environ["GROQ_API_KEY"] = "test-key"
    check(client.get("/api/chat/status").json()["voice_input"] is True, "...and on with a key")

    check.section("2. A good recording")
    seen = []
    result = speech.transcribe(AUDIO, "voice.webm", "audio/webm;codecs=opus", client=groq(seen=seen))
    check(result == {"text": "Show my top five Python jobs in Pune.", "language": "English", "duration": 3.4},
          "Text with extra spaces cleaned up, language and duration")
    req = seen[0]
    body = req.content
    check(req.url.path == "/openai/v1/audio/transcriptions" and req.headers["authorization"] == "Bearer test-key",
          "Posted to Groq's transcription endpoint with the key")
    check(b'name="model"\r\n\r\nwhisper-large-v3\r\n' in body and b'name="language"\r\n\r\nen' in body,
          "Default model whisper-large-v3-turbo, language en")
    check(b"Pune" in body and b"approve" in body and b"verbose_json" in body, "Vocabulary hint and verbose_json sent")
    check(b'filename="voice.webm"' in body and b"Content-Type: audio/webm" in body and AUDIO[:4] in body,
          "Audio sent as a file with its base type (codecs part removed)")
    with patch.dict(os.environ, {"AGENT_STT_LANGUAGE": "", "AGENT_STT_MODEL": "whisper-large-v3"}):
        seen.clear()
        speech.transcribe(AUDIO, client=groq(seen=seen))
        check(b'name="language"' not in seen[0].content and b"whisper-large-v3\r\n" in seen[0].content,
              "Empty AGENT_STT_LANGUAGE -> auto-detect; model can be changed")

    check.section("3. Bad recordings")
    for heard, said in [("Umm, show me, show me the, uh, top jobs.", "Show me the top jobs."), ("Hmm find find jobs in Pune", "Find jobs in Pune"),
                        ("Um.", "Um."), ("Skip job 12 12", "Skip job 12 12"), ("Uh, confirm.", "Confirm."), ("Umbrella company jobs", "Umbrella company jobs")]:
        check(speech.clean_transcript(heard) == said, f"'{heard}' -> '{said}'")
    hint = speech.vocabulary(["Stage-x", "Aseuro Technologies", None, "Stage-x"] + ["Company " * 5] * 3)
    check(hint.count("Stage-x") == 1 and "Aseuro" in hint and "Pune" in hint and len(hint) < 800, "Names from the user's own list join the hint")
    check(error_of(lambda: speech.transcribe(b"", client=groq())).status == 422, "Empty recording -> 422")
    with patch.dict(os.environ, {"ASSISTANT_MAX_AUDIO_MB": "1"}):
        err = error_of(lambda: speech.transcribe(b"x" * (1024 * 1024 + 1), client=groq()))
        check(err.status == 413 and "1 MB" in str(err), "Too big -> 413 with the limit")
    err = error_of(lambda: speech.transcribe(AUDIO, "a.exe", "application/x-msdownload", client=groq()))
    check(err.status == 415, "Not audio -> 415")
    for name, body in [("Whisper's 'Thank you.' on noise", {"text": "Thank you.", "segments": [{"no_speech_prob": 0.2}]}),
                       ("High no-speech probability", {"text": "Hmm okay", "segments": [{"no_speech_prob": 0.9}]}),
                       ("Empty text", {"text": "  "})]:
        err = error_of(lambda: speech.transcribe(AUDIO, client=groq(body=body)))
        check(err is not None and err.status == 422 and "couldn't hear" in str(err), f"Silence: {name}")
    ok = speech.transcribe(AUDIO, client=groq(body={"text": "Confirm.", "segments": [{"no_speech_prob": 0.3}]}))
    check(ok["text"] == "Confirm.", "A short real word is kept")

    check.section("4. Service errors")
    for status, code, words in [(429, 429, "busy"), (401, 502, "API key"), (400, 422, "could not read"),
                                (500, 502, "had a problem")]:
        err = error_of(lambda: speech.transcribe(AUDIO, client=groq(status=status)))
        check(err.status == code and words in str(err), f"Groq HTTP {status} -> {code} ({words})")

    def boom(request):
        raise httpx.ConnectError("down")
    err = error_of(lambda: speech.transcribe(AUDIO, client=mock_client({"api.groq.com": boom})))
    check(err.status == 502 and "reach" in str(err), "Network failure -> 502")
    err = error_of(lambda: speech.transcribe(AUDIO, client=mock_client(
        {"api.groq.com": lambda r: httpx.Response(200, content=b"<html>")})))
    check(err.status == 502, "Non-JSON answer -> 502")

    check.section("5. POST /api/chat/transcribe")
    routes_chat.transcribe_limiter._hits.clear()
    with patch.object(speech, "_client", lambda: groq()):
        r = client.post("/api/chat/transcribe", files={"audio": ("voice.webm", AUDIO, "audio/webm")})
        check(r.status_code == 200 and r.json()["text"] == "Show my top five Python jobs in Pune.", "Returns the text")
        r = client.post("/api/chat/transcribe", files={"audio": ("x.txt", b"hello", "text/plain")})
        check(r.status_code == 415 and "not supported" in r.json()["detail"], "Wrong type -> 415 with a message")
        with patch.dict(os.environ, {"ASSISTANT_MAX_AUDIO_MB": "1"}):
            r = client.post("/api/chat/transcribe", files={"audio": ("v.webm", b"x" * (1024 * 1024 + 5), "audio/webm")})
            check(r.status_code == 413, "Too big -> 413 (stops reading at the limit)")
        check(client.post("/api/chat/transcribe").status_code == 422, "No file -> 422")
        with patch.dict(os.environ, {"ASSISTANT_MAX_TRANSCRIPTIONS_PER_MINUTE": "3"}):
            routes_chat.transcribe_limiter._hits.clear()
            codes = [client.post("/api/chat/transcribe", files={"audio": ("v.webm", AUDIO, "audio/webm")}).status_code
                     for _ in range(4)]
            check(codes == [200, 200, 200, 429], "Rate limit per user per minute")
    with patch.object(speech, "_client", lambda: groq(status=429)):
        routes_chat.transcribe_limiter._hits.clear()
        r = client.post("/api/chat/transcribe", files={"audio": ("v.webm", AUDIO, "audio/webm")})
        check(r.status_code == 429 and "busy" in r.json()["detail"], "Service busy -> 429 with a message")

    check.done("VOICE INPUT")


if __name__ == "__main__":
    run()
