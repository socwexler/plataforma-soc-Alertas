"""Portales de Zabbix elegidos por cliente

Revisión: 0021
Anterior: 0020
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = '0021'
down_revision = '0020'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # NULL = todos los portales del grupo; lista = solo esos, con el nombre que lleva el informe
    op.add_column('clientes', sa.Column('zabbix_portales', postgresql.JSONB(astext_type=sa.Text()), nullable=True))


def downgrade() -> None:
    op.drop_column('clientes', 'zabbix_portales')
