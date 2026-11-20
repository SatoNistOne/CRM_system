from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError

from app.api.schemas import CustomerOut, DealOut, Summary, TaskOut
from app.core.security import hasher, verify_password
from app.models import Customer, Deal, Role, Task, User
from app.repositories.crm import Repository


class Problem(Exception):
    def __init__(self, status: int, detail: str):
        self.status = status
        self.detail = detail


@dataclass(frozen=True)
class Change:
    model: type[Customer] | type[Deal] | type[Task]
    id: UUID
    previous_owner: UUID | None


def require_admin(actor: User) -> None:
    if actor.role != Role.ADMIN:
        raise Problem(403, "Требуются права администратора")


def session_user(repo: Repository, user_id: UUID) -> User:
    user = repo.user(user_id)
    if user is None:
        raise Problem(401, "Сессия недействительна")
    return user


def list_users(repo: Repository, actor: User) -> list[User]:
    require_admin(actor)
    return repo.users()


def check_health(repo: Repository) -> None:
    try:
        repo.check_connection()
    except SQLAlchemyError as exc:
        raise Problem(503, "База данных недоступна") from exc


def notification_kind(repo: Repository, user_id: UUID, event: Change) -> str | None:
    user = repo.user(user_id)
    if user is None:
        return None
    if repo.get(event.model, event.id, user) is not None:
        if event.model is Customer:
            return "records.invalidated"
        return "deal.updated" if event.model is Deal else "task.updated"
    if event.previous_owner == user_id:
        return "records.invalidated"
    return None


def get_summary(repo: Repository, actor: User) -> Summary:
    deals, tasks = repo.summary(actor)
    return Summary(deals=deals, open_tasks=tasks)


def authenticate(repo: Repository, login: str, password: str) -> User:
    user = repo.user_by_login(login)
    if not verify_password(user.password_hash if user else None, password) or user is None:
        raise Problem(401, "Неверный логин или пароль")
    return user


def create_user(repo: Repository, password: str, role: Role, email: str | None = None) -> User:
    user = User(login=repo.next_login(), password_hash=hasher.hash(password), email=email or None, role=role)
    repo.save(user)
    return user


def bootstrap(repo: Repository, password: str) -> User | None:
    repo.lock_admin_changes()
    if repo.admin_count():
        return None
    return create_user(repo, password, Role.ADMIN)


def update_user(repo: Repository, actor: User, user_id: UUID, changes: dict) -> User:
    repo.lock_admin_changes()
    repo.session.refresh(actor)
    require_admin(actor)
    user = repo.user(user_id)
    if user is None:
        raise Problem(404, "Сотрудник не найден")
    if user.role == Role.ADMIN and changes.get("role") == Role.MANAGER and repo.admin_count() == 1:
        raise Problem(409, "В организации должен остаться хотя бы один администратор")
    for field, value in changes.items():
        setattr(user, field, value or None)
    repo.save(user)
    return user


def get_record(repo: Repository, model, actor: User, record_id: UUID, *, lock: bool = False):
    record = repo.get(model, record_id, actor, lock=lock)
    if record is None:
        raise Problem(404, "Запись не найдена")
    return record


def apply_changes(repo: Repository, actor: User, model, changes: dict, record_id: UUID | None = None):
    creating = record_id is None
    record = model() if creating else get_record(repo, model, actor, record_id, lock=True)
    field = "owner_id" if model is Customer else "assigned_to"
    old_owner = None if creating else getattr(record, field)
    if creating or field in changes:
        requested = changes.get(field)
        if actor.role == Role.MANAGER:
            if not creating and requested != actor.id:
                raise Problem(403, "Менять ответственного может только администратор")
            requested = actor.id
        else:
            requested = requested or actor.id
            if repo.user(requested) is None:
                raise Problem(422, "Сотрудник не найден")
        changes[field] = requested

    if model is Deal and "customer_id" in changes and changes["customer_id"] != record.customer_id:
        get_record(repo, Customer, actor, changes["customer_id"], lock=True)
    if model is Task and changes.get("deal_id") and changes["deal_id"] != record.deal_id:
        get_record(repo, Deal, actor, changes["deal_id"], lock=True)

    for key, value in changes.items():
        setattr(record, key, value)
    repo.save(record)
    if model is Customer and (creating or record.owner_id == old_owner):
        return record, None
    event = Change(model, record.id, old_owner)
    return record, event


def present(repo: Repository, model, actor: User, records: list) -> list:
    if model is Customer:
        return [CustomerOut.model_validate(record) for record in records]
    schema, related, field = (
        (DealOut, Customer, "customer_id") if model is Deal else (TaskOut, Deal, "deal_id")
    )
    ids = {value for record in records if (value := getattr(record, field)) is not None}
    visible_ids = repo.visible_ids(related, actor, ids)
    return [
        schema.model_validate(record).model_copy(
            update={field: None} if getattr(record, field) not in visible_ids else {}
        )
        for record in records
    ]


def list_records(repo: Repository, model, actor: User, **filters) -> list:
    return present(repo, model, actor, repo.list(model, actor, **filters))


def read_record(repo: Repository, model, actor: User, record_id: UUID):
    return present(repo, model, actor, [get_record(repo, model, actor, record_id)])[0]
