from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError

from app.api.schemas import CustomerNoteOut, CustomerOut, DealOut, Summary, TaskOut
from app.core.security import hasher, verify_password
from app.models import Customer, CustomerNote, Deal, Role, Task, User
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


def session_user(repo: Repository, user_id: UUID, auth_version: int) -> User:
    user = repo.user(user_id)
    if user is None or user.archived_at is not None or user.auth_version != auth_version:
        raise Problem(401, "Сессия недействительна")
    return user


def lock_actor(repo: Repository, actor: User, *, admin: bool = False) -> None:
    if admin:
        repo.lock_admin_changes()
    else:
        repo.lock_record_changes()
    auth_version = actor.auth_version
    repo.session.refresh(actor)
    session_user(repo, actor.id, auth_version)
    if admin:
        require_admin(actor)


def list_users(repo: Repository, actor: User, archived: bool) -> list[User]:
    require_admin(actor)
    return repo.users(archived)


def check_health(repo: Repository) -> None:
    try:
        repo.check_connection()
    except SQLAlchemyError as exc:
        raise Problem(503, "База данных недоступна") from exc


def notification_kind(repo: Repository, user: User, event: Change) -> str | None:
    if repo.get(event.model, event.id, user) is not None:
        if event.model is Customer:
            return "records.invalidated"
        return "deal.updated" if event.model is Deal else "task.updated"
    if event.previous_owner == user.id or user.role == Role.ADMIN:
        return "records.invalidated"
    if event.model is Deal and repo.has_linked_task(user.id, event.id):
        return "records.invalidated"
    return None


def get_summary(repo: Repository, actor: User) -> Summary:
    deals, tasks = repo.summary(actor)
    return Summary(deals=deals, open_tasks=tasks)


def authenticate(repo: Repository, login: str, password: str) -> User:
    user = repo.user_by_login(login)
    password_hash = user.password_hash if user and user.archived_at is None else None
    if not verify_password(password_hash, password) or user is None:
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


def active_employee(repo: Repository, user_id: UUID) -> User:
    user = repo.user(user_id)
    if user is None or user.archived_at is not None:
        raise Problem(404, "Активный сотрудник не найден")
    return user


def update_user(repo: Repository, actor: User, user_id: UUID, changes: dict) -> User:
    lock_actor(repo, actor, admin=True)
    user = active_employee(repo, user_id)
    if user.role == Role.ADMIN and changes.get("role") == Role.MANAGER and repo.admin_count() == 1:
        raise Problem(409, "В организации должен остаться хотя бы один администратор")
    for field, value in changes.items():
        setattr(user, field, value or None)
    repo.save(user)
    return user


def archive_user(repo: Repository, actor: User, user_id: UUID, transfer_to: UUID | None) -> None:
    lock_actor(repo, actor, admin=True)
    user = active_employee(repo, user_id)
    if user.role == Role.ADMIN and repo.admin_count() == 1:
        raise Problem(409, "В организации должен остаться хотя бы один администратор")
    if transfer_to == user.id:
        raise Problem(422, "Выбери другого сотрудника для передачи дел")
    if transfer_to is not None:
        recipient = active_employee(repo, transfer_to)
        repo.transfer_work(user.id, recipient.id)
    user.archived_at = datetime.now(timezone.utc)
    user.auth_version += 1
    repo.save(user)


def replace_password(user: User, password: str) -> None:
    user.password_hash = hasher.hash(password)
    user.auth_version += 1


def reset_password(repo: Repository, actor: User, user_id: UUID, password: str) -> None:
    lock_actor(repo, actor, admin=True)
    user = active_employee(repo, user_id)
    replace_password(user, password)
    repo.save(user)


def restore_user(repo: Repository, actor: User, user_id: UUID, password: str) -> None:
    lock_actor(repo, actor, admin=True)
    user = repo.user(user_id)
    if user is None:
        raise Problem(404, "Сотрудник не найден")
    if user.archived_at is None:
        raise Problem(409, "Сотрудник уже активен")
    replace_password(user, password)
    user.archived_at = None
    repo.save(user)


