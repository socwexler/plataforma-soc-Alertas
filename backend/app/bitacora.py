"""Bitácora Excel de respaldo (decisión del usuario, 2026-12-07): un archivo por mes con el formato de la bitácora del SOC
(hoja BITACORA, encabezado en la fila 5), que se mantiene al día y se envía a SharePoint, a la carpeta del respaldo.

- El mes es el de `fecha_bitacora` (el día con que el caso cuenta), mes calendario. Casos sin esa fecha no van.
- BITACORA: casos SOC vigentes; BITACORA NOC: casos NOC vigentes; ANULADOS: los anulados con su motivo.
- Se puede volver a importar con «Importar bitácora» (las columnas son las que reconoce `importacion.COLUMNAS`).
- Cada ciclo revisa qué meses cambiaron (firma rápida en memoria) y solo envía un mes si cambió lo que se ve en la
  bitácora (`huella` del contenido, guardada en `bitacora_respaldo`): la sincronización de GLPI no reenvía nada.
- Nunca borra: si el archivo del mes ya existe, se reemplaza y SharePoint (o OneDrive) guarda la versión anterior.
"""
import hashlib
import io
import json
import logging
import threading
from datetime import date, datetime, time, timezone, timedelta
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from sqlalchemy import Date, cast, func, select
from sqlalchemy.orm import Session, selectinload

from . import sharepoint
from .config import settings
from .db import SessionLocal
from .models import BitacoraRespaldo, Caso, Seguimiento

log = logging.getLogger("uvicorn.error")

ENCABEZADOS = ["#", "Numero de reporte", "Cliente", "Fecha", "Analista", "Alerta detectada", "Criticidad", "Tecnica", "Tactica",
               "Resumen ejecutivo", "Análisis de seguridad", "Acciones de seguridad recomendadas", "Geolocalización", "Reporting IP",
               "Log del evento", "Hora evento en SIEM", "Hora reporte evento a cliente", "Estado", "Acciones ejecutadas por cliente",
               "Comentario N2"]
ANCHOS = [6, 14, 34, 12, 24, 40, 11, 24, 24, 50, 50, 50, 20, 18, 50, 12, 12, 22, 40, 40]
ENC_ANULADOS = ["Numero de reporte", "Servicio", "Cliente", "Fecha", "Alerta detectada", "Anulado el", "Anulado por", "Motivo"]
ESTADOS = {"SIN_RETRO": "SIN RETROALIMENTACIÓN", "CON_RETRO": "CON RETROALIMENTACIÓN", "CERRADO": "CERRADO"}   # como en la bitácora
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
MAX_CELDA = 32767   # límite de Excel por celda
FILA_ENCABEZADO = 5

_candado = threading.Lock()
_firmas: dict[date, str] = {}          # firma rápida de cada mes en el último ciclo (se pierde al reiniciar: se recalcula)
_estado: dict = {"ultima": None, "resultado": None, "error": None}


def _zona() -> ZoneInfo:
    return ZoneInfo(settings.zona_horaria)


def nombre_archivo(mes: date) -> str:
    return f"BITACORA_{mes.year}-{mes.month:02d}.xlsx"


def _siguiente(mes: date) -> date:
    return date(mes.year + (mes.month == 12), mes.month % 12 + 1, 1)


def _mes(texto: str) -> date:
    """'2026-12' -> date(2026, 12, 1)."""
    try:
        a, m = texto.split("-")
        return date(int(a), int(m), 1)
    except (ValueError, TypeError) as e:
        raise ValueError("Mes no válido: use AAAA-MM") from e


# ------------------------------------------------------------------ contenido
def _texto(v):
    """Texto seguro para una celda: sin caracteres de control y dentro del límite de Excel."""
    if not isinstance(v, str):
        return v
    v = ILLEGAL_CHARACTERS_RE.sub("", v)
    return v if len(v) <= MAX_CELDA else v[:MAX_CELDA - 20] + " …[recortado]"


def _hora(dt: datetime | None) -> time | None:
    return dt.astimezone(_zona()).time().replace(microsecond=0, tzinfo=None) if dt else None


def _comentarios(c: Caso) -> str | None:
    t = [f"{s.autor_nombre}: {s.comentario}" for s in c.seguimientos if s.tipo == "comentario" and s.comentario]
    return "\n".join(t) or None


def _fila(c: Caso) -> list:
    tactica = c.tactica_original or (c.tactica.nombre if c.tactica else None)
    return [c.numero, f"{c.cliente.codigo} - {c.cliente.nombre}", c.fecha_bitacora, c.analista.nombre if c.analista else None,
            c.alerta, c.criticidad, c.tecnica, tactica, c.resumen_ejecutivo, c.analisis, c.acciones_recomendadas,
            c.geolocalizacion, c.reporting_ip, c.log_evento, _hora(c.fecha_evento), _hora(c.fecha_reporte),
            ESTADOS.get(c.estado, c.estado), c.acciones_cliente, _comentarios(c)]


