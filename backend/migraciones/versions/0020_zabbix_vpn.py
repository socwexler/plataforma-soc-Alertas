"""Zabbix por cliente, origen del archivo de cada anexo y anexo de VPN

Revisión: 0020
Anterior: 0019
"""
from alembic import op
import sqlalchemy as sa

revision = '0020'
down_revision = '0019'
branch_labels = None
depends_on = None

TIPOS = "'eps', 'fuentes', 'fuentes_noc', 'paises_entrantes', 'paises_salientes', 'puertos', 'ips'"


def upgrade() -> None:
    op.add_column('clientes', sa.Column('zabbix_grupo', sa.String(length=200), nullable=True))
    op.add_column('informe_anexos_archivo', sa.Column('origen', sa.String(length=12), server_default='manual', nullable=False))
    op.drop_constraint('ck_anexo_archivo_tipo', 'informe_anexos_archivo', type_='check')
    op.create_check_constraint('ck_anexo_archivo_tipo', 'informe_anexos_archivo', f"tipo IN ({TIPOS}, 'vpn')")


def downgrade() -> None:
    op.execute("DELETE FROM informe_anexos_archivo WHERE tipo = 'vpn' OR origen <> 'manual'")
    op.drop_constraint('ck_anexo_archivo_tipo', 'informe_anexos_archivo', type_='check')
    op.create_check_constraint('ck_anexo_archivo_tipo', 'informe_anexos_archivo', f"tipo IN ({TIPOS})")
    op.drop_column('informe_anexos_archivo', 'origen')
    op.drop_column('clientes', 'zabbix_grupo')
