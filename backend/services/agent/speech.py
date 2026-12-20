"""
Speech to text for the assistant's voice mode: audio in, text out, with Whisper on Groq (free tier).

The browser (or Telegram) records a short voice message; we send it to Groq's OpenAI-compatible
/audio/transcriptions endpoint and get the words back. Spoken replies are made by the browser itself
(speechSynthesis), so text to speech costs nothing and needs no server code.

Settings (backend/.env):
    GROQ_API_KEY                needed (the same key the assistant uses)
    AGENT_STT_MODEL             default whisper-large-v3-turbo
    AGENT_STT_LANGUAGE          default "en" (English text, also for Indian-accented speech and Hinglish);
                                empty = let Whisper detect the language
    ASSISTANT_MAX_AUDIO_MB      default 5 (about 5 minutes of compressed speech; the page stops at 60 seconds)
"""
import logging
import os
from typing import Optional

import httpx

logger = logging.getLogger("agent.speech")

GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
DEFAULT_STT_MODEL = "whisper-large-v3-turbo"
TIMEOUT_SECONDS = 30
NO_SPEECH_THRESHOLD = 0.6       # Whisper's own "this segment is silence" probability
# Whisper invents these on silence or background noise; alone they are never a real request.
SILENCE_PHRASES = {"you", "thank you", "thank you.", "thanks for watching!", "thanks for watching", ".", "bye."}
# Words the assistant hears often: helps Whisper spell them right (names of tools, tech, Indian cities).
VOCABULARY_HINT = ("Job search assistant. Jobs, resume, cover letter, approve, skip, confirm, cancel, tailor, score, "
                   "Python, Java, React, FastAPI, Django, SQL, AI, ML, data scientist, backend, frontend, full stack, "
                   "internship, fresher, remote, Pune, Bengaluru, Hyderabad, Mumbai, Chennai, Delhi, Noida, Gurugram.")

AUDIO_TYPES = {
    "audio/webm", "video/webm", "audio/ogg", "audio/opus", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac",
    "audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/wave", "audio/flac",
}


class SpeechError(Exception):
    """A problem the user can understand; status is the HTTP status to answer with."""

    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.status = status


def _api_key() -> str:
    return (os.getenv("GROQ_API_KEY") or "").strip()


def available() -> bool:
    return bool(_api_key())


def max_audio_bytes() -> int:
    try:
        mb = float(os.getenv("ASSISTANT_MAX_AUDIO_MB") or 5)
    except ValueError:
        mb = 5
    return int(max(0.5, min(mb, 25)) * 1024 * 1024)   # Groq accepts up to 25 MB on the free tier


def _base_type(content_type: Optional[str]) -> str:
    return (content_type or "").split(";")[0].strip().lower()   # "audio/webm;codecs=opus" -> "audio/webm"


def _client() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT_SECONDS)


def _is_silence(data: dict, text: str) -> bool:
    if text.strip().lower() in SILENCE_PHRASES:
        return True
    segments = data.get("segments") or []
    probs = [s.get("no_speech_prob") for s in segments if isinstance(s.get("no_speech_prob"), (int, float))]
    return bool(probs) and min(probs) > NO_SPEECH_THRESHOLD


def transcribe(audio: bytes, filename: str = "voice.webm", content_type: Optional[str] = "audio/webm",
               client: Optional[httpx.Client] = None) -> dict:
    """
    Audio bytes -> {"text", "language", "duration"}. Raises SpeechError with a message for the user when the
    audio is empty, too long, of an unknown type, silent, or when Groq refuses or is unreachable.
    """
    if not available():
        raise SpeechError("Voice input needs GROQ_API_KEY in backend/.env (free at console.groq.com).", 503)
    if not audio:
        raise SpeechError("The recording is empty. Hold the mic a little longer and try again.")
    if len(audio) > max_audio_bytes():
        raise SpeechError(f"The recording is too long (limit {max_audio_bytes() // (1024 * 1024)} MB).", 413)
    kind = _base_type(content_type)
    if kind not in AUDIO_TYPES:
        raise SpeechError("This audio format is not supported. Please record again.", 415)

    data = {"model": (os.getenv("AGENT_STT_MODEL") or DEFAULT_STT_MODEL).strip(), "response_format": "verbose_json",
            "temperature": "0", "prompt": VOCABULARY_HINT}
    language = os.getenv("AGENT_STT_LANGUAGE", "en").strip()
    if language:
        data["language"] = language
    files = {"file": (filename or "voice.webm", audio, kind)}
    own = client is None
    http = client or _client()
    try:
        response = http.post(GROQ_TRANSCRIBE_URL, data=data, files=files,
                             headers={"Authorization": f"Bearer {_api_key()}"}, timeout=TIMEOUT_SECONDS)
    except httpx.HTTPError as exc:
        logger.warning(f"Speech to text request failed: {type(exc).__name__}")
        raise SpeechError("Could not reach the speech service. Please try again.", 502)
    finally:
        if own:
            http.close()

    if response.status_code == 429:
        raise SpeechError("The speech service is busy (free-tier limit). Please try again in a minute.", 429)
    if response.status_code in (401, 403):
        logger.error("Groq rejected the API key for speech to text")
        raise SpeechError("The speech service rejected the API key. Check GROQ_API_KEY.", 502)
    if response.status_code == 400:
        raise SpeechError("The speech service could not read this recording. Please try again.", 422)
    if response.status_code >= 300:
        logger.warning(f"Speech to text failed with HTTP {response.status_code}")
        raise SpeechError("The speech service had a problem. Please try again.", 502)

    try:
        body = response.json()
    except ValueError:
        raise SpeechError("The speech service sent an unexpected answer. Please try again.", 502)
    text = " ".join((body.get("text") or "").split())
    if not text or _is_silence(body, text):
        raise SpeechError("I couldn't hear anything. Please speak a bit closer to the mic.")
    return {"text": text[:2000], "language": body.get("language"), "duration": body.get("duration")}
