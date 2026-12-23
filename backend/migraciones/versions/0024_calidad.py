"""Gestión de calidad: evaluación que el N2 hace de los casos reportados por un N1

Revisión: 0024
Anterior: 0023
"""
from alembic import op
import sqlalchemy as sa

revision = '0024'
down_revision = '0023'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Los casos ya revisados no reciben evaluación: solo cuenta lo que un revisor califique desde ahora
    op.create_table(
        'evaluaciones',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('caso_id', sa.Integer(), nullable=False),
        sa.Column('nivel', sa.String(length=15), nullable=False),
        sa.Column('motivo', sa.String(length=15), nullable=True),
        sa.Column('comentario', sa.Text(), nullable=True),
        sa.Column('devuelto', sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column('evaluador_id', sa.Integer(), nullable=True),
        sa.Column('evaluador_nombre', sa.String(length=120), nullable=False),
        sa.Column('creado_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('vista_en', sa.DateTime(timezone=True), nullable=True),
        sa.Column('retirada_en', sa.DateTime(timezone=True), nullable=True),
        sa.Column('retirada_por', sa.String(length=120), nullable=True),
        sa.Column('retirada_motivo', sa.Text(), nullable=True),
        sa.CheckConstraint("nivel IN ('CONFORME', 'ACOMPANAMIENTO', 'MEJORA', 'NO_CONFORMIDAD')", name='ck_evaluacion_nivel'),
        sa.CheckConstraint("motivo IS NULL OR motivo IN ('CRITICIDAD', 'ANALISIS', 'EVIDENCIA', 'TIEMPO', 'CLIENTE', 'REDACCION', "
                           "'PROCEDIMIENTO', 'OTRO')", name='ck_evaluacion_motivo'),
        sa.CheckConstraint("nivel = 'CONFORME' OR (motivo IS NOT NULL AND comentario IS NOT NULL)", name='ck_evaluacion_sustento'),
        sa.CheckConstraint("NOT (devuelto AND nivel = 'CONFORME')", name='ck_evaluacion_devuelto'),
        sa.ForeignKeyConstraint(['caso_id'], ['casos.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['evaluador_id'], ['usuarios.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_evaluaciones_caso_id', 'evaluaciones', ['caso_id'])


def downgrade() -> None:
    op.drop_index('ix_evaluaciones_caso_id', table_name='evaluaciones')
    op.drop_table('evaluaciones')