def get_record(repo: Repository, model, actor: User, record_id: UUID, *, lock: bool = False):
    record = repo.get(model, record_id, actor, lock=lock)
    if record is None:
        raise Problem(404, "Запись не найдена")
    return record


def require_live_record(record: Customer | Deal) -> None:
    if record.archived_at is not None:
        raise Problem(409, "Сначала восстанови запись из архива")


def set_record_archive(repo: Repository, actor: User, model: type[Customer] | type[Deal], record_id: UUID,
                       archived: bool) -> Change | None:
    lock_actor(repo, actor)
    record = get_record(repo, model, actor, record_id, lock=True)
    if (record.archived_at is not None) == archived:
        return None
    record.archived_at = datetime.now(timezone.utc) if archived else None
    repo.save(record)
    return Change(model, record.id, None)


def apply_changes(repo: Repository, actor: User, model, changes: dict, record_id: UUID | None = None):
    lock_actor(repo, actor)
    creating = record_id is None
    record = model() if creating else get_record(repo, model, actor, record_id, lock=True)
    if not creating and model in (Customer, Deal):
        require_live_record(record)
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
            employee = repo.user(requested)
            if employee is None or employee.archived_at is not None:
                raise Problem(422, "Активный сотрудник не найден")
        changes[field] = requested

    if model is Deal and "customer_id" in changes and changes["customer_id"] != record.customer_id:
        require_live_record(get_record(repo, Customer, actor, changes["customer_id"], lock=True))
    if model is Task and changes.get("deal_id") and changes["deal_id"] != record.deal_id:
        require_live_record(get_record(repo, Deal, actor, changes["deal_id"], lock=True))

    for key, value in changes.items():
        setattr(record, key, value)
    repo.save(record)
    if model is Customer and (creating or record.owner_id == old_owner):
        return record, None
    event = Change(model, record.id, old_owner)
    return record, event


def delete_task(repo: Repository, actor: User, record_id: UUID) -> Change:
    lock_actor(repo, actor)
    task = get_record(repo, Task, actor, record_id, lock=True)
    event = Change(Task, task.id, task.assigned_to)
    repo.delete(task)
    return event


def note_out(note: CustomerNote, author_login: str) -> CustomerNoteOut:
    return CustomerNoteOut(id=note.id, text=note.text, author_login=author_login, created_at=note.created_at)


def list_customer_notes(repo: Repository, actor: User, record_id: UUID) -> list[CustomerNoteOut]:
    get_record(repo, Customer, actor, record_id)
    return [note_out(note, author) for note, author in repo.customer_notes(record_id)]


def add_customer_note(repo: Repository, actor: User, record_id: UUID, text: str) -> CustomerNoteOut:
    lock_actor(repo, actor)
    require_live_record(get_record(repo, Customer, actor, record_id, lock=True))
    note = CustomerNote(customer_id=record_id, author_id=actor.id, text=text)
    repo.save(note)
    return note_out(note, actor.login)


def present(repo: Repository, model, actor: User, records: list) -> list:
    if model is Customer:
        return [CustomerOut.model_validate(record) for record in records]
    schema, related, field = (
        (DealOut, Customer, "customer_id") if model is Deal else (TaskOut, Deal, "deal_id")
    )
    ids = {value for record in records if (value := getattr(record, field)) is not None}
    visible_ids = repo.visible_ids(related, actor, ids)
    titles = repo.deal_titles(ids) if model is Task else {}
    result = []
    for record in records:
        related_id = getattr(record, field)
        updates = {field: None} if related_id not in visible_ids else {}
        if model is Task:
            updates["deal_title"] = titles.get(related_id)
        result.append(schema.model_validate(record).model_copy(update=updates))
    return result


def list_records(repo: Repository, model, actor: User, **filters) -> list:
    return present(repo, model, actor, repo.list(model, actor, **filters))


def read_record(repo: Repository, model, actor: User, record_id: UUID):
    return present(repo, model, actor, [get_record(repo, model, actor, record_id)])[0]
