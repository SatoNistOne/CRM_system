import asyncio
from time import time
from uuid import UUID

import jwt
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.core.security import read_token
from app.models import Role
from app.repositories.crm import Repository
from app.services.crm import Change, Problem, notification_kind, session_user

router = APIRouter()


class Notifications:
    def __init__(self):
        self.subscribers: set[asyncio.Queue[Change | UUID | None]] = set()

    def publish(self, event: Change | UUID | None) -> None:
        if event is None:
            return
        for queue in self.subscribers:
            if queue.full():

                while not queue.empty():
                    queue.get_nowait()
                queue.put_nowait(None)
            else:
                queue.put_nowait(event)


def notification_for(session_factory, user_id: UUID, auth_version: int, event: Change | UUID) -> str | None:
    with session_factory() as session:
        repo = Repository(session)
        user = session_user(repo, user_id, auth_version)
        if isinstance(event, UUID):
            return "records.invalidated" if user.id == event or user.role == Role.ADMIN else None
        return notification_kind(repo, user, event)


@router.websocket("/ws/notifications")
async def subscribe(socket: WebSocket):
    settings = socket.app.state.settings
    origin = socket.headers.get("origin")
    if origin and origin not in settings.origins:
        await socket.close(code=1008)
        return
    await socket.accept()
    session_factory = socket.app.state.sessions
    try:
        message = await asyncio.wait_for(socket.receive_text(), timeout=5)
        if len(message) > 4096:
            raise ValueError("Invalid token")
        user_id, expires, auth_version = read_token(message, settings)

        def check_session() -> None:
            with session_factory() as session:
                session_user(Repository(session), user_id, auth_version)

        await run_in_threadpool(check_session)
    except WebSocketDisconnect:
        return
    except (jwt.InvalidTokenError, ValueError, TimeoutError, KeyError, TypeError, Problem):
        await socket.close(code=4401)
        return
    except SQLAlchemyError:
        await socket.close(code=1011)
        return

    queue: asyncio.Queue[Change | UUID | None] = asyncio.Queue(maxsize=64)
    subscribers = socket.app.state.notifications.subscribers
    subscribers.add(queue)
    incoming = asyncio.create_task(socket.receive())
    event = asyncio.create_task(queue.get())
    try:
        await socket.send_json({"type": "ready"})
        while True:
            done, _ = await asyncio.wait(
                (incoming, event), timeout=max(0, expires - time()), return_when=asyncio.FIRST_COMPLETED
            )
            if not done or time() >= expires:
                await socket.close(code=4401)
                break
            if incoming in done:
                if incoming.result()["type"] != "websocket.disconnect":
                    await socket.close(code=1008)
                break
            change = event.result()
            if change is None:
                await socket.close(code=1013)
                break
            try:
                kind = await run_in_threadpool(notification_for, session_factory, user_id, auth_version, change)
            except Problem:
                await socket.close(code=4401)
                break
            if kind and time() < expires:
                await socket.send_json({"type": kind})
            event = asyncio.create_task(queue.get())
    except (WebSocketDisconnect, RuntimeError):
        pass
    except SQLAlchemyError:
        await socket.close(code=1011)
    finally:
        subscribers.discard(queue)
        incoming.cancel()
        event.cancel()
        await asyncio.gather(incoming, event, return_exceptions=True)