def _anulado(c: Caso) -> list:
    return [c.numero, c.servicio, f"{c.cliente.codigo} - {c.cliente.nombre}", c.fecha_bitacora, c.alerta,
            c.anulado_en.astimezone(_zona()).replace(tzinfo=None, microsecond=0) if c.anulado_en else None,
            c.anulado_por, c.anulado_motivo]


def contenido(db: Session, mes: date) -> dict:
    """Filas del mes por hoja: {"BITACORA": [...], "BITACORA NOC": [...], "ANULADOS": [...]} (sin el #)."""
    casos = db.scalars(select(Caso).where(Caso.fecha_bitacora >= mes, Caso.fecha_bitacora < _siguiente(mes))
                       .options(selectinload(Caso.seguimientos))
                       .order_by(Caso.fecha_bitacora, Caso.fecha_reporte.asc().nulls_last(), Caso.id)).all()
    return {"BITACORA": [_fila(c) for c in casos if c.anulado_en is None and c.servicio == "SOC"],
            "BITACORA NOC": [_fila(c) for c in casos if c.anulado_en is None and c.servicio == "NOC"],
            "ANULADOS": [_anulado(c) for c in casos if c.anulado_en is not None]}


def huella(hojas: dict) -> str:
    return hashlib.sha256(json.dumps(hojas, default=str, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def _poner(ws, fila: int, col: int, v):
    c = ws.cell(fila, col, _texto(v))
    if isinstance(v, str):
        c.data_type = "s"     # nunca fórmula, aunque el texto empiece por = + - @ (p. ej. un log)
    elif isinstance(v, datetime):
        c.number_format = "dd/mm/yyyy hh:mm"
    elif isinstance(v, date):
        c.number_format = "dd/mm/yyyy"
    elif isinstance(v, time):
        c.number_format = "hh:mm:ss"
    return c


def _hoja(ws, titulo: str, mes: date, encabezados: list[str], filas: list[list], numerar: bool, anchos=None):
    ahora = datetime.now(_zona()).strftime("%d/%m/%Y %H:%M")
    ws.cell(1, 1, titulo).font = Font(bold=True, size=14)
    ws.cell(2, 1, f"Mes: {MESES[mes.month - 1]} de {mes.year} · generada por la plataforma el {ahora} (hora de Colombia)")
    ws.cell(3, 1, "Respaldo automático: se reemplaza al cambiar los casos. Los cambios hechos aquí no vuelven a la plataforma.")
    relleno = PatternFill("solid", fgColor="1F2937")
    for j, e in enumerate(encabezados, start=1):
        c = ws.cell(FILA_ENCABEZADO, j, e)
        c.font, c.fill = Font(bold=True, color="FFFFFF"), relleno
        c.alignment = Alignment(vertical="center", wrap_text=True)
    for i, f in enumerate(filas, start=1):
        valores = [i, *f] if numerar else f
        for j, v in enumerate(valores, start=1):
            _poner(ws, FILA_ENCABEZADO + i, j, v)
    for j, a in enumerate(anchos or [], start=1):
        ws.column_dimensions[ws.cell(FILA_ENCABEZADO, j).column_letter].width = a
    ws.freeze_panes = ws.cell(FILA_ENCABEZADO + 1, 3 if numerar else 2)
    ws.auto_filter.ref = f"A{FILA_ENCABEZADO}:{ws.cell(FILA_ENCABEZADO, len(encabezados)).column_letter}{FILA_ENCABEZADO + max(len(filas), 1)}"


def libro(hojas: dict, mes: date) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "BITACORA"
    _hoja(ws, "Bitácora SOC · respaldo de la plataforma", mes, ENCABEZADOS, hojas["BITACORA"], True, ANCHOS)
    if hojas["BITACORA NOC"]:
        _hoja(wb.create_sheet("BITACORA NOC"), "Bitácora NOC · respaldo de la plataforma", mes, ENCABEZADOS,
              hojas["BITACORA NOC"], True, ANCHOS)
    if hojas["ANULADOS"]:
        _hoja(wb.create_sheet("ANULADOS"), "Casos anulados (no cuentan en informes ni tablero)", mes, ENC_ANULADOS,
              hojas["ANULADOS"], False, [14, 9, 34, 12, 40, 17, 24, 50])
    salida = io.BytesIO()
    wb.save(salida)
    return salida.getvalue()


def generar(db: Session, mes: date) -> tuple[bytes, int]:
    """(archivo .xlsx, número de casos) del mes, para descargar."""
    hojas = contenido(db, mes)
    return libro(hojas, mes), sum(len(v) for v in hojas.values())


# ------------------------------------------------------------------ envío
def _mes_sql():
    return cast(func.date_trunc("month", Caso.fecha_bitacora), Date)


def _firmas_rapidas(db: Session) -> dict[date, str]:
    """Por mes: cantidad, última modificación de un caso y último comentario. Barato; solo dice qué mes revisar."""
    mes = _mes_sql()
    casos = db.execute(select(mes, func.count(), func.max(Caso.actualizado_en)).where(Caso.fecha_bitacora.is_not(None))
                       .group_by(mes)).all()
    coment = dict(db.execute(select(mes, func.max(Seguimiento.id)).join(Caso, Caso.id == Seguimiento.caso_id)
                             .where(Caso.fecha_bitacora.is_not(None), Seguimiento.tipo == "comentario").group_by(mes)).all())
    return {m: f"{n}|{u.isoformat() if u else ''}|{coment.get(m) or 0}" for m, n, u in casos}


def activo() -> bool:
    return sharepoint.activo() and settings.bitacora_respaldo_minutos > 0


def _carpeta() -> list[str]:
    partes = sharepoint._partes(settings.sharepoint_carpeta_bitacora)
    if not partes:
        raise sharepoint.ErrorSP("Falta la carpeta de la bitácora de respaldo (Configuración → SharePoint)")
    return partes


def respaldar(forzar: bool = False) -> dict:
    """Envía los meses que cambiaron (o todos con `forzar`). Si otro envío está en curso, no hace nada."""
    if not _candado.acquire(blocking=False):
        return {"en_curso": True}
    try:
        return _respaldar(forzar)
    finally:
        _candado.release()


def _respaldar(forzar: bool) -> dict:
    enviados, errores, revisados = [], [], 0
    with SessionLocal() as db:
        try:
            firmas = _firmas_rapidas(db)
            guardados = {r.mes: r for r in db.scalars(select(BitacoraRespaldo))}
            pendientes = [m for m in sorted(firmas)
                          if forzar or _firmas.get(m) != firmas[m] or m not in guardados or guardados[m].error]
            if not pendientes:
                _estado.update(ultima=datetime.now(timezone.utc), error=None)
                return {"enviados": [], "errores": [], "revisados": 0}
            partes = _carpeta()
            with sharepoint.abrir() as f:
                carpeta_lista = False
                for m in pendientes:
                    revisados += 1
                    hojas = contenido(db, m)
                    h = huella(hojas)
                    r = guardados.get(m) or BitacoraRespaldo(mes=m)
                    if not forzar and r.huella == h and not r.error and r.enviado_en:
                        _firmas[m] = firmas[m]      # cambió algo que no se ve en la bitácora (p. ej. la sincronización de GLPI)
                        continue
                    r.intento_en = datetime.now(timezone.utc)
                    try:
                        if not carpeta_lista:
                            for i, p in enumerate(partes):
                                f.crear_carpeta(partes[:i], p)
                            carpeta_lista = True
                        r.ruta = f.escribir(partes, nombre_archivo(m), libro(hojas, m))
                        r.huella, r.casos, r.enviado_en, r.error = h, sum(len(v) for v in hojas.values()), r.intento_en, None
                        _firmas[m] = firmas[m]
                        enviados.append(nombre_archivo(m))
                    except sharepoint.ErrorSP as e:
                        r.error = str(e)
                        errores.append(f"{nombre_archivo(m)}: {e}")
                    db.add(r)
                    db.commit()
            _estado.update(ultima=datetime.now(timezone.utc), error="; ".join(errores) or None,
                           resultado={"enviados": enviados, "revisados": revisados})
        except sharepoint.ErrorSP as e:      # no se pudo conectar: se reintenta en el próximo ciclo
            db.rollback()
            _estado.update(ultima=datetime.now(timezone.utc), error=str(e))
            errores.append(str(e))
            log.warning("Bitácora de respaldo: %s", e)
    return {"enviados": enviados, "errores": errores, "revisados": revisados}


def estado(db: Session) -> dict:
    mes = _mes_sql()
    meses = dict(db.execute(select(mes, func.count()).where(Caso.fecha_bitacora.is_not(None)).group_by(mes)).all())
    guardados = {r.mes: r for r in db.scalars(select(BitacoraRespaldo))}
    lista = []
    for d, n in sorted(meses.items(), reverse=True):
        r = guardados.get(d)
        lista.append({"mes": f"{d.year}-{d.month:02d}", "archivo": nombre_archivo(d), "casos": n,
                      "enviado_en": r.enviado_en if r else None, "ruta": r.ruta if r else None, "error": r.error if r else None,
                      "intento_en": r.intento_en if r else None})
    return {"activo": activo(), "sharepoint": sharepoint.activo(), "minutos": settings.bitacora_respaldo_minutos,
            "carpeta": settings.sharepoint_carpeta_bitacora, "ultima": _estado["ultima"], "error": _estado["error"],
            "meses": lista}


def iniciar(parar: threading.Event):
    """Revisa cada `bitacora_respaldo_minutos` (puede cambiar desde la pantalla; 0 = no envía)."""
    def ciclo():
        ultima = datetime.now(timezone.utc)   # el primero, pasado el intervalo (o al activar SharePoint, si ya pasó)
        while not parar.wait(20):
            ahora = datetime.now(timezone.utc)
            if activo() and (ahora - ultima >= timedelta(minutes=settings.bitacora_respaldo_minutos)):
                ultima = ahora
                try:
                    respaldar()
                except Exception as e:  # noqa: BLE001 - el hilo no debe morir; se reintenta en el próximo ciclo
                    _estado.update(ultima=ahora, error=str(e))
                    log.exception("Bitácora de respaldo")

    hilo = threading.Thread(target=ciclo, name="bitacora-respaldo", daemon=True)
    hilo.start()
    return hilo
