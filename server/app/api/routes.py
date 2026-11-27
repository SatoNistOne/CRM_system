from typing import Annotated
from uuid import UUID

import jwt
from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.concurrency import run_in_threadpool

from app.api import schemas as dto
from app.core.security import issue_token, read_token
from app.models import Customer, Deal, DealStatus, Task, TaskStatus, User
from app.repositories.crm import Repository
from app.services import crm

router = APIRouter()
bearer = HTTPBearer(auto_error=False)


def repository(request: Request):
    with request.app.state.sessions() as session:
        yield Repository(session)


Repo = Annotated[Repository, Depends(repository)]


def current_user(
    request: Request, repo: Repo, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
) -> User:
    if credentials is None:
        raise crm.Problem(401, "Войдите в систему")
    try:
        user_id, _, auth_version = read_token(credentials.credentials, request.app.state.settings)
    except (jwt.InvalidTokenError, ValueError, TypeError, KeyError) as exc:
        raise crm.Problem(401, "Сессия истекла или токен недействителен") from exc
    return crm.session_user(repo, user_id, auth_version)


Actor = Annotated[User, Depends(current_user)]


@router.get("/health")
def health(repo: Repo) -> dict[str, str]:
    crm.check_health(repo)
    return {"status": "ok"}


@router.post("/auth/login", response_model=dto.LoginOut)
def login(request: Request, repo: Repo, body: dto.Login) -> dto.LoginOut:
    user = crm.authenticate(repo, body.login, body.password)
    token, expires = issue_token(user.id, user.auth_version, request.app.state.settings)
    return dto.LoginOut(access_token=token, expires_at=expires, user=dto.UserOut.model_validate(user))


@router.get("/auth/me", response_model=dto.UserOut)
def me(actor: Actor):
    return actor


@router.get("/users", response_model=list[dto.UserOut])
def users(repo: Repo, actor: Actor, archived: bool = False):
    return crm.list_users(repo, actor, archived)


@router.post("/users", status_code=201, response_model=dto.UserOut)
async def add_user(request: Request, repo: Repo, actor: Actor, body: dto.UserCreate):
    def create() -> User:
        crm.lock_actor(repo, actor, admin=True)
        return crm.create_user(repo, body.password, body.role, body.email)

    user = await run_in_threadpool(create)
    request.app.state.notifications.publish(user.id)
    return user


@router.patch("/users/{user_id}", response_model=dto.UserOut)
async def edit_user(request: Request, repo: Repo, actor: Actor, user_id: UUID, body: dto.UserPatch):
    user = await run_in_threadpool(crm.update_user, repo, actor, user_id, body.model_dump(exclude_unset=True))
    request.app.state.notifications.publish(user_id)
    return user


@router.patch("/users/{user_id}/password", status_code=204)
async def reset_password(request: Request, repo: Repo, actor: Actor, user_id: UUID, body: dto.PasswordReset):
    await run_in_threadpool(crm.reset_password, repo, actor, user_id, body.password)
    request.app.state.notifications.publish(user_id)
    return Response(status_code=204)


@router.delete("/users/{user_id}", status_code=204)
async def archive_user(request: Request, repo: Repo, actor: Actor, user_id: UUID, transfer_to: UUID | None = None):
    await run_in_threadpool(crm.archive_user, repo, actor, user_id, transfer_to)
    request.app.state.notifications.publish(user_id)
    request.app.state.notifications.publish(transfer_to)
    return Response(status_code=204)


@router.patch("/users/{user_id}/restore", status_code=204)
async def restore_user(request: Request, repo: Repo, actor: Actor, user_id: UUID, body: dto.PasswordReset):
    await run_in_threadpool(crm.restore_user, repo, actor, user_id, body.password)
    request.app.state.notifications.publish(user_id)
    return Response(status_code=204)


@router.get("/customers", response_model=list[dto.CustomerOut])
def customers(repo: Repo, actor: Actor, q: Annotated[str, Query(max_length=160)] = "", archived: bool = False):
    return crm.list_records(repo, Customer, actor, search=q.strip(), archived=archived)


@router.get("/customers/{record_id}", response_model=dto.CustomerOut)
def customer(repo: Repo, actor: Actor, record_id: UUID):
    return crm.read_record(repo, Customer, actor, record_id)


