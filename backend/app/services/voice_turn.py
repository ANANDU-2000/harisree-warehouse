"""Push-to-talk voice turn (F3): audio in -> transcript -> agent loop -> spoken answer.

Safety rule: a spoken request can only PROPOSE a write. The confirm event is returned as
text for the user to tap; there is no voice path to ``/agent/confirm``.

STT/TTS are small protocols so tests use fakes. Providers: Gemini (speech in, speech out) and Groq
Whisper as the speech-in fallback, which need only the AI keys already configured; ``SarvamStt`` /
``SarvamTts`` are used instead when ``SARVAM_API_KEY`` is set. Languages: ``ml-IN``, ``en-IN`` or ``auto``.
"""
from __future__ import annotations

import base64
import io
import logging
import wave
from typing import Any, AsyncIterator, Awaitable, Callable, Protocol

import httpx

MAX_AUDIO_BYTES = 2 * 1024 * 1024
MAX_SPOKEN_CHARS = 500
LANGUAGE = "ml-IN"
SUPPORTED_LANGUAGES = ("ml-IN", "en-IN", "auto")
GEMINI_STT_MODEL = "gemini-3.5-flash-lite"
GEMINI_TTS_MODEL = "gemini-2.5-flash-preview-tts"
logger = logging.getLogger(__name__)


def normalize_language(value: str | None) -> str:
    """'ml' | 'ml-IN' | 'en' | 'auto' ... -> one of SUPPORTED_LANGUAGES (default ml-IN, the app's historic setting)."""
    v = (value or "").strip().lower()
    if v in ("auto", "unknown", "mixed"):
        return "auto"
    if v.startswith("en"):
        return "en-IN"
    return "ml-IN"


def _iso(language: str) -> str | None:
    """ISO-639-1 code for Whisper, or None to let it detect."""
    return None if language == "auto" else language.split("-")[0]


def pcm_to_wav(pcm: bytes, rate: int = 24000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buf.getvalue()


class SttClient(Protocol):
    async def transcribe(self, audio: bytes, mime: str, language: str) -> str: ...


class TtsClient(Protocol):
    async def speak(self, text: str, language: str) -> tuple[bytes, str]: ...


class SarvamStt:
    def __init__(self, api_key: str) -> None:
        self._key = api_key

    async def transcribe(self, audio: bytes, mime: str, language: str) -> str:
        async with httpx.AsyncClient(timeout=20.0) as c:
            r = await c.post(
                "https://api.sarvam.ai/speech-to-text",
                headers={"api-subscription-key": self._key},
                files={"file": ("speech", audio, mime or "audio/wav")},
                data={"language_code": "unknown" if language == "auto" else language, "model": "saarika:v2.5"},
            )
            r.raise_for_status()
            return str(r.json().get("transcript") or "").strip()


class SarvamTts:
    def __init__(self, api_key: str) -> None:
        self._key = api_key

    async def speak(self, text: str, language: str) -> tuple[bytes, str]:
        async with httpx.AsyncClient(timeout=20.0) as c:
            r = await c.post(
                "https://api.sarvam.ai/text-to-speech",
                headers={"api-subscription-key": self._key},
                json={"text": text[:MAX_SPOKEN_CHARS], "target_language_code": "ml-IN" if language == "auto" else language, "model": "bulbul:v2"},
            )
            r.raise_for_status()
            audios = r.json().get("audios") or []
            if not audios:
                raise ValueError("no audio returned")
            return base64.b64decode(audios[0]), "audio/wav"


class GeminiStt:
    """Gemini reads the audio itself: noticeably better Malayalam than Whisper. WAV/MP3/OGG/FLAC/AAC only."""

    def __init__(self, api_key: str, model: str = GEMINI_STT_MODEL) -> None:
        self._key, self._model = api_key, model

    async def transcribe(self, audio: bytes, mime: str, language: str) -> str:
        said = {"ml-IN": "Malayalam", "en-IN": "English"}.get(language, "Malayalam or English")
        prompt = (
            f"Transcribe this speech exactly. The speaker uses {said} (item names may be English). "
            "Write Malayalam words in Malayalam script (for example സ്റ്റോക്കിൽ, not 'stockil'); never romanize or "
            "transliterate Malayalam into English letters. Keep genuinely English words (item names, units like bag) in English. "
            "Return only the transcript. If there is no speech, return an empty string."
        )
        async with httpx.AsyncClient(timeout=30.0) as c:
            r = await c.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{self._model}:generateContent",
                headers={"x-goog-api-key": self._key},
                json={
                    "contents": [{"parts": [{"text": prompt}, {"inline_data": {"mime_type": mime or "audio/wav", "data": base64.b64encode(audio).decode()}}]}],
                    "generationConfig": {"temperature": 0},
                },
            )
            r.raise_for_status()
        parts = r.json().get("candidates", [{}])[0].get("content", {}).get("parts", [{}])
        return str(parts[0].get("text") or "").strip()


