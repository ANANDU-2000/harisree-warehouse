"""The truth check. The same cases are run by web/src/features/advisor/grounded.test.ts for the live voice."""
import json
from pathlib import Path

import pytest

from app.services.grounding import Facts, numbers

CASES = json.loads((Path(__file__).parent / "grounding_cases.json").read_text(encoding="utf-8"))


def _facts(key: str, heard: str = "") -> Facts:
    f = Facts()
    if key:
        f.add(CASES["facts"][key])
    if heard:
        f.hear(heard)
    return f


@pytest.mark.parametrize("text,want", CASES["numbers"])
def test_numbers_are_read_with_their_unit(text, want):
    assert [[n.value, n.unit] for n in numbers(text)] == want


@pytest.mark.parametrize("key,heard,text,want", CASES["checks"])
def test_only_figures_of_the_result_pass(key, heard, text, want):
    assert _facts(key, heard).check(text) == want


@pytest.mark.parametrize("key,pieces,want", CASES["spoken"])
def test_it_is_checked_while_it_is_being_said(key, pieces, want):
    f, got, text = _facts(key), [], ""
    for p in pieces:
        text += p
        got.append(f.check(text, final=False))
    assert got == want


def test_a_person_of_the_shop_who_is_in_no_result_is_not_named():
    f = _facts("sugar")
    people = ["KALPAKA TRADERS", "NAGA MILLS"]
    assert f.check("KALPAKA TRADERS sells it.", people=people) == "ok"
    assert f.check("NAGA MILLS sells it.", people=people) == "bad"
    assert f.check("Did you mean NAGA MILLS?", people=people) == "ok"
    f.hear("what about naga mills")
    assert f.check("NAGA MILLS has no bill.", people=people) == "ok"
