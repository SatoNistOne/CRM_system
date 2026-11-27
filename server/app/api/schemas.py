from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, ClassVar
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.models import DealStatus, Role, TaskStatus

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Phone = Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)]
Email = Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)]
ContactEmail = Annotated[str, StringConstraints(strip_whitespace=True, max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")]
Password = Annotated[str, StringConstraints(min_length=12, max_length=128)]
Amount = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2, allow_inf_nan=False)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Patch(Input):
    nullable: ClassVar[set[str]] = set()

    @model_validator(mode="after")
    def reject_null(self):
        for name in self.model_fields_set - self.nullable:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class Login(Input):
    login: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    password: Annotated[str, StringConstraints(min_length=1, max_length=128)]


class UserCreate(Input):
    password: Password
    email: Email | None = None
    role: Role = Role.MANAGER


class UserPatch(Patch):
    nullable = {"email"}
    email: Email | None = None
    role: Role | None = None


class PasswordReset(Input):
    password: Password


class RecordArchive(Input):
    archived: bool


class CustomerCreate(Input):
    name: Name
    phone: Phone | None = None
    email: ContactEmail | None = None
    owner_id: UUID | None = None


class CustomerPatch(Patch):
    nullable = {"phone", "email"}
    name: Name | None = None
    phone: Phone | None = None
    email: ContactEmail | None = None
    owner_id: UUID | None = None


class CustomerNoteCreate(Input):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class DealCreate(Input):
    customer_id: UUID
    assigned_to: UUID | None = None
    title: Name
    amount: Amount
    status: DealStatus = DealStatus.NEW


class DealPatch(Patch):
    customer_id: UUID | None = None
    assigned_to: UUID | None = None
    title: Name | None = None
    amount: Amount | None = None
    status: DealStatus | None = None


class TaskCreate(Input):
    assigned_to: UUID | None = None
    deal_id: UUID | None = None
    title: Name
    status: TaskStatus = TaskStatus.OPEN
    due_date: date | None = None


class TaskPatch(Patch):
    nullable = {"deal_id", "due_date"}
    assigned_to: UUID | None = None
    deal_id: UUID | None = None
    title: Name | None = None
    status: TaskStatus | None = None
    due_date: date | None = None


class RecordOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    created_at: datetime
    updated_at: datetime


class UserOut(RecordOut):
    login: str
    role: Role
    email: str | None
    archived_at: datetime | None


class LoginOut(BaseModel):
    access_token: str
    expires_at: datetime
    user: UserOut


class CustomerOut(RecordOut):
    name: str
    phone: str | None
    email: str | None
    owner_id: UUID
    archived_at: datetime | None


class CustomerNoteOut(BaseModel):
    id: UUID
    text: str
    author_login: str
    created_at: datetime


class DealOut(RecordOut):
    customer_id: UUID | None
    assigned_to: UUID
    title: str
    amount: Decimal
    status: DealStatus
    archived_at: datetime | None


class TaskOut(RecordOut):
    assigned_to: UUID
    deal_id: UUID | None
    deal_title: str | None = None
    title: str
    status: TaskStatus
    due_date: date | None


class Summary(BaseModel):
    deals: dict[DealStatus, int]
    open_tasks: int
