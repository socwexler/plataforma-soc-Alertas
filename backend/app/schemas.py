import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Rol = Literal["N1", "N2", "N3", "ESPECIALISTA", "LIDER", "CISO", "ADMIN"]
Nivel = Literal["N1", "N2", "N3", "ESPECIALISTA", "FABRICA"]
Revision = Literal["PENDIENTE", "REVISADO", "OBSERVADO"]
Servicio = Literal["SOC", "NOC"]
Criticidad = Literal["Crítica", "Alta", "Media", "Baja"]
Estado = Literal["SIN_RETRO", "CON_RETRO", "CERRADO"]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Usuarios ----------
class UsuarioOut(ORM):
    id: int
    usuario: str
    nombre: str
    email: str | None
    rol: Rol
    activo: bool
    puede_ingresar: bool = False
    permisos: list[str] = []
    uso: str | None = None   # historial que impide eliminarlo


class UsuarioIn(BaseModel):
    usuario: str = Field(min_length=3, max_length=60)
    nombre: str = Field(min_length=3, max_length=120)
    email: str | None = None
    rol: Rol = "N1"
    activo: bool = True
    password: str | None = Field(default=None, min_length=8)


class EstadoIn(BaseModel):
    activo: bool


class CambioClave(BaseModel):
    actual: str
    nueva: str = Field(min_length=8)


# ---------- Clientes ----------
FuenteSiem = Literal["FORTISIEM", "WAZUH", "SECURONIX"]


class ClienteIn(BaseModel):
    codigo: str = Field(min_length=2, max_length=20)
    nombre: str = Field(min_length=2, max_length=200)
    servicio_soc: bool = True
    servicio_noc: bool = False
    dia_corte: int = Field(default=1, ge=1, le=28)
    eps_contratados: int | None = None
    fuentes_licencia: int | None = None
    glpi_entidad_id: int | None = None
    fuente_siem: FuenteSiem = "FORTISIEM"
    ia_activa: bool = False
    sharepoint_carpeta: str | None = Field(default=None, max_length=80, pattern=r"^[^/\\:*?\"<>|\x00-\x1f]*$")
    zabbix_grupo: str | None = Field(default=None, max_length=200)
    activo: bool = True

    @field_validator("sharepoint_carpeta")
    @classmethod
    def _carpeta(cls, v):
        v = (v or "").strip()
        if v in (".", ".."):
            raise ValueError("Nombre de carpeta no válido")
        return v or None

    @field_validator("zabbix_grupo")
    @classmethod
    def _grupo(cls, v):
        v = " ".join((v or "").split())
        if any(ord(c) < 32 for c in v):
            raise ValueError("Nombre de grupo no válido")
        return v or None


class ClienteOut(ClienteIn, ORM):
    id: int
    total_correos: int = 0
    tiene_logo: bool = False
    logo_claro: bool | None = None
    uso: str | None = None
    contrato: dict | None = None      # resumen; solo para quien tiene contratos.ver
    zabbix_portales_elegidos: int | None = None   # None = todos los portales del grupo


class PortalZabbixIn(BaseModel):
    id: str = Field(pattern=r"^\d{1,20}$")                    # triggerid
    disparador: str = Field(min_length=1, max_length=500)     # por si el disparador se vuelve a crear con otro id
    nombre: str | None = Field(default=None, max_length=150)  # como sale en el informe; vacío = el que sale del disparador

    @field_validator("disparador", "nombre", mode="before")
    @classmethod
    def _texto(cls, v):
        if not isinstance(v, str):
            return v
        v = " ".join(v.split())
        if any(ord(c) < 32 for c in v):
            raise ValueError("Texto no válido")
        return v or None


class PortalesZabbixIn(BaseModel):
    portales: list[PortalZabbixIn] | None = Field(default=None, max_length=2000)   # None = todos los del grupo


_CORREO = re.compile(r"^[a-z0-9][a-z0-9._%+'-]*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$")
TipoDocContrato = Literal["CONTRATO", "OTROSI", "PRORROGA", "ACTA", "OTRO"]


