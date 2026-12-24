"""Escalamientos de N1 a N2: ligados a la alerta reportada (WX) y a su ticket de GLPI

Revisión: 0026
Anterior: 0025
"""
from alembic import op
import sqlalchemy as sa

revision = '0026'
down_revision = '0025'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'escalamientos',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('numero', sa.String(length=20), nullable=False),
        sa.Column('caso_id', sa.Integer(), nullable=True),
        sa.Column('cliente_id', sa.Integer(), nullable=True),
        sa.Column('sin_enlace', sa.Text(), nullable=True),
        sa.Column('titulo', sa.Text(), nullable=False),
        sa.Column('motivo', sa.Text(), nullable=False),
        sa.Column('prioridad', sa.String(length=10), nullable=False),
        sa.Column('estado', sa.String(length=12), nullable=False),
        sa.Column('origen', sa.String(length=5), nullable=False),
        sa.Column('creador_id', sa.Integer(), nullable=True),
        sa.Column('creador_nombre', sa.String(length=120), nullable=False),
        sa.Column('atiende_id', sa.Integer(), nullable=True),
        sa.Column('atiende_nombre', sa.String(length=120), nullable=True),
        sa.Column('tomado_en', sa.DateTime(timezone=True), nullable=True),
        sa.Column('resuelto_en', sa.DateTime(timezone=True), nullable=True),
        sa.Column('conclusion', sa.Text(), nullable=True),
        sa.Column('glpi_ticket_id', sa.Integer(), nullable=True),
        sa.Column('glpi_entidad_id', sa.Integer(), nullable=True),
        sa.Column('glpi_estado', sa.Integer(), nullable=True),
        sa.Column('glpi_tecnico', sa.String(length=120), nullable=True),
        sa.Column('glpi_error', sa.Text(), nullable=True),
        sa.Column('creado_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("estado IN ('PENDIENTE', 'EN_ATENCION', 'DEVUELTO', 'RESUELTO')", name='ck_escal_estado'),
        sa.CheckConstraint("prioridad IN ('Crítica', 'Alta', 'Media', 'Baja')", name='ck_escal_prioridad'),
        sa.CheckConstraint("origen IN ('app', 'glpi')", name='ck_escal_origen'),
        sa.ForeignKeyConstraint(['caso_id'], ['casos.id']),
        sa.ForeignKeyConstraint(['cliente_id'], ['clientes.id']),
        sa.ForeignKeyConstraint(['creador_id'], ['usuarios.id']),
        sa.ForeignKeyConstraint(['atiende_id'], ['usuarios.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('numero'),
        sa.UniqueConstraint('glpi_ticket_id'),
    )
    op.create_index('ix_escalamientos_caso_id', 'escalamientos', ['caso_id'])
    op.create_index('ix_escalamientos_estado', 'escalamientos', ['estado'])
    op.create_table(
        'escalamiento_notas',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('escalamiento_id', sa.Integer(), nullable=False),
        sa.Column('autor_id', sa.Integer(), nullable=True),
        sa.Column('autor_nombre', sa.String(length=120), nullable=False),
        sa.Column('tipo', sa.String(length=12), nullable=False),
        sa.Column('texto', sa.Text(), nullable=False),
        sa.Column('por_publicar', sa.Boolean(), nullable=False),
        sa.Column('glpi_seguimiento_id', sa.Integer(), nullable=True),
        sa.Column('creado_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['autor_id'], ['usuarios.id']),
        sa.ForeignKeyConstraint(['escalamiento_id'], ['escalamientos.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('escalamiento_id', 'glpi_seguimiento_id', name='uq_escal_nota_glpi'),
    )
    op.create_index('ix_escalamiento_notas_escalamiento_id', 'escalamiento_notas', ['escalamiento_id'])


def downgrade() -> None:
    op.drop_table('escalamiento_notas')
    op.drop_table('escalamientos')
    op.execute("DELETE FROM consecutivos WHERE servicio = 'ESC'")
