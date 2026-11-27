import sqlalchemy as sa
from alembic import op

revision = "004"
down_revision = "003"
branch_labels = None
depends_on = None


def upgrade():
    for table in ("customers", "deals"):
        op.add_column(table, sa.Column("archived_at", sa.DateTime(timezone=True)))


def downgrade():
    for table in ("deals", "customers"):
        op.drop_column(table, "archived_at")
