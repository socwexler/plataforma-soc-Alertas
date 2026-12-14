"""Asistente de IA (Gemini): clientes habilitados y registro de cada consulta

Revisión: 0023
Anterior: 0022
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = '0023'
down_revision = '0022'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Ningún cliente queda habilitado: hay que decidir uno por uno si sus datos pueden ir al servicio de IA
    op.add_column('clientes', sa.Column('ia_activa', sa.Boolean(), server_default=sa.false(), nullable=False))
    op.create_table(
        'ia_usos',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('creado_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('usuario_id', sa.Integer(), nullable=True),
        sa.Column('usuario', sa.String(length=120), nullable=False),
        sa.Column('tipo', sa.String(length=10), nullable=False),
        sa.Column('cliente_id', sa.Integer(), nullable=False),
        sa.Column('informe_id', sa.Integer(), nullable=True),
        sa.Column('caso_id', sa.Integer(), nullable=True),
        sa.Column('modelo', sa.String(length=80), nullable=False),
        sa.Column('ok', sa.Boolean(), nullable=False),
        sa.Column('error', sa.Text(), nullable=True),
        sa.Column('ms', sa.Integer(), nullable=False),
        sa.Column('tokens_entrada', sa.Integer(), nullable=True),
        sa.Column('tokens_salida', sa.Integer(), nullable=True),
        sa.Column('ocultos', postgresql.JSONB(astext_type=sa.Text()), server_default='{}', nullable=False),
        sa.Column('sugerencia', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('usado', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('usado_en', sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("tipo IN ('INFORME', 'CASO')", name='ck_ia_uso_tipo'),
        sa.ForeignKeyConstraint(['usuario_id'], ['usuarios.id']),
        sa.ForeignKeyConstraint(['cliente_id'], ['clientes.id']),
        sa.ForeignKeyConstraint(['informe_id'], ['informes.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['caso_id'], ['casos.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_ia_usos_creado_en', 'ia_usos', ['creado_en'])


def downgrade() -> None:
    op.drop_index('ix_ia_usos_creado_en', table_name='ia_usos')
    op.drop_table('ia_usos')
    op.drop_column('clientes', 'ia_activa')
