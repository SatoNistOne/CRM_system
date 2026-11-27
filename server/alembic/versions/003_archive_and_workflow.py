import sqlalchemy as sa
from alembic import op

revision = "003"
down_revision = "002"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("archived_at", sa.DateTime(timezone=True)))
    op.add_column("users", sa.Column("auth_version", sa.Integer(), server_default="0", nullable=False))
    op.add_column("customers", sa.Column("email", sa.Text()))
    op.add_column("tasks", sa.Column("due_date", sa.Date()))
    op.create_table(
        "customer_notes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_customer_notes_customer_id", "customer_notes", ["customer_id"])


def downgrade():
    op.drop_table("customer_notes")
    op.drop_column("tasks", "due_date")
    op.drop_column("customers", "email")
    op.drop_column("users", "auth_version")
    op.drop_column("users", "archived_at")
