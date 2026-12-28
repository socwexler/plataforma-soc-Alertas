"""Escalamientos de solicitudes que no vienen de una alerta reportada: tipo de solicitud

Revisión: 0030
Anterior: 0029
"""
from alembic import op
import sqlalchemy as sa

revision = '0030'
down_revision = '0029'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('escalamientos', sa.Column('tipo', sa.String(length=40), nullable=True))
    op.create_check_constraint('ck_escal_origen_unico', 'escalamientos', 'caso_id IS NULL OR tipo IS NULL')


def downgrade() -> None:
    # Quedan como los que no tienen alerta enlazada, con su tipo a la vista
    op.execute("UPDATE escalamientos SET sin_enlace = 'Es una solicitud sin alerta: ' || tipo WHERE tipo IS NOT NULL")
    op.drop_constraint('ck_escal_origen_unico', 'escalamientos', type_='check')
    op.drop_column('escalamientos', 'tipo')