class ContratoIn(BaseModel):
    numero: str | None = Field(default=None, max_length=60)
    inicio: date | None = None
    fin: date | None = None
    pmo_nombre: str | None = Field(default=None, max_length=120)
    pmo_correo: str | None = Field(default=None, max_length=160)
    pmo_telefono: str | None = Field(default=None, max_length=40)

    @field_validator("numero", "pmo_nombre", "pmo_correo", "pmo_telefono", mode="before")
    @classmethod
    def _vacio(cls, v):
        v = " ".join(str(v).split()) if v is not None else ""
        if any(ord(ch) < 32 for ch in v):
            raise ValueError("Texto no válido")
        return v or None

    @field_validator("pmo_correo")
    @classmethod
    def _correo(cls, v):
        if v is not None and not _CORREO.match(v := v.lower()):
            raise ValueError("Correo del PMO no válido")
        return v

    @field_validator("pmo_telefono")
    @classmethod
    def _telefono(cls, v):
        if v is not None and not re.fullmatch(r"[0-9+()\-. ]{5,40}|[0-9+()\-. ]{5,30} (ext|Ext|EXT)\.? ?[0-9]{1,6}", v):
            raise ValueError("Teléfono del PMO no válido: solo números, espacios, + ( ) - y extensión")
        return v

    @model_validator(mode="after")
    def _fechas(self):
        if self.inicio and self.fin and self.fin < self.inicio:
            raise ValueError("La fecha de finalización es anterior a la de inicio")
        return self


class DocumentoContratoOut(ORM):
    id: int
    tipo: TipoDocContrato
    nombre: str
    descripcion: str | None
    fecha: date | None
    mime: str
    tamano: int
    subido_por: str
    creado_en: datetime


class ContratoOut(ContratoIn):
    estado: str | None = None         # por_iniciar | vigente | por_vencer | vencido (None sin fecha de fin)
    dias: int | None = None           # días hasta la finalización (negativo: vencido)
    aviso_dias: int
    documentos: list[DocumentoContratoOut] = []


class CorreosIn(BaseModel):
    """Texto tal como se pega: separado por ; , o saltos de línea, con o sin nombre."""
    para: str = Field(default="", max_length=20000)
    cc: str = Field(default="", max_length=20000)
    dominios: str = Field(default="", max_length=2000)


class ClienteMini(ORM):
    id: int
    codigo: str
    nombre: str


# ---------- Catálogos ----------
class TacticaOut(ORM):
    id: str
    nombre: str
    nombre_en: str


class CasoUsoIn(BaseModel):
    nombre: str = Field(min_length=3, max_length=300)
    servicio: Servicio = "SOC"
    criticidad: Criticidad | None = None
    es_auditoria: bool = False
    tecnica: str | None = None
    tecnica_id: str | None = None
    tactica_id: str | None = None
    tecnologia: str | None = None
    funcionalidad: str | None = None
    resumen_ejecutivo: str | None = None
    acciones_recomendadas: str | None = None
    guia_analisis: str | None = None
    observaciones: str | None = None
    activo: bool = True


class CasoUsoOut(CasoUsoIn, ORM):
    id: int
    origen: str
    tactica: TacticaOut | None
    actualizado_en: datetime
    total_casos: int = 0


class CasoUsoMini(ORM):
    id: int
    nombre: str
    servicio: Servicio
    criticidad: str | None
    tactica_id: str | None
    tiene_plantilla: bool = False


# ---------- Casos ----------
class CasoIn(BaseModel):
    servicio: Servicio = "SOC"
    cliente_id: int
    caso_uso_id: int | None = None
    alerta: str = Field(min_length=3, max_length=300)
    criticidad: Criticidad
    tecnica: str | None = None
    tactica_id: str | None = None
    resumen_ejecutivo: str | None = None
    analisis: str | None = None
    acciones_recomendadas: str | None = None
    geolocalizacion: str | None = None
    reporting_ip: str | None = None
    log_evento: str | None = None
    fecha_evento: datetime
    fecha_reporte: datetime | None = None  # al crear se ignora (hora del servidor); al editar solo la corrige un revisor
    estado: Estado = "SIN_RETRO"
    acciones_cliente: str | None = None
    glpi_ticket_id: int | None = None


class UsuarioMini(ORM):
    id: int
    nombre: str


class SeguimientoIn(BaseModel):
    comentario: str = Field(min_length=1)
    tipo: Literal["comentario", "cliente"] = "comentario"
    publicar_glpi: bool = False


NivelCalidad = Literal["CONFORME", "ACOMPANAMIENTO", "MEJORA", "NO_CONFORMIDAD"]
MotivoCalidad = Literal["CRITICIDAD", "ANALISIS", "EVIDENCIA", "TIEMPO", "CLIENTE", "REDACCION", "PROCEDIMIENTO", "OTRO"]


class RevisionIn(BaseModel):
    """resultado: qué pasa con el caso (OBSERVADO = devuelto para corregir); evaluacion: calidad del reporte del N1."""
    resultado: Literal["REVISADO", "OBSERVADO"]
    evaluacion: NivelCalidad | None = None      # sin ella, REVISADO es CONFORME; para devolver es obligatoria
    motivo: MotivoCalidad | None = None
    observacion: str | None = Field(None, max_length=3000)


