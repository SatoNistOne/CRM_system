import sqlalchemy as sa
from alembic import op

revision = "001"
down_revision = None
branch_labels = None
depends_on = None


def record_columns():
    return (
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def upgrade():
    op.execute("CREATE SEQUENCE employee_number AS bigint")
    op.create_table(
        "users",
        *record_columns(),
        sa.Column("login", sa.Text(), nullable=False, unique=True),
        sa.Column("email", sa.Text(), nullable=True),
        sa.Column("password_hash", sa.Text(), nullable=False),
        sa.Column("role", sa.Enum("admin", "manager", name="user_role"), nullable=False),
    )
    op.create_table(
        "customers",
        *record_columns(),
        sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("phone", sa.Text(), nullable=True),
    )
    op.create_table(
        "deals",
        *record_columns(),
        sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("assigned_to", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
        sa.Column("status", sa.Enum("new", "in_progress", "won", "lost", name="deal_status"), nullable=False),
        sa.CheckConstraint("amount >= 0", name="deal_amount_nonnegative"),
    )
    op.create_table(
        "tasks",
        *record_columns(),
        sa.Column("assigned_to", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("deal_id", sa.Uuid(), sa.ForeignKey("deals.id"), nullable=True),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("status", sa.Enum("open", "done", name="task_status"), nullable=False),
    )
    for table, column in (
        ("customers", "owner_id"), ("deals", "customer_id"), ("deals", "assigned_to"),
        ("tasks", "assigned_to"), ("tasks", "deal_id"),
    ):
        op.create_index(f"ix_{table}_{column}", table, [column])


def downgrade():
    for table in ("tasks", "deals", "customers", "users"):
        op.drop_table(table)
    for enum in ("task_status", "deal_status", "user_role"):
        op.execute(f"DROP TYPE {enum}")
    op.execute("DROP SEQUENCE employee_number")
