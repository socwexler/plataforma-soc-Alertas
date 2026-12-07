"""bitácora Excel de respaldo enviada a SharePoint (un archivo por mes)

Revisión: 0019
Anterior: 0018
"""
from alembic import op
import sqlalchemy as sa

revision = '0019'
down_revision = '0018'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'bitacora_respaldo',
        sa.Column('mes', sa.Date(), nullable=False),
        sa.Column('huella', sa.String(length=64), nullable=True),
        sa.Column('casos', sa.Integer(), nullable=False),
        sa.Column('enviado_en', sa.DateTime(timezone=True), nullable=True),
        sa.Column('intento_en', sa.DateTime(timezone=True), nullable=True),
        sa.Column('ruta', sa.String(length=600), nullable=True),
        sa.Column('error', sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint('mes'),
    )


def downgrade() -> None:
    op.drop_table('bitacora_respaldo')
