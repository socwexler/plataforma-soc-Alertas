"""Pantallas del SOC: vistas para los televisores, con un enlace de solo lectura por pantalla

Revisión: 0025
Anterior: 0024
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = '0025'
down_revision = '0024'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'pantallas',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('nombre', sa.String(length=80), nullable=False),
        sa.Column('huella', sa.String(length=64), nullable=False),
        sa.Column('vistas', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('segundos', sa.Integer(), nullable=False),
        sa.Column('visitas', sa.Boolean(), nullable=False),
        sa.Column('alerta_critica', sa.Boolean(), nullable=False),
        sa.Column('cliente_id', sa.Integer(), nullable=True),
        sa.Column('activa', sa.Boolean(), nullable=False),
        sa.Column('ultimo_uso', sa.DateTime(timezone=True), nullable=True),
        sa.Column('creada_por', sa.String(length=120), nullable=False),
        sa.Column('creado_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint('segundos BETWEEN 10 AND 600', name='ck_pantalla_segundos'),
        sa.ForeignKeyConstraint(['cliente_id'], ['clientes.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('huella'),
    )


def downgrade() -> None:
    op.drop_table('pantallas')
