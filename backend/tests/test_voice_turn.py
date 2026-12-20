import asyncio
import base64

from app.services.voice_turn import MAX_AUDIO_BYTES, run_voice_turn


class FakeStt:
    def __init__(self, text="സ്റ്റോക്ക് എത്ര", boom=False):
        self.text, self.boom, self.calls = text, boom, []

    async def transcribe(self, audio, mime, language):
        self.calls.append((len(audio), mime, language))
        if self.boom:
            raise RuntimeError("provider detail")
        return self.text


class FakeTts:
    def __init__(self, boom=False):
        self.boom, self.spoken = boom, []

    async def speak(self, text, language):
        self.spoken.append((text, language))
        if self.boom:
            raise RuntimeError("tts down")
        return b"RIFFwav", "audio/wav"


def _agent(events, seen=None):
    async def run(text):
        if seen is not None:
            seen.append(text)
        for e in events:
            yield e

    return run


def _go(stt, tts, audio, agent):
    async def go():
        return [e async for e in run_voice_turn(stt, tts, audio, "audio/webm", agent)]

    return asyncio.run(go())


def test_happy_path_transcript_answer_and_audio():
    stt, tts, seen = FakeStt(), FakeTts(), []
    ev = _go(stt, tts, b"\x01" * 100, _agent([{"type": "tool", "tool": "stock_of"}, {"type": "text", "text": "5 ബാഗ്"}, {"type": "done"}], seen))
    assert [e["type"] for e in ev] == ["transcript", "tool", "text", "audio", "timing", "done"]
    assert seen == ["സ്റ്റോക്ക് എത്ര"]
    assert stt.calls == [(100, "audio/webm", "ml-IN")]
    assert tts.spoken == [("5 ബാഗ്", "ml-IN")]
    assert base64.b64decode(ev[3]["b64"]) == b"RIFFwav"


def test_write_proposal_is_returned_as_text_for_a_tap_and_is_not_spoken_as_done():
    tts = FakeTts()
    ev = _go(FakeStt(), tts, b"x", _agent([{"type": "confirm", "tool": "t", "summary": "Count 9", "confirm_token": "tok"}, {"type": "done"}]))
    assert [e["type"] for e in ev] == ["transcript", "confirm", "timing", "done"]
    assert tts.spoken == []  # no spoken text, nothing auto-confirmed


def test_failures_give_plain_messages_without_provider_details():
    ev = _go(FakeStt(boom=True), FakeTts(), b"x", _agent([]))
    assert "provider" not in str(ev) and ev[0]["type"] == "text"
    ev = _go(FakeStt(text="  "), FakeTts(), b"x", _agent([]))
    assert "did not hear" in ev[0]["text"]
    ev = _go(FakeStt(), FakeTts(), b"", _agent([]))
    assert "empty or too long" in ev[0]["text"]
    ev = _go(FakeStt(), FakeTts(), b"x" * (MAX_AUDIO_BYTES + 1), _agent([]))
    assert "empty or too long" in ev[0]["text"]


def test_tts_failure_still_delivers_the_text_answer():
    ev = _go(FakeStt(), FakeTts(boom=True), b"x", _agent([{"type": "text", "text": "ok"}, {"type": "done"}]))
    assert [e["type"] for e in ev] == ["transcript", "text", "audio_failed", "timing", "done"]


def test_language_normalising_and_wav_wrapper():
    import io
    import wave

    from app.services.voice_turn import normalize_language, pcm_to_wav

    assert [normalize_language(x) for x in ("ml", "ml-IN", "en", "EN-in", "auto", None, "xx")] == [
        "ml-IN", "ml-IN", "en-IN", "en-IN", "auto", "ml-IN", "ml-IN",
    ]
    w = wave.open(io.BytesIO(pcm_to_wav(b"\x00\x00" * 2400, 24000)))
    assert (w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()) == (1, 2, 24000, 2400)


def test_failover_stt_falls_through_errors_and_empty_transcripts():
    from app.services.voice_turn import FailoverStt

    async def go(clients):
        return await FailoverStt(clients).transcribe(b"x", "audio/wav", "en-IN")

    class Empty(FakeStt):
        def __init__(self):
            super().__init__(text="")

    ok = FakeStt("stock of rice")
    assert asyncio.run(go([FakeStt(boom=True), Empty(), ok])) == "stock of rice"
    assert ok.calls == [(1, "audio/wav", "en-IN")]
    import pytest

    with pytest.raises(RuntimeError):
        asyncio.run(go([FakeStt(boom=True)]))
    assert asyncio.run(go([Empty()])) == ""


def test_english_turn_passes_the_language_to_stt_and_tts():
    stt, tts = FakeStt("how much rice"), FakeTts()

    async def go():
        return [e async for e in run_voice_turn(stt, tts, b"x" * 10, "audio/wav", _agent([{"type": "text", "text": "5 bags"}, {"type": "done"}]), "en-IN")]

    ev = asyncio.run(go())
    assert stt.calls[0][2] == "en-IN" and tts.spoken == [("5 bags", "en-IN")]
    assert [e["type"] for e in ev] == ["transcript", "text", "audio", "timing", "done"]
