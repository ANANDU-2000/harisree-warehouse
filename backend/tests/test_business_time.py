"""TZ: day/period filters use the business timezone (IST by default), not UTC midnights."""
from datetime import date, datetime, timezone

from app.services.business_time import business_today, day_end_utc, day_start_utc


def test_ist_day_bounds_in_utc():
    d = date(2026, 11, 16)
    assert day_start_utc(d) == datetime(2026, 11, 15, 18, 30, tzinfo=timezone.utc)
    assert day_end_utc(d).replace(microsecond=0) == datetime(2026, 11, 16, 18, 29, 59, tzinfo=timezone.utc)
    assert day_end_utc(d) < day_start_utc(date(2026, 11, 17))


def test_an_entry_at_0100_ist_belongs_to_that_ist_day_not_the_previous_one():
    stamp = datetime(2026, 11, 15, 19, 30, tzinfo=timezone.utc)  # 01:00 IST on the 16th
    assert day_start_utc(date(2026, 11, 16)) <= stamp <= day_end_utc(date(2026, 11, 16))
    assert not (day_start_utc(date(2026, 11, 15)) <= stamp <= day_end_utc(date(2026, 11, 15)))


def test_business_today_is_a_date_and_follows_the_setting(monkeypatch):
    from app.config import get_settings

    assert isinstance(business_today(), date)
    st = get_settings()
    monkeypatch.setattr(st, "business_timezone", "Pacific/Kiritimati")  # UTC+14
    ahead = business_today()
    monkeypatch.setattr(st, "business_timezone", "Pacific/Pago_Pago")  # UTC-11
    behind = business_today()
    assert (ahead - behind).days in (1, 2)
    monkeypatch.setattr(st, "business_timezone", "Not/AZone")  # bad value must not break lists
    assert isinstance(business_today(), date)
