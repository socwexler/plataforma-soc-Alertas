"""Escalamientos: archivos y capturas, reapertura y respuesta al cliente

Revisión: 0027
Anterior: 0026
"""
from alembic import op
import sqlalchemy as sa

revision = '0027'
down_revision = '0026'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'escalamiento_adjuntos',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('escalamiento_id', sa.Integer(), nullable=False),
        sa.Column('nombre', sa.String(length=160), nullable=False),
        sa.Column('tipo', sa.String(length=10), nullable=False),
        sa.Column('mime', sa.String(length=100), nullable=False),
        sa.Column('tamano', sa.Integer(), nullable=False),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('ancho', sa.Integer(), nullable=True),
        sa.Column('incluir', sa.Boolean(), nullable=False),
        sa.Column('descripcion', sa.String(length=300), nullable=True),
        sa.Column('glpi_documento_id', sa.Integer(), nullable=True),
        sa.Column('contenido', sa.LargeBinary(), nullable=False),
        sa.Column('subido_por_id', sa.Integer(), nullable=True),
        sa.Column('subido_por', sa.String(length=120), nullable=False),
        sa.Column('creado_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("tipo IN ('EVIDENCIA', 'ADJUNTO', 'GESTION')", name='ck_escal_adjunto_tipo'),
        sa.CheckConstraint("tipo <> 'GESTION' OR NOT incluir", name='ck_escal_adjunto_gestion'),
        sa.ForeignKeyConstraint(['escalamiento_id'], ['escalamientos.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['subido_por_id'], ['usuarios.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_escalamiento_adjuntos_escalamiento_id', 'escalamiento_adjuntos', ['escalamiento_id'])
    op.add_column('escalamientos', sa.Column('solicitud', sa.Text(), nullable=True))
    op.add_column('escalamientos', sa.Column('respuesta', sa.Text(), nullable=True))
    op.add_column('escalamientos', sa.Column('respuesta_por', sa.String(length=120), nullable=True))
    op.add_column('escalamientos', sa.Column('reabierto_en', sa.DateTime(timezone=True), nullable=True))
    op.add_column('escalamientos', sa.Column('reaperturas', sa.Integer(), server_default='0', nullable=False))


def downgrade() -> None:
    for c in ('reaperturas', 'reabierto_en', 'respuesta_por', 'respuesta', 'solicitud'):
        op.drop_column('escalamientos', c)
    op.drop_table('escalamiento_adjuntos')