@router.post("/customers", status_code=201, response_model=dto.CustomerOut)
def add_customer(repo: Repo, actor: Actor, body: dto.CustomerCreate):
    return crm.apply_changes(repo, actor, Customer, body.model_dump())[0]


@router.patch("/customers/{record_id}", response_model=dto.CustomerOut)
async def edit_customer(request: Request, repo: Repo, actor: Actor, record_id: UUID, body: dto.CustomerPatch):
    return await update(request, repo, actor, Customer, body, record_id)


@router.patch("/customers/{record_id}/archive", status_code=204)
async def archive_customer(request: Request, repo: Repo, actor: Actor, record_id: UUID, body: dto.RecordArchive):
    return await archive_record(request, repo, actor, Customer, record_id, body.archived)


@router.get("/customers/{record_id}/notes", response_model=list[dto.CustomerNoteOut])
def customer_notes(repo: Repo, actor: Actor, record_id: UUID):
    return crm.list_customer_notes(repo, actor, record_id)


@router.post("/customers/{record_id}/notes", status_code=201, response_model=dto.CustomerNoteOut)
def add_customer_note(repo: Repo, actor: Actor, record_id: UUID, body: dto.CustomerNoteCreate):
    return crm.add_customer_note(repo, actor, record_id, body.text)


@router.get("/deals", response_model=list[dto.DealOut])
def deals(repo: Repo, actor: Actor, status: DealStatus | None = None, archived: bool = False):
    return crm.list_records(repo, Deal, actor, status=status, archived=archived)


@router.get("/deals/{record_id}", response_model=dto.DealOut)
def deal(repo: Repo, actor: Actor, record_id: UUID):
    return crm.read_record(repo, Deal, actor, record_id)


def change_record(repo, actor, model, body, record_id):
    data = body.model_dump(exclude_unset=record_id is not None)
    record, event = crm.apply_changes(repo, actor, model, data, record_id)
    return crm.present(repo, model, actor, [record])[0], event


async def update(request, repo, actor, model, body, record_id=None):
    response, event = await run_in_threadpool(change_record, repo, actor, model, body, record_id)
    request.app.state.notifications.publish(event)
    return response


async def archive_record(request, repo, actor, model, record_id, archived):
    event = await run_in_threadpool(crm.set_record_archive, repo, actor, model, record_id, archived)
    request.app.state.notifications.publish(event)
    return Response(status_code=204)


@router.post("/deals", status_code=201, response_model=dto.DealOut)
async def add_deal(request: Request, repo: Repo, actor: Actor, body: dto.DealCreate):
    return await update(request, repo, actor, Deal, body)


@router.patch("/deals/{record_id}", response_model=dto.DealOut)
async def edit_deal(request: Request, repo: Repo, actor: Actor, record_id: UUID, body: dto.DealPatch):
    return await update(request, repo, actor, Deal, body, record_id)


@router.patch("/deals/{record_id}/archive", status_code=204)
async def archive_deal(request: Request, repo: Repo, actor: Actor, record_id: UUID, body: dto.RecordArchive):
    return await archive_record(request, repo, actor, Deal, record_id, body.archived)


@router.get("/tasks", response_model=list[dto.TaskOut])
def tasks(repo: Repo, actor: Actor, archived: bool = False):
    return crm.list_records(repo, Task, actor, status=TaskStatus.DONE if archived else TaskStatus.OPEN)


@router.get("/tasks/{record_id}", response_model=dto.TaskOut)
def task(repo: Repo, actor: Actor, record_id: UUID):
    return crm.read_record(repo, Task, actor, record_id)


@router.post("/tasks", status_code=201, response_model=dto.TaskOut)
async def add_task(request: Request, repo: Repo, actor: Actor, body: dto.TaskCreate):
    return await update(request, repo, actor, Task, body)


@router.patch("/tasks/{record_id}", response_model=dto.TaskOut)
async def edit_task(request: Request, repo: Repo, actor: Actor, record_id: UUID, body: dto.TaskPatch):
    return await update(request, repo, actor, Task, body, record_id)


@router.delete("/tasks/{record_id}", status_code=204)
async def delete_task(request: Request, repo: Repo, actor: Actor, record_id: UUID):
    event = await run_in_threadpool(crm.delete_task, repo, actor, record_id)
    request.app.state.notifications.publish(event)
    return Response(status_code=204)


@router.get("/stats/summary", response_model=dto.Summary)
def summary(repo: Repo, actor: Actor):
    return crm.get_summary(repo, actor)