class GroqStt:
    """Groq Whisper: fast, strong on English, weaker on Malayalam. Accepts webm/mp4/ogg/wav."""

    def __init__(self, api_key: str, model: str = "whisper-large-v3-turbo") -> None:
        self._key, self._model = api_key, model

    async def transcribe(self, audio: bytes, mime: str, language: str) -> str:
        data = {"model": self._model, "response_format": "json", "temperature": "0"}
        if _iso(language):
            data["language"] = _iso(language) or ""
        async with httpx.AsyncClient(timeout=30.0) as c:
            r = await c.post(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {self._key}"},
                files={"file": ("speech", audio, mime or "audio/wav")},
                data=data,
            )
            r.raise_for_status()
            return str(r.json().get("text") or "").strip()


class FailoverStt:
    """First provider that returns text wins; an error or an empty transcript moves on to the next."""

    def __init__(self, clients: list[SttClient]) -> None:
        self._clients = clients

    async def transcribe(self, audio: bytes, mime: str, language: str) -> str:
        last: Exception | None = None
        for c in self._clients:
            try:
                text = (await c.transcribe(audio, mime, language) or "").strip()
                if text:
                    return text
            except Exception as e:  # noqa: BLE001
                last = e
                logger.warning("stt via %s failed: %s", type(c).__name__, type(e).__name__)
        if last:
            raise last
        return ""


class GeminiTts:
    """Gemini speech: reads Malayalam and English from the text itself (no language flag needed)."""

    def __init__(self, api_key: str, model: str = GEMINI_TTS_MODEL, voice: str = "Kore") -> None:
        self._key, self._model, self._voice = api_key, model, voice

    async def speak(self, text: str, language: str) -> tuple[bytes, str]:
        async with httpx.AsyncClient(timeout=60.0) as c:
            r = await c.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{self._model}:generateContent",
                headers={"x-goog-api-key": self._key},
                json={
                    "contents": [{"parts": [{"text": text[:MAX_SPOKEN_CHARS]}]}],
                    "generationConfig": {
                        "responseModalities": ["AUDIO"],
                        "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": self._voice}}},
                    },
                },
            )
            r.raise_for_status()
        inline = r.json()["candidates"][0]["content"]["parts"][0]["inlineData"]
        pcm = base64.b64decode(inline["data"])
        rate = 24000
        if "rate=" in str(inline.get("mimeType", "")):
            try:
                rate = int(str(inline["mimeType"]).split("rate=")[1].split(";")[0])
            except ValueError:
                pass
        return pcm_to_wav(pcm, rate), "audio/wav"


AgentRunner = Callable[[str], AsyncIterator[dict[str, Any]]]


async def run_voice_turn(
    stt: SttClient,
    tts: TtsClient,
    audio: bytes,
    mime: str,
    run_agent_for_text: AgentRunner,
    language: str = LANGUAGE,
) -> AsyncIterator[dict[str, Any]]:
    if not audio or len(audio) > MAX_AUDIO_BYTES:
        yield {"type": "text", "text": "The recording is empty or too long. Please try again."}
        yield {"type": "done"}
        return
    try:
        transcript = (await stt.transcribe(audio, mime, language) or "").strip()
    except Exception:
        yield {"type": "text", "text": "I could not understand the recording. Please try again."}
        yield {"type": "done"}
        return
    if not transcript:
        yield {"type": "text", "text": "I did not hear anything. Please try again."}
        yield {"type": "done"}
        return
    yield {"type": "transcript", "text": transcript}
    final_text = ""
    async for ev in run_agent_for_text(transcript):
        if ev.get("type") == "done":
            break
        if ev.get("type") == "text":
            final_text = str(ev.get("text") or "")
        yield ev
    if final_text:
        try:
            wav, out_mime = await tts.speak(final_text, language)
            yield {"type": "audio", "mime": out_mime, "b64": base64.b64encode(wav).decode()}
        except Exception:
            pass  # the text answer is already delivered; voice output is best-effort
    yield {"type": "done"}
