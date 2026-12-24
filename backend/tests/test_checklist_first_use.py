"""Two staff phones open the checklist for the first time together: the one that loses the race still gets its list."""
import asyncio
import uuid

from sqlalchemy import func, select

from app.database import async_session_factory
from app.models import StaffChecklistTemplate, User
from app.routers import operations as O
from tests.test_staff_financial_redaction import _owner_and_business


def test_losing_the_first_use_race_keeps_the_signed_in_user():
    _, bid = _owner_and_business()
    bid = uuid.UUID(bid)

    async def go():
        async with async_session_factory() as a:
            await O._ensure_default_templates(a, bid)
        async with async_session_factory() as b:
            user = (await b.execute(select(User).limit(1))).scalar_one()
            real = b.execute
            first = True

            async def late(q, *x, **k):  # this phone looked just before the other one saved
                nonlocal first
                if first:
                    first = False
                    return await real(select(func.count()).select_from(StaffChecklistTemplate).where(StaffChecklistTemplate.business_id == uuid.uuid4()))
                return await real(q, *x, **k)

            b.execute = late
            assert len(await O._templates_for_business(b, bid)) == 6
            assert user.id and user.email

    asyncio.run(go())
