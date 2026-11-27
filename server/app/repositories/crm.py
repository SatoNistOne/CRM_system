from typing import TypeVar
from uuid import UUID

from sqlalchemy import Select, func, or_, select, text, update
from sqlalchemy.orm import Session

from app.models import Customer, CustomerNote, Deal, DealStatus, Role, Task, TaskStatus, User, employee_number

Record = TypeVar("Record", Customer, Deal, Task)


class Repository:
    def __init__(self, session: Session):
        self.session = session

    def check_connection(self) -> None:
        self.session.execute(text("SELECT 1"))

    def user(self, user_id: UUID) -> User | None:
        return self.session.get(User, user_id)

    def user_by_login(self, login: str) -> User | None:
        return self.session.scalar(select(User).where(User.login == login))

    def users(self, archived: bool) -> list[User]:
        condition = User.archived_at.is_not(None) if archived else User.archived_at.is_(None)
        return list(self.session.scalars(select(User).where(condition).order_by(User.login)))

    def admin_count(self) -> int:
        return self.session.scalar(
            select(func.count()).select_from(User).where(User.role == Role.ADMIN, User.archived_at.is_(None))
        ) or 0

    def lock_admin_changes(self) -> None:
        self.session.execute(text("SELECT pg_advisory_xact_lock(701340529)"))

    def lock_record_changes(self) -> None:
        self.session.execute(text("SELECT pg_advisory_xact_lock_shared(701340529)"))

    def next_login(self) -> str:
        number = self.session.execute(select(employee_number.next_value())).scalar_one()
        return f"emp-{number:06d}"

    def visible(self, model: type[Record], actor: User) -> Select:
        statement = select(model)
        if actor.role == Role.ADMIN:
            return statement
        owner = Customer.owner_id if model is Customer else model.assigned_to
        return statement.where(owner == actor.id)

    def get(self, model: type[Record], record_id: UUID, actor: User, *, lock: bool = False) -> Record | None:
        statement = self.visible(model, actor).where(model.id == record_id)
        if lock:
            statement = statement.with_for_update()
        return self.session.scalar(statement)

    def list(
        self, model: type[Record], actor: User, *,
        search: str = "", status: DealStatus | TaskStatus | None = None, archived: bool = False
    ) -> list[Record]:
        statement = self.visible(model, actor)
        if model in (Customer, Deal):
            condition = model.archived_at.is_not(None) if archived else model.archived_at.is_(None)
            statement = statement.where(condition)
        if search and model is Customer:
            statement = statement.where(
                or_(
                    Customer.name.icontains(search, autoescape=True),
                    Customer.phone.icontains(search, autoescape=True),
                    Customer.email.icontains(search, autoescape=True),
                )
            )
        if status is not None and model in (Deal, Task):
            statement = statement.where(model.status == status)
        return list(self.session.scalars(statement.order_by(model.updated_at.desc(), model.id)))

    def customer_notes(self, customer_id: UUID):
        return self.session.execute(
            select(CustomerNote, User.login)
            .join(User, User.id == CustomerNote.author_id)
            .where(CustomerNote.customer_id == customer_id)
            .order_by(CustomerNote.created_at.desc(), CustomerNote.id)
        ).all()

    def transfer_work(self, user_id: UUID, recipient_id: UUID) -> None:
        self.session.execute(
            update(Customer).where(Customer.owner_id == user_id).values(owner_id=recipient_id)
        )
        self.session.execute(
            update(Deal).where(
                Deal.assigned_to == user_id, Deal.archived_at.is_(None),
                Deal.status.in_([DealStatus.NEW, DealStatus.IN_PROGRESS]),
            ).values(assigned_to=recipient_id)
        )
        self.session.execute(
            update(Task).where(Task.assigned_to == user_id, Task.status == TaskStatus.OPEN)
            .values(assigned_to=recipient_id)
        )

    def visible_ids(self, model: type[Record], actor: User, ids: set[UUID]) -> set[UUID]:
        if not ids:
            return set()
        statement = self.visible(model, actor).where(model.id.in_(ids)).with_only_columns(model.id)
        return set(self.session.scalars(statement))

    def deal_titles(self, ids: set[UUID]) -> dict[UUID, str]:
        if not ids:
            return {}
        rows = self.session.execute(select(Deal.id, Deal.title).where(Deal.id.in_(ids)))
        return {deal_id: title for deal_id, title in rows}

    def has_linked_task(self, user_id: UUID, deal_id: UUID) -> bool:
        linked = select(Task.id).where(Task.assigned_to == user_id, Task.deal_id == deal_id)
        return bool(self.session.scalar(select(linked.exists())))

    def summary(self, actor: User) -> tuple[dict[DealStatus, int], int]:
        deals = self.visible(Deal, actor).where(Deal.archived_at.is_(None))
        deals = deals.with_only_columns(Deal.status, func.count()).group_by(Deal.status)
        tasks = self.visible(Task, actor).with_only_columns(func.count(), maintain_column_froms=True)
        counts = {status: 0 for status in DealStatus}
        counts.update({status: count for status, count in self.session.execute(deals)})
        return counts, self.session.scalar(tasks.where(Task.status == TaskStatus.OPEN)) or 0

    def save(self, record: Record | User | CustomerNote) -> None:
        self.session.add(record)
        self.session.flush()
        self.session.refresh(record)
        self.session.commit()

    def delete(self, record: Task) -> None:
        self.session.delete(record)
        self.session.commit()
