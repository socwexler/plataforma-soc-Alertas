"""archivo original de cada anexo del informe, para enviarlo a SharePoint

Revisión: 0018
Anterior: 0017
"""
from alembic import op
import sqlalchemy as sa

revision = '0018'
down_revision = '0017'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'informe_anexos_archivo',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('informe_id', sa.Integer(), nullable=False),
        sa.Column('tipo', sa.String(length=20), nullable=False),
        sa.Column('nombre', sa.String(length=260), nullable=False),
        sa.Column('tamano', sa.Integer(), nullable=False),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('contenido', sa.LargeBinary(), nullable=False),
        sa.Column('subido_por', sa.String(length=120), nullable=False),
        sa.Column('creado_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('enviado_en', sa.DateTime(timezone=True), nullable=True),
        sa.Column('enviado_por', sa.String(length=120), nullable=True),
        sa.Column('ruta', sa.String(length=600), nullable=True),
        sa.Column('error', sa.Text(), nullable=True),
        sa.CheckConstraint("tipo IN ('eps', 'fuentes', 'fuentes_noc', 'paises_entrantes', 'paises_salientes', 'puertos', 'ips')",
                           name='ck_anexo_archivo_tipo'),
        sa.ForeignKeyConstraint(['informe_id'], ['informes.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('informe_id', 'tipo', name='uq_anexo_archivo_informe_tipo'),
    )


def downgrade() -> None:
    op.drop_table('informe_anexos_archivo')