class EvaluacionOut(ORM):
    id: int
    nivel: NivelCalidad
    motivo: MotivoCalidad | None
    comentario: str | None
    devuelto: bool
    evaluador_id: int | None
    evaluador_nombre: str
    creado_en: datetime
    vista_en: datetime | None
    retirada_en: datetime | None
    retirada_por: str | None
    retirada_motivo: str | None


class AdjuntoOut(ORM):
    id: int
    nombre: str
    tipo: Literal["EVIDENCIA", "ADJUNTO", "GESTION"]
    mime: str
    tamano: int
    incluir: bool
    descripcion: str | None = None
    glpi_documento_id: int | None = None
    seguimiento_id: int | None
    subido_por: str
    creado_en: datetime


class AdjuntoIn(BaseModel):
    incluir: bool | None = None
    descripcion: str | None = Field(None, max_length=300)


class MotivoIn(BaseModel):
    motivo: str

    @field_validator("motivo")
    @classmethod
    def _limpiar(cls, v: str) -> str:
        v = v.strip()
        if not 10 <= len(v) <= 500:
            raise ValueError("escriba entre 10 y 500 caracteres")
        return v


class SeguimientoOut(ORM):
    id: int
    autor_nombre: str
    tipo: str
    comentario: str
    creado_en: datetime
    glpi_error: str | None = None


class CasoListaOut(ORM):
    id: int
    numero: str
    servicio: Servicio
    cliente: ClienteMini
    analista: UsuarioMini | None
    alerta: str
    criticidad: str | None
    tactica: TacticaOut | None
    fecha_evento: datetime | None
    fecha_reporte: datetime | None
    minutos_respuesta: int | None
    sla_minutos: int
    dentro_sla: bool | None
    estado: Estado
    glpi_ticket_id: int | None
    glpi_estado: int | None = None
    revision: Revision | None = None
    anulado_en: datetime | None = None


class CasoOut(CasoListaOut):
    cliente_id: int   # el formulario de edición lo necesita para mostrar el cliente elegido
    caso_uso_id: int | None
    tecnica: str | None
    tactica_id: str | None
    tactica_original: str | None
    resumen_ejecutivo: str | None
    analisis: str | None
    acciones_recomendadas: str | None
    geolocalizacion: str | None
    reporting_ip: str | None
    log_evento: str | None
    acciones_cliente: str | None
    revisado_por: str | None
    revisado_en: datetime | None
    evaluable: bool   # admite evaluación de calidad
    anulado_por: str | None
    anulado_motivo: str | None
    origen: str
    creado_en: datetime
    glpi_error: str | None
    glpi_sincronizado_en: datetime | None
    actualizado_en: datetime
    seguimientos: list[SeguimientoOut]
    adjuntos: list[AdjuntoOut] = []


class Pagina(BaseModel):
    total: int
    items: list


class PaginaCasos(Pagina):
    items: list[CasoListaOut]


class PaginaCasosUso(Pagina):
    items: list[CasoUsoOut]


# ---------- Alertas por tratar (tickets del SIEM en GLPI) ----------
class AlertaOut(ORM):
    id: int
    glpi_ticket_id: int
    glpi_estado: int | None
    glpi_entidad_id: int | None
    cliente_id: int | None
    cliente: ClienteMini | None
    titulo: str
    criticidad: str | None
    fecha_alerta: datetime
    estado: Literal["POR_REPORTAR", "EN_GESTION", "REPORTADA", "CERRADA_GLPI"]
    analista: UsuarioMini | None
    tomada_en: datetime | None
    caso_id: int | None
    caso_numero: str | None
    reportada_en: datetime | None
    cerrada_en: datetime | None
    sla_minutos: int
    minutos: int | None = None      # en espera (pendientes) o hasta el reporte (reportadas)


class PaseIn(BaseModel):
    """Pasar un escalamiento a otro nivel (los permitidos salen de la matriz)."""
    nivel: Nivel = "N2"
    motivo: str = Field(min_length=10, max_length=8000)
    para_id: int | None = None                                # dirigido a una persona de ese nivel (opcional)
    fabrica: str | None = Field(None, max_length=120)         # solo para la fábrica: fabricante o proveedor…
    fabrica_caso: str | None = Field(None, max_length=80)     # …y el número del caso que se abrió con él

    @field_validator("motivo", "fabrica", "fabrica_caso", "solicitud", mode="before", check_fields=False)
    @classmethod
    def _limpio(cls, v):
        return v.strip() if isinstance(v, str) else v


TipoSolicitud = Literal["Solicitud del cliente", "Falla de una herramienta", "Ajuste o configuración", "Accesos y permisos", "Consulta técnica", "Otra solicitud"]


