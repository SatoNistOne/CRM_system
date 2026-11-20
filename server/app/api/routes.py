from typing import Annotated
from uuid import UUID

import jwt
from fastapi import APIRouter, Depends, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.concurrency import run_in_threadpool

from app.api import schemas as dto
from app.core.security import issue_token, read_token
from app.models import Customer, Deal, DealStatus, Task, User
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
        user_id, _ = read_token(credentials.credentials, request.app.state.settings)
    except (jwt.InvalidTokenError, ValueError, TypeError, KeyError) as exc:
        raise crm.Problem(401, "Сессия истекла или токен недействителен") from exc
    return crm.session_user(repo, user_id)


Actor = Annotated[User, Depends(current_user)]


@router.get("/health")
def health(repo: Repo) -> dict[str, str]:
    crm.check_health(repo)
    return {"status": "ok"}


@router.post("/auth/login", response_model=dto.LoginOut)
def login(request: Request, repo: Repo, body: dto.Login) -> dto.LoginOut:
    user = crm.authenticate(repo, body.login, body.password)
    token, expires = issue_token(user.id, request.app.state.settings)
    return dto.LoginOut(access_token=token, expires_at=expires, user=dto.UserOut.model_validate(user))


@router.get("/auth/me", response_model=dto.UserOut)
def me(actor: Actor):
    return actor


@router.get("/users", response_model=list[dto.UserOut])
def users(repo: Repo, actor: Actor):
    return crm.list_users(repo, actor)


@router.post("/users", status_code=201, response_model=dto.UserOut)
def add_user(repo: Repo, actor: Actor, body: dto.UserCreate):
    crm.require_admin(actor)
    return crm.create_user(repo, body.password, body.role, body.email)


@router.patch("/users/{user_id}", response_model=dto.UserOut)
async def edit_user(request: Request, repo: Repo, actor: Actor, user_id: UUID, body: dto.UserPatch):
    user = await run_in_threadpool(crm.update_user, repo, actor, user_id, body.model_dump(exclude_unset=True))
    request.app.state.notifications.publish(user_id)
    return user


@router.get("/customers", response_model=list[dto.CustomerOut])
def customers(repo: Repo, actor: Actor, q: Annotated[str, Query(max_length=160)] = ""):
    return crm.list_records(repo, Customer, actor, search=q.strip())


@router.get("/customers/{record_id}", response_model=dto.CustomerOut)
def customer(repo: Repo, actor: Actor, record_id: UUID):
    return crm.read_record(repo, Customer, actor, record_id)


@router.post("/customers", status_code=201, response_model=dto.CustomerOut)
def add_customer(repo: Repo, actor: Actor, body: dto.CustomerCreate):
    return crm.apply_changes(repo, actor, Customer, body.model_dump())[0]


@router.patch("/customers/{record_id}", response_model=dto.CustomerOut)
async def edit_customer(request: Request, repo: Repo, actor: Actor, record_id: UUID, body: dto.CustomerPatch):
    return await update(request, repo, actor, Customer, body, record_id)


@router.get("/deals", response_model=list[dto.DealOut])
def deals(repo: Repo, actor: Actor, status: DealStatus | None = None):
    return crm.list_records(repo, Deal, actor, status=status)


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


@router.post("/deals", status_code=201, response_model=dto.DealOut)
async def add_deal(request: Request, repo: Repo, actor: Actor, body: dto.DealCreate):
    return await update(request, repo, actor, Deal, body)


@router.patch("/deals/{record_id}", response_model=dto.DealOut)
async def edit_deal(request: Request, repo: Repo, actor: Actor, record_id: UUID, body: dto.DealPatch):
    return await update(request, repo, actor, Deal, body, record_id)


@router.get("/tasks", response_model=list[dto.TaskOut])
def tasks(repo: Repo, actor: Actor):
    return crm.list_records(repo, Task, actor)


@router.get("/tasks/{record_id}", response_model=dto.TaskOut)
def task(repo: Repo, actor: Actor, record_id: UUID):
    return crm.read_record(repo, Task, actor, record_id)


@router.post("/tasks", status_code=201, response_model=dto.TaskOut)
async def add_task(request: Request, repo: Repo, actor: Actor, body: dto.TaskCreate):
    return await update(request, repo, actor, Task, body)


@router.patch("/tasks/{record_id}", response_model=dto.TaskOut)
async def edit_task(request: Request, repo: Repo, actor: Actor, record_id: UUID, body: dto.TaskPatch):
    return await update(request, repo, actor, Task, body, record_id)


@router.get("/stats/summary", response_model=dto.Summary)
def summary(repo: Repo, actor: Actor):
    return crm.get_summary(repo, actor)
