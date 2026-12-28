"""Escalamientos por niveles: N1, N2, N3, Especialistas y Fábrica (matriz de derivación), y rol Especialista

Revisión: 0029
Anterior: 0028
"""
from alembic import op
import sqlalchemy as sa

revision = '0029'
down_revision = '0028'
branch_labels = None
depends_on = None

ROL = "CASE WHEN u.rol IN ('N1', 'N2', 'N3', 'LIDER', 'ADMIN') THEN u.rol ELSE 'N1' END"


def upgrade() -> None:
    op.drop_constraint('ck_usuario_rol', 'usuarios', type_='check')
    op.create_check_constraint('ck_usuario_rol', 'usuarios', "rol IN ('N1', 'N2', 'N3', 'ESPECIALISTA', 'LIDER', 'CISO', 'ADMIN')")

    for c in (sa.Column('nivel', sa.String(length=12), nullable=True),
              sa.Column('nivel_en', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=True),
              sa.Column('escala_id', sa.Integer(), nullable=True),
              sa.Column('escala_nombre', sa.String(length=120), nullable=True),
              sa.Column('escala_nivel', sa.String(length=12), nullable=True),
              sa.Column('para_id', sa.Integer(), nullable=True),
              sa.Column('para_nombre', sa.String(length=120), nullable=True),
              sa.Column('fabrica', sa.String(length=120), nullable=True),
              sa.Column('fabrica_caso', sa.String(length=80), nullable=True)):
        op.add_column('escalamientos', c)
    # Los que ya existen son todos de N2, y quien los creó es quien los escaló
    op.execute("UPDATE escalamientos SET nivel = 'N2', nivel_en = coalesce(reabierto_en, creado_en), escala_id = creador_id, "
               "escala_nombre = creador_nombre, escala_nivel = 'N1'")
    op.execute(f"UPDATE escalamientos e SET escala_nivel = {ROL} FROM usuarios u WHERE u.id = e.creador_id")
    op.alter_column('escalamientos', 'nivel', nullable=False)
    op.alter_column('escalamientos', 'nivel_en', nullable=False)
    op.alter_column('escalamientos', 'escala_nombre', nullable=False)
    op.alter_column('escalamientos', 'escala_nivel', nullable=False)
    op.create_index('ix_escalamientos_nivel', 'escalamientos', ['nivel'])
    op.create_check_constraint('ck_escal_nivel', 'escalamientos', "nivel IN ('N1', 'N2', 'N3', 'ESPECIALISTA', 'FABRICA')")
    op.create_foreign_key('fk_escal_escala', 'escalamientos', 'usuarios', ['escala_id'], ['id'])
    op.create_foreign_key('fk_escal_para', 'escalamientos', 'usuarios', ['para_id'], ['id'])

    # Recorrido: de qué nivel a cuál pasó
    op.add_column('escalamiento_notas', sa.Column('de', sa.String(length=12), nullable=True))
    op.add_column('escalamiento_notas', sa.Column('a', sa.String(length=12), nullable=True))
    op.execute("UPDATE escalamiento_notas n SET de = e.escala_nivel, a = 'N2' FROM escalamientos e "
               "WHERE n.id = (SELECT min(x.id) FROM escalamiento_notas x WHERE x.escalamiento_id = e.id)")

    # Avisos sin leer: ahora son de cada persona que participó, no solo de quien lo creó
    op.create_table(
        'escalamiento_novedades',
        sa.Column('escalamiento_id', sa.Integer(), nullable=False),
        sa.Column('usuario_id', sa.Integer(), nullable=False),
        sa.Column('que', sa.String(length=12), nullable=False),
        sa.Column('por', sa.String(length=120), nullable=False),
        sa.Column('en', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("que IN ('resuelto', 'devuelto', 'comentario', 'escalado', 'asignado', 'respondido')", name='ck_escal_novedad_que'),
        sa.ForeignKeyConstraint(['escalamiento_id'], ['escalamientos.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['usuario_id'], ['usuarios.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('escalamiento_id', 'usuario_id'),
    )
    op.create_index('ix_escalamiento_novedades_usuario_id', 'escalamiento_novedades', ['usuario_id'])
    op.execute("INSERT INTO escalamiento_novedades (escalamiento_id, usuario_id, que, por, en) "
               "SELECT id, creador_id, novedad, coalesce(atiende_nombre, 'N2'), coalesce(novedad_en, now()) FROM escalamientos "
               "WHERE novedad IS NOT NULL AND creador_id IS NOT NULL")
    op.drop_constraint('ck_escal_novedad', 'escalamientos', type_='check')
    op.drop_column('escalamientos', 'novedad_en')
    op.drop_column('escalamientos', 'novedad')


def downgrade() -> None:
    op.add_column('escalamientos', sa.Column('novedad', sa.String(length=12), nullable=True))
    op.add_column('escalamientos', sa.Column('novedad_en', sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint('ck_escal_novedad', 'escalamientos', "novedad IN ('resuelto', 'devuelto', 'comentario')")
    op.execute("UPDATE escalamientos e SET novedad = n.que, novedad_en = n.en FROM escalamiento_novedades n "
               "WHERE n.escalamiento_id = e.id AND n.usuario_id = e.creador_id AND n.que IN ('resuelto', 'devuelto', 'comentario')")
    op.drop_table('escalamiento_novedades')
    op.drop_column('escalamiento_notas', 'a')
    op.drop_column('escalamiento_notas', 'de')
    op.drop_constraint('fk_escal_para', 'escalamientos', type_='foreignkey')
    op.drop_constraint('fk_escal_escala', 'escalamientos', type_='foreignkey')
    op.drop_constraint('ck_escal_nivel', 'escalamientos', type_='check')
    op.drop_index('ix_escalamientos_nivel', 'escalamientos')
    for c in ('fabrica_caso', 'fabrica', 'para_nombre', 'para_id', 'escala_nivel', 'escala_nombre', 'escala_id', 'nivel_en', 'nivel'):
        op.drop_column('escalamientos', c)
    # El rol no existía: esas personas quedan deshabilitadas para no darles permisos que no tenían
    op.execute("UPDATE usuarios SET rol = 'N1', activo = false WHERE rol = 'ESPECIALISTA'")
    op.drop_constraint('ck_usuario_rol', 'usuarios', type_='check')
    op.create_check_constraint('ck_usuario_rol', 'usuarios', "rol IN ('N1', 'N2', 'N3', 'LIDER', 'CISO', 'ADMIN')")
