"""evidencias: descripción de cada archivo y documento que le corresponde en GLPI

Revisión: 0017
Anterior: 0016
"""
from alembic import op
import sqlalchemy as sa

revision = '0017'
down_revision = '0016'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('adjuntos', sa.Column('descripcion', sa.String(length=300), nullable=True))
    op.add_column('adjuntos', sa.Column('glpi_documento_id', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('adjuntos', 'glpi_documento_id')
    op.drop_column('adjuntos', 'descripcion')
