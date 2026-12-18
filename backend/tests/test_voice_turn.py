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
    assert [e["type"] for e in ev] == ["transcript", "tool", "text", "audio", "done"]
    assert seen == ["സ്റ്റോക്ക് എത്ര"]
    assert stt.calls == [(100, "audio/webm", "ml-IN")]
    assert tts.spoken == [("5 ബാഗ്", "ml-IN")]
    assert base64.b64decode(ev[3]["b64"]) == b"RIFFwav"


def test_write_proposal_is_returned_as_text_for_a_tap_and_is_not_spoken_as_done():
    tts = FakeTts()
    ev = _go(FakeStt(), tts, b"x", _agent([{"type": "confirm", "tool": "t", "summary": "Count 9", "confirm_token": "tok"}, {"type": "done"}]))
    assert [e["type"] for e in ev] == ["transcript", "confirm", "done"]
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
    assert [e["type"] for e in ev] == ["transcript", "text", "done"]
