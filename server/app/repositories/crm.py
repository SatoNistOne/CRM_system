from typing import TypeVar
from uuid import UUID

from sqlalchemy import Select, func, or_, select, text
from sqlalchemy.orm import Session

from app.models import Customer, Deal, DealStatus, Role, Task, TaskStatus, User, employee_number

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

    def users(self) -> list[User]:
        return list(self.session.scalars(select(User).order_by(User.login)))

    def admin_count(self) -> int:
        return self.session.scalar(select(func.count()).select_from(User).where(User.role == Role.ADMIN)) or 0

    def lock_admin_changes(self) -> None:
        self.session.execute(text("SELECT pg_advisory_xact_lock(701340529)"))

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
        self, model: type[Record], actor: User, *, search: str = "", status: DealStatus | None = None
    ) -> list[Record]:
        statement = self.visible(model, actor)
        if search and model is Customer:
            statement = statement.where(
                or_(Customer.name.icontains(search, autoescape=True), Customer.phone.icontains(search, autoescape=True))
            )
        if status and model is Deal:
            statement = statement.where(Deal.status == status)
        return list(self.session.scalars(statement.order_by(model.updated_at.desc(), model.id)))

    def visible_ids(self, model: type[Record], actor: User, ids: set[UUID]) -> set[UUID]:
        if not ids:
            return set()
        statement = self.visible(model, actor).where(model.id.in_(ids)).with_only_columns(model.id)
        return set(self.session.scalars(statement))

    def summary(self, actor: User) -> tuple[dict[DealStatus, int], int]:
        deals = self.visible(Deal, actor).with_only_columns(Deal.status, func.count()).group_by(Deal.status)
        tasks = self.visible(Task, actor).with_only_columns(func.count(), maintain_column_froms=True)
        counts = {status: 0 for status in DealStatus}
        counts.update({status: count for status, count in self.session.execute(deals)})
        return counts, self.session.scalar(tasks.where(Task.status == TaskStatus.OPEN)) or 0

    def save(self, record: Record | User) -> None:
        self.session.add(record)
        self.session.flush()
        self.session.refresh(record)
        self.session.commit()
