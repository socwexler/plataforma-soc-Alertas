"""contrato del cliente: fechas, PMO y documentos

Revisión: 0016
Anterior: 0015
"""
from alembic import op
import sqlalchemy as sa

revision = '0016'
down_revision = '0015'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('clientes', sa.Column('contrato_numero', sa.String(length=60), nullable=True))
    op.add_column('clientes', sa.Column('contrato_inicio', sa.Date(), nullable=True))
    op.add_column('clientes', sa.Column('contrato_fin', sa.Date(), nullable=True))
    op.add_column('clientes', sa.Column('pmo_nombre', sa.String(length=120), nullable=True))
    op.add_column('clientes', sa.Column('pmo_correo', sa.String(length=160), nullable=True))
    op.add_column('clientes', sa.Column('pmo_telefono', sa.String(length=40), nullable=True))
    op.create_check_constraint('ck_cliente_contrato_fechas', 'clientes',
                               'contrato_fin IS NULL OR contrato_inicio IS NULL OR contrato_fin >= contrato_inicio')
    op.create_table(
        'documentos_contrato',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('cliente_id', sa.Integer(), nullable=False),
        sa.Column('tipo', sa.String(length=10), nullable=False),
        sa.Column('nombre', sa.String(length=160), nullable=False),
        sa.Column('descripcion', sa.String(length=300), nullable=True),
        sa.Column('fecha', sa.Date(), nullable=True),
        sa.Column('mime', sa.String(length=100), nullable=False),
        sa.Column('tamano', sa.Integer(), nullable=False),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('contenido', sa.LargeBinary(), nullable=False),
        sa.Column('subido_por', sa.String(length=120), nullable=False),
        sa.Column('creado_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("tipo IN ('CONTRATO', 'OTROSI', 'PRORROGA', 'ACTA', 'OTRO')", name='ck_documento_contrato_tipo'),
        sa.ForeignKeyConstraint(['cliente_id'], ['clientes.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_documentos_contrato_cliente_id', 'documentos_contrato', ['cliente_id'])


def downgrade() -> None:
    op.drop_index('ix_documentos_contrato_cliente_id', table_name='documentos_contrato')
    op.drop_table('documentos_contrato')
    op.drop_constraint('ck_cliente_contrato_fechas', 'clientes', type_='check')
    for col in ('pmo_telefono', 'pmo_correo', 'pmo_nombre', 'contrato_fin', 'contrato_inicio', 'contrato_numero'):
        op.drop_column('clientes', col)
