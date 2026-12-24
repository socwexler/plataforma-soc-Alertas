"""Escalamientos: lo que hizo el N2 y quien lo escaló no ha leído

Revisión: 0028
Anterior: 0027
"""
from alembic import op
import sqlalchemy as sa

revision = '0028'
down_revision = '0027'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Los que ya existen quedan sin novedad: nadie recibe avisos de lo anterior
    op.add_column('escalamientos', sa.Column('novedad', sa.String(length=12), nullable=True))
    op.add_column('escalamientos', sa.Column('novedad_en', sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint('ck_escal_novedad', 'escalamientos', "novedad IN ('resuelto', 'devuelto', 'comentario')")


def downgrade() -> None:
    op.drop_constraint('ck_escal_novedad', 'escalamientos', type_='check')
    op.drop_column('escalamientos', 'novedad_en')
    op.drop_column('escalamientos', 'novedad')