class SolicitudIn(BaseModel):
    """Lo que no viene de una alerta reportada. Sin cliente es interna."""
    tipo: TipoSolicitud
    cliente_id: int | None = None


class EscalamientoIn(PaseIn):
    """De una alerta (caso_id) o una solicitud (tipo y asunto), nunca las dos."""
    caso_id: int | None = None
    tipo: TipoSolicitud | None = None
    asunto: str | None = Field(None, max_length=300)
    cliente_id: int | None = None          # solo en las solicitudes: en una alerta es el de ella
    prioridad: Criticidad | None = None    # vacía: la criticidad de la alerta
    solicitud: str | None = Field(None, max_length=8000)    # lo que pidió el cliente, si aplica

    @model_validator(mode="after")
    def _origen(self):
        self.asunto = " ".join((self.asunto or "").split()) or None
        if self.caso_id:
            if self.tipo or self.asunto or self.cliente_id:
                raise ValueError("Con una alerta no se indican el tipo, el asunto ni el cliente: son los de ella")
        elif not self.tipo:
            raise ValueError("Indique la alerta reportada o el tipo de solicitud")
        elif len(self.asunto or "") < 5:
            raise ValueError("Escriba el asunto de la solicitud (mínimo 5 caracteres)")
        return self


class FabricaIn(BaseModel):
    texto: str | None = Field(None, max_length=8000)          # lo que respondió la fábrica: vuelve a Especialistas
    caso: str | None = Field(None, max_length=80)             # número del caso abierto con ella

    @field_validator("texto", "caso", mode="before")
    @classmethod
    def _limpio(cls, v):
        return (v.strip() or None) if isinstance(v, str) else v


class TextoIn(BaseModel):
    texto: str = Field(min_length=3, max_length=8000)

    @field_validator("texto", mode="before")
    @classmethod
    def _limpio(cls, v):
        return v.strip() if isinstance(v, str) else v


class RespuestaIn(BaseModel):
    texto: str = Field(max_length=20000)                    # vacío: vuelve al texto propuesto
    solicitud: str | None = Field(None, max_length=8000)    # solo se cambia si se envía

    @field_validator("texto", "solicitud", mode="before")
    @classmethod
    def _limpio(cls, v):
        return v.strip() if isinstance(v, str) else v


class EnlaceIn(BaseModel):
    numero: str = Field(min_length=3, max_length=30)


class EscalamientoOut(ORM):
    id: int
    numero: str
    caso_id: int | None
    caso_numero: str | None
    tipo: str | None = None     # solicitud que no viene de una alerta
    cliente: ClienteMini | None
    sin_enlace: str | None
    titulo: str
    prioridad: str
    estado: Literal["PENDIENTE", "EN_ATENCION", "DEVUELTO", "RESUELTO"]
    origen: str
    creador_id: int | None
    creador_nombre: str
    atiende_id: int | None
    atiende_nombre: str | None
    creado_en: datetime
    tomado_en: datetime | None
    resuelto_en: datetime | None
    glpi_ticket_id: int | None
    glpi_estado: int | None
    glpi_error: str | None
    reabierto_en: datetime | None = None
    reaperturas: int = 0
    nivel: Nivel
    nivel_en: datetime
    escala_id: int | None
    escala_nombre: str
    escala_nivel: str
    para_id: int | None
    para_nombre: str | None
    fabrica: str | None
    fabrica_caso: str | None
    gestiona: bool = False      # quien consulta puede tomarlo, resolverlo o pasarlo
    novedad: str | None = None  # lo que esa persona no ha leído
    minutos_tomar: int = 0      # desde que llegó al nivel hasta que lo tomaron (o lo que lleva esperando)
    minutos_total: int = 0      # hasta que se resolvió (o lo que lleva abierto)


class EscalamientoNotaOut(ORM):
    id: int
    autor_nombre: str
    tipo: str
    texto: str
    por_publicar: bool
    de: str | None
    a: str | None
    creado_en: datetime


class EscalamientoAdjuntoOut(ORM):
    id: int
    nombre: str
    tipo: Literal["EVIDENCIA", "ADJUNTO", "GESTION"]
    mime: str
    tamano: int
    incluir: bool
    descripcion: str | None
    glpi_documento_id: int | None
    subido_por_id: int | None
    subido_por: str
    creado_en: datetime


class EscalamientoDetalle(EscalamientoOut):
    destinos: list[str] = []    # a qué niveles lo puede pasar quien consulta
    motivo: str
    conclusion: str | None
    solicitud: str | None
    adjuntos: list[EscalamientoAdjuntoOut]
    notas: list[EscalamientoNotaOut]


class AlertaDetalle(AlertaOut):
    contenido: str | None
