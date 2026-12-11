"""Fuente de los anexos de cada cliente (FortiSIEM, Wazuh o Securonix)

Revisión: 0022
Anterior: 0021
"""
from alembic import op
import sqlalchemy as sa

revision = '0022'
down_revision = '0021'
branch_labels = None
depends_on = None

ANTES = "'eps', 'fuentes', 'fuentes_noc', 'paises_entrantes', 'paises_salientes', 'puertos', 'ips', 'vpn'"


def upgrade() -> None:
    op.add_column('clientes', sa.Column('fuente_siem', sa.String(length=20), server_default='FORTISIEM', nullable=False))
    op.create_check_constraint('ck_cliente_fuente_siem', 'clientes', "fuente_siem IN ('FORTISIEM', 'WAZUH', 'SECURONIX')")
    # Wazuh entrega los puertos entrantes y los salientes en dos archivos: se guarda el original de cada uno
    op.drop_constraint('ck_anexo_archivo_tipo', 'informe_anexos_archivo', type_='check')
    op.create_check_constraint('ck_anexo_archivo_tipo', 'informe_anexos_archivo',
                               f"tipo IN ({ANTES}, 'puertos_entrantes', 'puertos_salientes')")


def downgrade() -> None:
    op.execute("DELETE FROM informe_anexos_archivo WHERE tipo IN ('puertos_entrantes', 'puertos_salientes')")
    op.drop_constraint('ck_anexo_archivo_tipo', 'informe_anexos_archivo', type_='check')
    op.create_check_constraint('ck_anexo_archivo_tipo', 'informe_anexos_archivo', f"tipo IN ({ANTES})")
    op.drop_constraint('ck_cliente_fuente_siem', 'clientes', type_='check')
    op.drop_column('clientes', 'fuente_siem')
