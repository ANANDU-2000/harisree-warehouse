"""Push-to-talk voice turn (F3): audio in -> transcript -> agent loop -> spoken answer.

Safety rule: a spoken request can only PROPOSE a write. The confirm event is returned as
text for the user to tap; there is no voice path to ``/agent/confirm``.

STT/TTS are small protocols so tests use fakes; ``SarvamStt``/``SarvamTts`` are the real
Malayalam providers (ml-IN) and need ``SARVAM_API_KEY``.
"""
from __future__ import annotations

import base64
from typing import Any, AsyncIterator, Awaitable, Callable, Protocol

import httpx

MAX_AUDIO_BYTES = 2 * 1024 * 1024
MAX_SPOKEN_CHARS = 500
LANGUAGE = "ml-IN"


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
                data={"language_code": language, "model": "saarika:v2.5"},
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
                json={"text": text[:MAX_SPOKEN_CHARS], "target_language_code": language, "model": "bulbul:v2"},
            )
            r.raise_for_status()
            audios = r.json().get("audios") or []
            if not audios:
                raise ValueError("no audio returned")
            return base64.b64decode(audios[0]), "audio/wav"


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
