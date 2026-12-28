"""Modelo de datos de la plataforma SOC/NOC."""
from datetime import date, datetime

from sqlalchemy import (
    Boolean, CheckConstraint, Date, DateTime, Float, ForeignKey, Index, Integer, LargeBinary, String, Text,
    UniqueConstraint, func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .config import settings
from .db import Base

ROLES = ("N1", "N2", "N3", "ESPECIALISTA", "LIDER", "CISO", "ADMIN")
# Niveles de los escalamientos y su nombre. La fábrica (fabricante o proveedor) es externa: no tiene usuarios
NIVELES_ESCAL = {"N1": "N1", "N2": "N2", "N3": "N3", "ESPECIALISTA": "Especialistas", "FABRICA": "Fábrica"}
REVISIONES = ("PENDIENTE", "REVISADO", "OBSERVADO")
# Gestión de calidad: resultado de la revisión, del mejor al más serio (el orden se usa para contar)
NIVELES_CALIDAD = ("CONFORME", "ACOMPANAMIENTO", "MEJORA", "NO_CONFORMIDAD")
MOTIVOS_CALIDAD = ("CRITICIDAD", "ANALISIS", "EVIDENCIA", "TIEMPO", "CLIENTE", "REDACCION", "PROCEDIMIENTO", "OTRO")
SERVICIOS = ("SOC", "NOC")
CRITICIDADES = ("Crítica", "Alta", "Media", "Baja")
ESTADOS = ("SIN_RETRO", "CON_RETRO", "CERRADO")
# De dónde salen los anexos del informe de cada cliente
FUENTES_SIEM = {"FORTISIEM": "FortiSIEM", "WAZUH": "Wazuh", "SECURONIX": "Securonix"}
TIPOS_DOC_CONTRATO = ("CONTRATO", "OTROSI", "PRORROGA", "ACTA", "OTRO")


def _in(col: str, valores: tuple[str, ...]) -> str:
    return f"{col} IN ({', '.join(repr(v) for v in valores)})"


class Usuario(Base):
    __tablename__ = "usuarios"
    __table_args__ = (CheckConstraint(_in("rol", ROLES), name="ck_usuario_rol"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario: Mapped[str] = mapped_column(String(60), unique=True)
    nombre: Mapped[str] = mapped_column(String(120))
    email: Mapped[str | None] = mapped_column(String(160))
    rol: Mapped[str] = mapped_column(String(20), default="N1")
    # Sin clave = no puede iniciar sesión (p. ej. analistas creados por la migración)
    password_hash: Mapped[str | None] = mapped_column(String(100))
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Cliente(Base):
    __tablename__ = "clientes"
    __table_args__ = (CheckConstraint("contrato_fin IS NULL OR contrato_inicio IS NULL OR contrato_fin >= contrato_inicio",
                                      name="ck_cliente_contrato_fechas"),
                      CheckConstraint(_in("fuente_siem", tuple(FUENTES_SIEM)), name="ck_cliente_fuente_siem"))

    id: Mapped[int] = mapped_column(primary_key=True)
    codigo: Mapped[str] = mapped_column(String(20), unique=True)
    nombre: Mapped[str] = mapped_column(String(200))
    servicio_soc: Mapped[bool] = mapped_column(Boolean, default=True)
    servicio_noc: Mapped[bool] = mapped_column(Boolean, default=False)
    # Día del mes en que inicia el periodo del informe (16 = del 16 al 15, 1 = mes calendario)
    dia_corte: Mapped[int] = mapped_column(Integer, default=1)
    eps_contratados: Mapped[int | None] = mapped_column(Integer)
    fuentes_licencia: Mapped[int | None] = mapped_column(Integer)
    glpi_entidad_id: Mapped[int | None] = mapped_column(Integer)
    # SIEM del que se exportan los anexos del informe: define cómo se leen y cómo se nombra en los textos
    fuente_siem: Mapped[str] = mapped_column(String(20), default="FORTISIEM", server_default="FORTISIEM")
    # Sus datos pueden ir al asistente de IA (anonimizados). Decisión por cliente: por defecto no
    ia_activa: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # Subcarpeta del cliente en SharePoint (anexos del informe); vacío = el código
    sharepoint_carpeta: Mapped[str | None] = mapped_column(String(80))
    # Grupo de hosts del cliente en Zabbix (datos NOC del informe: zabbix.py); vacío = sin Zabbix
    zabbix_grupo: Mapped[str | None] = mapped_column(String(200))
    # Portales web del grupo que van en el informe: [{"id": triggerid, "disparador": texto, "nombre": como sale}];
    # NULL = todos (también los que se agreguen después en Zabbix)
    zabbix_portales: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))   # None = NULL de SQL, no «null» de JSON
    # Destinatarios del correo de alerta. Solo se aceptan direcciones de los dominios del cliente (o propios).
    correos_para: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    correos_cc: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    correos_dominios: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    correos_por: Mapped[str | None] = mapped_column(String(120))      # quién los modificó por última vez
    correos_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    activo: Mapped[bool] = mapped_column(Boolean, default=True)

    # Contrato y PMO: lo ven N2, N3, Líder, Admin y CISO (contratos.ver); lo modifican N2, N3, Líder y Admin (clientes.editar)
    contrato_numero: Mapped[str | None] = mapped_column(String(60))
    contrato_inicio: Mapped[date | None] = mapped_column(Date)
    contrato_fin: Mapped[date | None] = mapped_column(Date)
    pmo_nombre: Mapped[str | None] = mapped_column(String(120))
    pmo_correo: Mapped[str | None] = mapped_column(String(160))
    pmo_telefono: Mapped[str | None] = mapped_column(String(40))

    # Logo para la presentación (PNG o JPG ya recortado). logo_claro: es blanco y va sobre fondo oscuro
    logo: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    logo_mime: Mapped[str | None] = mapped_column(String(20))
    logo_claro: Mapped[bool | None] = mapped_column(Boolean)

    @property
    def tiene_logo(self) -> bool:
        return self.logo_mime is not None

    @property
    def nombre_siem(self) -> str:
        return FUENTES_SIEM.get(self.fuente_siem, self.fuente_siem)

    @property
    def total_correos(self) -> int:
        return len(self.correos_para or [])

    @property
    def zabbix_portales_elegidos(self) -> int | None:
        return None if self.zabbix_portales is None else len(self.zabbix_portales)

    @property
    def etiqueta(self) -> str:
        return f"{self.codigo} - {self.nombre}"


class DocumentoContrato(Base):
    """Documentos del contrato del cliente (contrato, otrosíes, prórrogas, actas). Mismo acceso que el contrato.
    Sin borrado en cascada: un cliente con documentos no se elimina, se deshabilita."""
    __tablename__ = "documentos_contrato"
    __table_args__ = (CheckConstraint(_in("tipo", TIPOS_DOC_CONTRATO), name="ck_documento_contrato_tipo"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    cliente_id: Mapped[int] = mapped_column(ForeignKey("clientes.id"), index=True)
    tipo: Mapped[str] = mapped_column(String(10))
    nombre: Mapped[str] = mapped_column(String(160))
    descripcion: Mapped[str | None] = mapped_column(String(300))
    fecha: Mapped[date | None] = mapped_column(Date)          # fecha del documento (firma)
    mime: Mapped[str] = mapped_column(String(100))
    tamano: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    contenido: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    subido_por: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Tactica(Base):
    """Catálogo de tácticas MITRE ATT&CK (nombres en español)."""
    __tablename__ = "tacticas"

    id: Mapped[str] = mapped_column(String(10), primary_key=True)  # TA0001
    nombre: Mapped[str] = mapped_column(String(80), unique=True)
    nombre_en: Mapped[str] = mapped_column(String(80))
    orden: Mapped[int] = mapped_column(Integer)


class CasoUso(Base):
    """Base de conocimiento: casos de uso / reglas con su plantilla de reporte."""
    __tablename__ = "casos_uso"
    __table_args__ = (
        CheckConstraint(_in("servicio", SERVICIOS), name="ck_casouso_servicio"),
        Index("ix_casos_uso_nombre_servicio", text("lower(nombre)"), "servicio", unique=True),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(Text)
    servicio: Mapped[str] = mapped_column(String(3), default="SOC")
    criticidad: Mapped[str | None] = mapped_column(String(10))
    es_auditoria: Mapped[bool] = mapped_column(Boolean, default=False)
    tecnica: Mapped[str | None] = mapped_column(Text)
    tecnica_id: Mapped[str | None] = mapped_column(String(20))  # T1110.001
    tactica_id: Mapped[str | None] = mapped_column(ForeignKey("tacticas.id"))
    tecnologia: Mapped[str | None] = mapped_column(Text)
    funcionalidad: Mapped[str | None] = mapped_column(Text)
    resumen_ejecutivo: Mapped[str | None] = mapped_column(Text)
    acciones_recomendadas: Mapped[str | None] = mapped_column(Text)
    guia_analisis: Mapped[str | None] = mapped_column(Text)
    observaciones: Mapped[str | None] = mapped_column(Text)
    origen: Mapped[str] = mapped_column(String(30), default="manual")
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    actualizado_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    tactica: Mapped[Tactica | None] = relationship(lazy="joined")


class Consecutivo(Base):
    """Último número asignado por servicio (WX#### para SOC, WXNOC### para NOC)."""
    __tablename__ = "consecutivos"

    servicio: Mapped[str] = mapped_column(String(3), primary_key=True)
    ultimo: Mapped[int] = mapped_column(Integer, default=0)


class Caso(Base):
    __tablename__ = "casos"
    __table_args__ = (
        CheckConstraint(_in("servicio", SERVICIOS), name="ck_caso_servicio"),
        CheckConstraint(_in("estado", ESTADOS), name="ck_caso_estado"),
        CheckConstraint(f"revision IS NULL OR {_in('revision', REVISIONES)}", name="ck_caso_revision"),
        CheckConstraint(f"criticidad IS NULL OR {_in('criticidad', CRITICIDADES)}", name="ck_caso_criticidad"),
        Index("ix_casos_cliente_fecha", "cliente_id", "fecha_evento"),
        Index("ix_casos_analista_fecha", "analista_id", "fecha_evento"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    numero: Mapped[str] = mapped_column(String(20), unique=True)
    servicio: Mapped[str] = mapped_column(String(3), default="SOC")
    cliente_id: Mapped[int] = mapped_column(ForeignKey("clientes.id"))
    analista_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    caso_uso_id: Mapped[int | None] = mapped_column(ForeignKey("casos_uso.id"))

    alerta: Mapped[str] = mapped_column(Text)
    criticidad: Mapped[str | None] = mapped_column(String(10), index=True)
    tecnica: Mapped[str | None] = mapped_column(Text)
    tactica_id: Mapped[str | None] = mapped_column(ForeignKey("tacticas.id"))
    tactica_original: Mapped[str | None] = mapped_column(Text)  # texto tal cual venía en el Excel

    resumen_ejecutivo: Mapped[str | None] = mapped_column(Text)
    analisis: Mapped[str | None] = mapped_column(Text)
    acciones_recomendadas: Mapped[str | None] = mapped_column(Text)
    geolocalizacion: Mapped[str | None] = mapped_column(Text)
    reporting_ip: Mapped[str | None] = mapped_column(Text)
    log_evento: Mapped[str | None] = mapped_column(Text)

    # Fecha/hora completas (antes: fecha y horas en columnas separadas)
    fecha_evento: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    # Día con el que el caso cuenta en informes, filtros y tablero: la columna "Fecha" de la bitácora
    # (casos importados) o el día del reporte al cliente (casos creados en la plataforma)
    fecha_bitacora: Mapped[date | None] = mapped_column(Date, index=True)
    fecha_reporte: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    estado: Mapped[str] = mapped_column(String(12), default="SIN_RETRO", index=True)
    acciones_cliente: Mapped[str | None] = mapped_column(Text)
    # Revisión posterior de los casos creados por un N1 (NULL = no requiere: N2 o superior, o importado sin evaluar)
    revision: Mapped[str | None] = mapped_column(String(10), index=True)
    revisado_por: Mapped[str | None] = mapped_column(String(120))
    revisado_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    glpi_ticket_id: Mapped[int | None] = mapped_column(Integer)
    # Estado del ticket en GLPI: 1 Nuevo, 2 En curso (asignado), 3 En curso (planificado), 4 En espera, 5 Resuelto, 6 Cerrado
    glpi_estado: Mapped[int | None] = mapped_column(Integer)
    glpi_error: Mapped[str | None] = mapped_column(Text)
    glpi_sincronizado_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    origen: Mapped[str] = mapped_column(String(20), default="app")  # app | migracion
    # Anulado: conserva su número y su historial, pero no cuenta en tablero ni informes (usar VIGENTE en toda cifra)
    anulado_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    anulado_por: Mapped[str | None] = mapped_column(String(120))
    anulado_motivo: Mapped[str | None] = mapped_column(Text)
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actualizado_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    cliente: Mapped[Cliente] = relationship(lazy="joined")
    analista: Mapped[Usuario | None] = relationship(lazy="joined")
    tactica: Mapped[Tactica | None] = relationship(lazy="joined")
    adjuntos: Mapped[list["Adjunto"]] = relationship(order_by="Adjunto.id", cascade="all, delete-orphan")
    seguimientos: Mapped[list["Seguimiento"]] = relationship(
        back_populates="caso", order_by="Seguimiento.creado_en", cascade="all, delete-orphan"
    )

    @property
    def evaluable(self) -> bool:
        """Admite evaluación de calidad: lo creó un N1 en la plataforma, o es importado de un N1 (opcional: no queda por revisar)."""
        return self.revision is not None or (self.origen == "migracion" and self.analista is not None and self.analista.rol == "N1")

    @property
    def minutos_respuesta(self) -> int | None:
        if self.fecha_evento and self.fecha_reporte:
            return int((self.fecha_reporte - self.fecha_evento).total_seconds() // 60)
        return None

    @property
    def sla_minutos(self) -> int:
        """Objetivo de notificación según la criticidad (sin criticidad, el de Media)."""
        return settings.sla_objetivos.get(self.criticidad or "Media", settings.sla_media)

    @property
    def dentro_sla(self) -> bool | None:
        if self.fecha_evento and self.fecha_reporte:
            return (self.fecha_reporte - self.fecha_evento).total_seconds() <= self.sla_minutos * 60
        return None


# Condición que debe llevar toda cifra de casos
VIGENTE = Caso.anulado_en.is_(None)


class Seguimiento(Base):
    """Historial de comentarios del caso (reemplaza columnas Comentario N2…N10)."""
    __tablename__ = "seguimientos"

    id: Mapped[int] = mapped_column(primary_key=True)
    caso_id: Mapped[int] = mapped_column(ForeignKey("casos.id", ondelete="CASCADE"), index=True)
    autor_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    autor_nombre: Mapped[str] = mapped_column(String(120))
    tipo: Mapped[str] = mapped_column(String(20), default="comentario")  # comentario | cliente | estado
    comentario: Mapped[str] = mapped_column(Text)
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    caso: Mapped[Caso] = relationship(back_populates="seguimientos")


class Evaluacion(Base):
    """Evaluación de calidad de un caso reportado por un N1 (Gestión de calidad). Interna: la ven los revisores y el
    analista dueño del caso. No va en `seguimientos` porque esos los leen todos los usuarios."""
    __tablename__ = "evaluaciones"
    __table_args__ = (
        CheckConstraint(_in("nivel", NIVELES_CALIDAD), name="ck_evaluacion_nivel"),
        CheckConstraint(f"motivo IS NULL OR {_in('motivo', MOTIVOS_CALIDAD)}", name="ck_evaluacion_motivo"),
        CheckConstraint("nivel = 'CONFORME' OR (motivo IS NOT NULL AND comentario IS NOT NULL)", name="ck_evaluacion_sustento"),
        CheckConstraint("NOT (devuelto AND nivel = 'CONFORME')", name="ck_evaluacion_devuelto"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    caso_id: Mapped[int] = mapped_column(ForeignKey("casos.id", ondelete="CASCADE"), index=True)
    nivel: Mapped[str] = mapped_column(String(15))
    motivo: Mapped[str | None] = mapped_column(String(15))
    comentario: Mapped[str | None] = mapped_column(Text)
    devuelto: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    evaluador_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    evaluador_nombre: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    vista_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))      # la abrió el analista
    # Reemplazada o registrada por error: no se borra, pero no cuenta
    retirada_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    retirada_por: Mapped[str | None] = mapped_column(String(120))
    retirada_motivo: Mapped[str | None] = mapped_column(Text)


class Adjunto(Base):
    """Archivos del caso. EVIDENCIA: imagen del recuadro de la plantilla; ADJUNTO: archivo pegado al correo;
    GESTION: soporte de un cambio de estado (respuesta del cliente…), uso interno: nunca va en el correo."""
    __tablename__ = "adjuntos"
    __table_args__ = (CheckConstraint("tipo IN ('EVIDENCIA', 'ADJUNTO', 'GESTION')", name="ck_adjunto_tipo"),
                      CheckConstraint("tipo <> 'GESTION' OR NOT incluir", name="ck_adjunto_gestion"))

    id: Mapped[int] = mapped_column(primary_key=True)
    caso_id: Mapped[int] = mapped_column(ForeignKey("casos.id", ondelete="CASCADE"), index=True)
    nombre: Mapped[str] = mapped_column(String(160))
    tipo: Mapped[str] = mapped_column(String(10))
    mime: Mapped[str] = mapped_column(String(100))
    tamano: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    ancho: Mapped[int | None] = mapped_column(Integer)
    incluir: Mapped[bool] = mapped_column(Boolean, default=True)     # va en el correo al cliente
    descripcion: Mapped[str | None] = mapped_column(String(300))       # qué muestra la imagen (va debajo en la plantilla)
    glpi_documento_id: Mapped[int | None] = mapped_column(Integer)    # documento en el ticket GLPI (evidencias)
    seguimiento_id: Mapped[int | None] = mapped_column(ForeignKey("seguimientos.id", ondelete="SET NULL", name="fk_adjunto_seguimiento"))
    contenido: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)  # no se carga al listar
    subido_por: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


ESTADOS_ALERTA = ("POR_REPORTAR", "EN_GESTION", "REPORTADA", "CERRADA_GLPI")
# Lo que se escala sin una alerta reportada (WX)
TIPOS_SOLICITUD = ("Solicitud del cliente", "Falla de una herramienta", "Ajuste o configuración", "Accesos y permisos", "Consulta técnica", "Otra solicitud")
ESTADOS_ESCAL = ("PENDIENTE", "EN_ATENCION", "DEVUELTO", "RESUELTO")


class Alerta(Base):
    """Ticket que el SIEM crea en GLPI (por correo) y que se debe reportar al cliente («Alertas por tratar»).
    Al reportarla se crea el caso WX con el mismo ticket: no se crea otro. CERRADA_GLPI: la cerraron en GLPI sin caso."""
    __tablename__ = "alertas"
    __table_args__ = (
        CheckConstraint(_in("estado", ESTADOS_ALERTA), name="ck_alerta_estado"),
        CheckConstraint(f"criticidad IS NULL OR {_in('criticidad', CRITICIDADES)}", name="ck_alerta_criticidad"),
        CheckConstraint("estado <> 'REPORTADA' OR caso_id IS NOT NULL", name="ck_alerta_reportada"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    glpi_ticket_id: Mapped[int] = mapped_column(Integer, unique=True)
    glpi_entidad_id: Mapped[int | None] = mapped_column(Integer)
    glpi_estado: Mapped[int | None] = mapped_column(Integer)
    # Cliente con esa entidad de GLPI (vacío si ninguno la tiene asignada: se elige al reportar)
    cliente_id: Mapped[int | None] = mapped_column(ForeignKey("clientes.id"), index=True)
    titulo: Mapped[str] = mapped_column(Text)
    contenido: Mapped[str | None] = mapped_column(Text, deferred=True)   # texto del correo del SIEM, sin HTML
    criticidad: Mapped[str | None] = mapped_column(String(10))
    fecha_alerta: Mapped[datetime] = mapped_column(DateTime(timezone=True))   # apertura del ticket en GLPI
    estado: Mapped[str] = mapped_column(String(14), default="POR_REPORTAR", index=True)
    analista_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    tomada_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    caso_id: Mapped[int | None] = mapped_column(ForeignKey("casos.id"), unique=True)
    reportada_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cerrada_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    avisada_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))   # aviso interno de «sin tomar»
    importada_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    cliente: Mapped[Cliente | None] = relationship(lazy="joined")
    analista: Mapped[Usuario | None] = relationship(lazy="joined")
    caso: Mapped[Caso | None] = relationship()

    @property
    def caso_numero(self) -> str | None:
        return self.caso.numero if self.caso_id and self.caso else None

    @property
    def sla_minutos(self) -> int:
        return settings.sla_objetivos.get(self.criticidad or "Media", settings.sla_media)


class Escalamiento(Base):
    """Lo que un nivel pasa a otro (matriz en escalamientos.REGLAS) sobre una alerta reportada (WX) o una solicitud (`tipo`). Interno: no es un caso y no
    cuenta como tal en ninguna cifra."""
    __tablename__ = "escalamientos"
    __table_args__ = (
        CheckConstraint(_in("estado", ESTADOS_ESCAL), name="ck_escal_estado"),
        CheckConstraint(_in("prioridad", CRITICIDADES), name="ck_escal_prioridad"),
        CheckConstraint("origen IN ('app', 'glpi')", name="ck_escal_origen"),
        CheckConstraint(_in("nivel", NIVELES_ESCAL), name="ck_escal_nivel"),
        CheckConstraint("caso_id IS NULL OR tipo IS NULL", name="ck_escal_origen_unico"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    numero: Mapped[str] = mapped_column(String(20), unique=True)   # ESC-0001
    # Vacío si es una solicitud (`tipo`) o si llegó de GLPI sin un número de alerta que sirva: `sin_enlace` dice por qué
    caso_id: Mapped[int | None] = mapped_column(ForeignKey("casos.id"), index=True)
    cliente_id: Mapped[int | None] = mapped_column(ForeignKey("clientes.id"))   # el de la solicitud (vacío: interna) o el de la entidad de GLPI; con alerta, el de ella
    tipo: Mapped[str | None] = mapped_column(String(40))                       # TIPOS_SOLICITUD; vacío: es de una alerta
    sin_enlace: Mapped[str | None] = mapped_column(Text)
    titulo: Mapped[str] = mapped_column(Text)
    motivo: Mapped[str] = mapped_column(Text)
    prioridad: Mapped[str] = mapped_column(String(10))
    estado: Mapped[str] = mapped_column(String(12), index=True)
    origen: Mapped[str] = mapped_column(String(5))
    creador_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    creador_nombre: Mapped[str] = mapped_column(String(120))
    atiende_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    atiende_nombre: Mapped[str | None] = mapped_column(String(120))
    tomado_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resuelto_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    conclusion: Mapped[str | None] = mapped_column(Text)
    solicitud: Mapped[str | None] = mapped_column(Text)              # lo que pidió o respondió el cliente (la última)
    respuesta: Mapped[str | None] = mapped_column(Text)              # texto del correo para el cliente; vacío: se propone uno
    respuesta_por: Mapped[str | None] = mapped_column(String(120))
    reabierto_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))   # los tiempos cuentan desde aquí
    reaperturas: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    nivel: Mapped[str] = mapped_column(String(12), index=True)       # quién lo tiene ahora
    nivel_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())   # desde cuándo
    # Quien lo pasó a ese nivel: a esa persona vuelve si falta información. Pasarlo a la fábrica no lo cambia
    escala_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", name="fk_escal_escala"))
    escala_nombre: Mapped[str] = mapped_column(String(120))
    escala_nivel: Mapped[str] = mapped_column(String(12))            # nivel (o rol) desde el que lo pasó
    para_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", name="fk_escal_para"))   # dirigido a alguien (opcional)
    para_nombre: Mapped[str | None] = mapped_column(String(120))
    fabrica: Mapped[str | None] = mapped_column(String(120))         # fabricante o proveedor y el caso que se abrió con él
    fabrica_caso: Mapped[str | None] = mapped_column(String(80))
    glpi_ticket_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    glpi_entidad_id: Mapped[int | None] = mapped_column(Integer)
    # Última lectura del ticket: de GLPI solo se aplica lo que cambió desde ella
    glpi_estado: Mapped[int | None] = mapped_column(Integer)
    glpi_tecnico: Mapped[str | None] = mapped_column(String(120))
    glpi_error: Mapped[str | None] = mapped_column(Text)
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    caso: Mapped[Caso | None] = relationship()
    cliente_entidad: Mapped[Cliente | None] = relationship(foreign_keys=[cliente_id])
    notas: Mapped[list["EscalamientoNota"]] = relationship(order_by="EscalamientoNota.creado_en, EscalamientoNota.id", cascade="all, delete-orphan")
    adjuntos: Mapped[list["EscalamientoAdjunto"]] = relationship(order_by="EscalamientoAdjunto.id", cascade="all, delete-orphan")

    @property
    def cliente(self) -> Cliente | None:
        return self.caso.cliente if self.caso else self.cliente_entidad

    @property
    def caso_numero(self) -> str | None:
        return self.caso.numero if self.caso else None


class EscalamientoNota(Base):
    """Conversación entre los niveles y cambios de estado. Con `a`, es un paso del recorrido (de un nivel a otro). Los seguimientos de GLPI llevan su número para no repetirlos."""
    __tablename__ = "escalamiento_notas"
    __table_args__ = (UniqueConstraint("escalamiento_id", "glpi_seguimiento_id", name="uq_escal_nota_glpi"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    escalamiento_id: Mapped[int] = mapped_column(ForeignKey("escalamientos.id", ondelete="CASCADE"), index=True)
    autor_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    autor_nombre: Mapped[str] = mapped_column(String(120))
    tipo: Mapped[str] = mapped_column(String(12))   # estado | comentario | devuelto | respuesta | conclusion | glpi | reabierto | archivo | correo | escalado | fabrica
    texto: Mapped[str] = mapped_column(Text)
    por_publicar: Mapped[bool] = mapped_column(Boolean, default=False)   # falta llevarla al ticket
    glpi_seguimiento_id: Mapped[int | None] = mapped_column(Integer)
    de: Mapped[str | None] = mapped_column(String(12))
    a: Mapped[str | None] = mapped_column(String(12))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EscalamientoNovedad(Base):
    """Lo último que pasó y esa persona no ha leído (sin fila: nada). Se borra cuando lo abre."""
    __tablename__ = "escalamiento_novedades"
    __table_args__ = (CheckConstraint("que IN ('resuelto', 'devuelto', 'comentario', 'escalado', 'asignado', 'respondido')", name="ck_escal_novedad_que"),)

    escalamiento_id: Mapped[int] = mapped_column(ForeignKey("escalamientos.id", ondelete="CASCADE"), primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), primary_key=True, index=True)
    que: Mapped[str] = mapped_column(String(12))
    por: Mapped[str] = mapped_column(String(120))
    en: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class EscalamientoAdjunto(Base):
    """Archivos y capturas del escalamiento. Son internos: al cliente solo van los marcados (`incluir`), en la respuesta.
    EVIDENCIA: imagen dentro del correo; ADJUNTO: archivo aparte; GESTION: correos del cliente (.eml, .msg), nunca se envían."""
    __tablename__ = "escalamiento_adjuntos"
    __table_args__ = (CheckConstraint("tipo IN ('EVIDENCIA', 'ADJUNTO', 'GESTION')", name="ck_escal_adjunto_tipo"),
                      CheckConstraint("tipo <> 'GESTION' OR NOT incluir", name="ck_escal_adjunto_gestion"))

    id: Mapped[int] = mapped_column(primary_key=True)
    escalamiento_id: Mapped[int] = mapped_column(ForeignKey("escalamientos.id", ondelete="CASCADE"), index=True)
    nombre: Mapped[str] = mapped_column(String(160))
    tipo: Mapped[str] = mapped_column(String(10))
    mime: Mapped[str] = mapped_column(String(100))
    tamano: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    ancho: Mapped[int | None] = mapped_column(Integer)
    incluir: Mapped[bool] = mapped_column(Boolean, default=False)      # va en la respuesta al cliente: se marca a mano
    descripcion: Mapped[str | None] = mapped_column(String(300))
    glpi_documento_id: Mapped[int | None] = mapped_column(Integer)
    contenido: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    subido_por_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    subido_por: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Importacion(Base):
    """Historial de importaciones de bitácoras Excel (incluye simulaciones)."""
    __tablename__ = "importaciones"

    id: Mapped[int] = mapped_column(primary_key=True)
    archivo: Mapped[str] = mapped_column(Text)
    hoja: Mapped[str] = mapped_column(Text)
    modo: Mapped[str] = mapped_column(String(20))
    simulacion: Mapped[bool] = mapped_column(Boolean, default=True)
    exito: Mapped[bool] = mapped_column(Boolean, default=True)
    mensaje: Mapped[str | None] = mapped_column(Text)
    resultado: Mapped[dict | None] = mapped_column(JSONB)
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    usuario_nombre: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ImagenInforme(Base):
    """Imágenes de los boletines de un informe (boletines[].imagen_id)."""
    __tablename__ = "informe_imagenes"

    id: Mapped[int] = mapped_column(primary_key=True)
    informe_id: Mapped[int] = mapped_column(ForeignKey("informes.id", ondelete="CASCADE"), index=True)
    mime: Mapped[str] = mapped_column(String(20))
    ancho: Mapped[int] = mapped_column(Integer)
    alto: Mapped[int] = mapped_column(Integer)
    contenido: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


TIPOS_ANEXO_ARCHIVO = ("eps", "fuentes", "fuentes_noc", "paises_entrantes", "paises_salientes", "puertos", "ips", "vpn",
                       "puertos_entrantes", "puertos_salientes")   # Wazuh: un archivo por sentido


class AnexoArchivo(Base):
    """Último archivo cargado a mano de cada anexo del informe, tal como llegó: es el que se envía a SharePoint
    (carpeta del anexo y del cliente, CODIGO_AAAA-MM). Los traídos de SharePoint no se guardan: ya están allá."""
    __tablename__ = "informe_anexos_archivo"
    __table_args__ = (CheckConstraint(_in("tipo", TIPOS_ANEXO_ARCHIVO), name="ck_anexo_archivo_tipo"),
                      UniqueConstraint("informe_id", "tipo", name="uq_anexo_archivo_informe_tipo"))

    id: Mapped[int] = mapped_column(primary_key=True)
    informe_id: Mapped[int] = mapped_column(ForeignKey("informes.id", ondelete="CASCADE"))
    tipo: Mapped[str] = mapped_column(String(20))
    nombre: Mapped[str] = mapped_column(String(260))
    tamano: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    contenido: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    subido_por: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    enviado_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    enviado_por: Mapped[str | None] = mapped_column(String(120))
    ruta: Mapped[str | None] = mapped_column(String(600))           # dónde quedó en SharePoint
    error: Mapped[str | None] = mapped_column(Text)                  # último intento fallido
    # manual: cargado en la plataforma (se puede enviar); sharepoint: traído de allá (solo para el anexo Excel)
    origen: Mapped[str] = mapped_column(String(12), default="manual", server_default="manual")


class BitacoraRespaldo(Base):
    """Bitácora Excel de respaldo enviada a SharePoint (bitacora.py): un archivo por mes de fecha_bitacora.
    `huella` es la del contenido enviado: el mes solo se reenvía cuando cambia lo que se ve en la bitácora."""
    __tablename__ = "bitacora_respaldo"

    mes: Mapped[date] = mapped_column(Date, primary_key=True)      # primer día del mes
    huella: Mapped[str | None] = mapped_column(String(64))
    casos: Mapped[int] = mapped_column(Integer, default=0)
    enviado_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    intento_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ruta: Mapped[str | None] = mapped_column(String(600))           # dónde quedó en SharePoint
    error: Mapped[str | None] = mapped_column(Text)                  # último intento fallido


TIPOS_IA = ("INFORME", "CASO")


class IaUso(Base):
    """Cada consulta al asistente de IA (ia.py): quién, para qué, cuánto tardó y costó, qué propuso y qué se usó.
    No guarda la clave ni el texto que se envió (iba anonimizado); la sugerencia se guarda ya con los datos reales."""
    __tablename__ = "ia_usos"
    __table_args__ = (CheckConstraint(_in("tipo", TIPOS_IA), name="ck_ia_uso_tipo"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)
    usuario_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id"))
    usuario: Mapped[str] = mapped_column(String(120))
    tipo: Mapped[str] = mapped_column(String(10))
    cliente_id: Mapped[int] = mapped_column(ForeignKey("clientes.id"))
    informe_id: Mapped[int | None] = mapped_column(ForeignKey("informes.id", ondelete="SET NULL"))
    caso_id: Mapped[int | None] = mapped_column(ForeignKey("casos.id", ondelete="SET NULL"))
    modelo: Mapped[str] = mapped_column(String(80))
    ok: Mapped[bool] = mapped_column(Boolean)
    error: Mapped[str | None] = mapped_column(Text)
    ms: Mapped[int] = mapped_column(Integer)
    tokens_entrada: Mapped[int | None] = mapped_column(Integer)
    tokens_salida: Mapped[int | None] = mapped_column(Integer)
    ocultos: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")     # {"IP": 3, "USUARIO": 1…}
    sugerencia: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    # INFORME: {"claves": [...]}; CASO: campos usados y cuánto se parece lo guardado a lo propuesto (medición)
    usado: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    usado_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    cliente: Mapped[Cliente] = relationship(lazy="joined")


class Configuracion(Base):
    """Parámetros cambiados desde la pantalla. Los secretos van cifrados (ver configuracion.py)."""
    __tablename__ = "configuracion"

    clave: Mapped[str] = mapped_column(String(60), primary_key=True)
    valor: Mapped[str | None] = mapped_column(Text)
    por: Mapped[str] = mapped_column(String(120))
    en: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Conexion(Base):
    """Otras APIs registradas. La clave va cifrada."""
    __tablename__ = "conexiones"

    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(80), unique=True)
    url: Mapped[str] = mapped_column(String(500))
    autenticacion: Mapped[str] = mapped_column(String(10))
    cabecera: Mapped[str | None] = mapped_column(String(60))
    usuario: Mapped[str | None] = mapped_column(String(120))
    clave: Mapped[str | None] = mapped_column(Text)
    notas: Mapped[str | None] = mapped_column(String(500))
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    por: Mapped[str] = mapped_column(String(120))
    en: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ClaveApi(Base):
    """Claves de solo lectura para otros sistemas. Solo se guarda la huella."""
    __tablename__ = "claves_api"

    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(80))
    prefijo: Mapped[str] = mapped_column(String(12))
    huella: Mapped[str] = mapped_column(String(64), unique=True)
    permisos: Mapped[list] = mapped_column(JSONB)
    cliente_id: Mapped[int | None] = mapped_column(ForeignKey("clientes.id", ondelete="CASCADE"))  # NULL = todos
    vence_en: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revocada_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ultimo_uso: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    creada_por: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    cliente: Mapped[Cliente | None] = relationship(lazy="joined")


VISTAS_PANTALLA = ("mapa", "operacion", "pulso", "ataques", "portales", "noc", "clientes")


class Pantalla(Base):
    """Televisor del SOC: qué vistas muestra y su enlace de solo lectura (se guarda solo la huella)."""
    __tablename__ = "pantallas"
    __table_args__ = (CheckConstraint("segundos BETWEEN 10 AND 600", name="ck_pantalla_segundos"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(80))
    huella: Mapped[str] = mapped_column(String(64), unique=True)
    vistas: Mapped[list] = mapped_column(JSONB)
    segundos: Mapped[int] = mapped_column(Integer, default=25)        # cuánto dura cada vista
    # Modo visitas: el servidor no entrega nombres de clientes, SLA, tiempos ni títulos de alertas por tratar
    visitas: Mapped[bool] = mapped_column(Boolean, default=False)
    alerta_critica: Mapped[bool] = mapped_column(Boolean, default=True)
    cliente_id: Mapped[int | None] = mapped_column(ForeignKey("clientes.id", ondelete="CASCADE"))  # NULL = todos
    activa: Mapped[bool] = mapped_column(Boolean, default=True)
    ultimo_uso: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    creada_por: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    cliente: Mapped[Cliente | None] = relationship(lazy="joined")


class Aviso(Base):
    """Cola de avisos internos por correo."""
    __tablename__ = "avisos"
    __table_args__ = (CheckConstraint("estado IN ('PENDIENTE', 'ENVIADO', 'ERROR', 'DESCARTADO')", name="ck_aviso_estado"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    tipo: Mapped[str] = mapped_column(String(20))
    asunto: Mapped[str] = mapped_column(String(250))
    cuerpo: Mapped[str] = mapped_column(Text)
    para: Mapped[list] = mapped_column(JSONB, default=list)     # vacío = destinatarios configurados
    estado: Mapped[str] = mapped_column(String(12), index=True)
    intentos: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text)
    proximo: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    enviado_en: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Auditoria(Base):
    """Registro de cambios administrativos. Guarda texto y no llaves: sobrevive a lo que se elimina."""
    __tablename__ = "auditoria"

    id: Mapped[int] = mapped_column(primary_key=True)
    usuario: Mapped[str] = mapped_column(String(200))
    accion: Mapped[str] = mapped_column(String(20))
    objeto: Mapped[str] = mapped_column(String(400))
    detalle: Mapped[str | None] = mapped_column(Text)
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)


class Informe(Base):
    """Informe mensual de un cliente (un periodo según su día de corte)."""
    __tablename__ = "informes"
    __table_args__ = (
        UniqueConstraint("cliente_id", "periodo_inicio", name="uq_informe_cliente_periodo"),
        CheckConstraint("estado IN ('BORRADOR', 'FINAL')", name="ck_informe_estado"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    cliente_id: Mapped[int] = mapped_column(ForeignKey("clientes.id"), index=True)
    periodo_inicio: Mapped[date] = mapped_column(Date)
    periodo_fin: Mapped[date] = mapped_column(Date)
    estado: Mapped[str] = mapped_column(String(10), default="BORRADOR")
    eps_promedio: Mapped[float | None] = mapped_column(Float)
    fuentes_integradas: Mapped[int | None] = mapped_column(Integer)
    boletines_enviados: Mapped[int | None] = mapped_column(Integer)
    # Anexos de FortiSIEM ya agregados: países, puertos, ataques IPS, fuentes
    anexos: Mapped[dict] = mapped_column(JSONB, default=dict)
    archivos: Mapped[list] = mapped_column(JSONB, default=list)       # archivos cargados (nombre, tipos, fecha)
    boletines: Mapped[list] = mapped_column(JSONB, default=list)      # boletines de inteligencia del periodo
    textos: Mapped[dict] = mapped_column(JSONB, default=dict)         # textos editables del informe
    # Tablero de actividades: [{frente, actividad, responsable WX|CLIENTE|AMBOS, avance 0-100, compromiso}]
    actividades: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    metricas: Mapped[dict | None] = mapped_column(JSONB)              # foto de las métricas al marcarlo FINAL
    creado_por: Mapped[str] = mapped_column(String(120))
    creado_en: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actualizado_en: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    cliente: Mapped[Cliente] = relationship(lazy="joined")
    imagenes: Mapped[list["ImagenInforme"]] = relationship(order_by="ImagenInforme.id", cascade="all, delete-orphan")
