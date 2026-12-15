"""Envío masivo a GLPI: crea el ticket de todos los casos que no lo tienen (pedido del usuario, 2026-12-15; solo el administrador).

Corre en un hilo, de a un caso, del más antiguo al más reciente. Se puede detener y volver a empezar: solo toma los casos
vigentes sin ticket, y lo que quedó a medias se busca en GLPI antes de crearlo. Los tickets no se borran desde la plataforma.
"""
import logging
import threading
from datetime import date, datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import avisos, glpi
from .auditoria import registrar
from .config import settings
from .db import SessionLocal
from .models import VIGENTE, Caso, Cliente, Usuario

log = logging.getLogger("uvicorn.error")
MAX_SEGUIDOS = 5      # fallas seguidas con las que se detiene: GLPI no está respondiendo

_candado = threading.Lock()
_parar = threading.Event()
_tarea: dict = {"activo": False}


def _filtro(cliente_id: int | None, desde: date | None, hasta: date | None) -> list:
    f = [VIGENTE, Caso.glpi_ticket_id.is_(None)]
    if cliente_id:
        f.append(Caso.cliente_id == cliente_id)
    if desde:
        f.append(Caso.fecha_bitacora >= desde)
    if hasta:
        f.append(Caso.fecha_bitacora <= hasta)
    return f


def estado() -> dict:
    return {**_tarea, "fallas": list(_tarea.get("fallas", []))}


def resumen(db: Session, cliente_id: int | None, desde: date | None, hasta: date | None) -> dict:
    """Qué se enviaría con ese alcance y qué no se puede (clientes sin entidad de GLPI)."""
    f = _filtro(cliente_id, desde, hasta)
    por_estado = dict(db.execute(select(Caso.estado, func.count()).join(Cliente, Cliente.id == Caso.cliente_id)
                                 .where(*f, Cliente.glpi_entidad_id.is_not(None)).group_by(Caso.estado)).all())
    sin = db.execute(select(Cliente.codigo, func.count()).join(Caso, Caso.cliente_id == Cliente.id)
                     .where(*f, Cliente.glpi_entidad_id.is_(None)).group_by(Cliente.codigo).order_by(Cliente.codigo)).all()
    return {"glpi_activo": settings.glpi_activo, "pendientes": sum(por_estado.values()), "por_estado": por_estado,
            "sin_entidad": [{"codigo": c, "casos": n} for c, n in sin], "tarea": estado()}


def iniciar(db: Session, yo: Usuario, cliente_id: int | None, desde: date | None, hasta: date | None,
            limite: int | None, notificar: bool) -> dict:
    if not settings.glpi_activo:
        raise glpi.ErrorGLPI("La integración con GLPI no está configurada (Configuración → GLPI)")
    if not _candado.acquire(blocking=False):
        raise glpi.ErrorGLPI("Ya hay un envío a GLPI en curso")
    try:
        ids = list(db.scalars(select(Caso.id).join(Cliente, Cliente.id == Caso.cliente_id)
                              .where(*_filtro(cliente_id, desde, hasta), Cliente.glpi_entidad_id.is_not(None))
                              .order_by(Caso.fecha_bitacora.asc().nulls_last(), Caso.id).limit(limite)))
        if not ids:
            raise glpi.ErrorGLPI("No hay casos sin ticket para enviar")
        with glpi.ClienteGLPI() as g:      # si GLPI no responde o rechaza el usuario, se dice de una vez
            g.sesion()
        cl = db.get(Cliente, cliente_id) if cliente_id else None
        alcance = ", ".join(filter(None, [cl.codigo if cl else "todos los clientes", desde and f"desde {desde}", hasta and f"hasta {hasta}",
                                          "con correos de GLPI" if notificar else "sin correos de GLPI"]))
        registrar(db, yo, "enviar", "casos a GLPI (masivo)", f"inicio: {len(ids)} casos; {alcance}")
        db.commit()
        _parar.clear()
        _tarea.clear()
        _tarea.update(activo=True, total=len(ids), creados=0, con_novedad=0, errores=0, omitidos=0, fallas=[], por=yo.nombre,
                      inicio=datetime.now(timezone.utc), fin=None, resultado=None)
        threading.Thread(target=_correr, args=(ids, yo.id, notificar), name="glpi-masivo", daemon=True).start()
    except BaseException:
        _tarea["activo"] = False
        _candado.release()
        raise
    return estado()


def detener():
    _parar.set()


def _falla(numero: str, texto: str):
    _tarea["fallas"] = [*_tarea["fallas"], {"caso": numero, "error": texto[:300]}][-20:]


def _uno(g: glpi.ClienteGLPI, cid: int, yo_id: int):
    with SessionLocal() as db:
        caso = db.get(Caso, cid)
        if not caso or caso.glpi_ticket_id or caso.anulado_en:   # cambió mientras esperaba su turno
            _tarea["omitidos"] += 1
            return
        numero = caso.numero
        try:
            tid = glpi.crear_ticket_para_caso(db, caso, db.get(Usuario, yo_id), g)
            if caso.estado == "CERRADO" and settings.glpi_resolver_al_cerrar and not caso.glpi_error:
                caso.glpi_estado = g.cambiar_estado(tid, 5)
                if caso.glpi_estado not in glpi.RESUELTOS:
                    caso.glpi_error = f"El ticket {tid} se creó, pero GLPI no lo dejó resuelto"
                db.commit()
        except glpi.ErrorGLPI as e:
            if not caso.glpi_ticket_id:
                raise
            caso.glpi_error = f"El ticket {caso.glpi_ticket_id} se creó, pero falló un paso posterior: {e}"
            db.commit()
        _tarea["creados"] += 1
        if caso.glpi_error:
            _tarea["con_novedad"] += 1
            _falla(numero, caso.glpi_error)


def _correr(ids: list[int], yo_id: int, notificar: bool):
    g, seguidos, resultado = None, 0, "Terminado"
    try:
        for cid in ids:
            if _parar.is_set():
                resultado = "Detenido por el administrador"
                break
            try:
                if g is None:
                    g = glpi.ClienteGLPI(silencioso=not notificar).__enter__()
                _uno(g, cid, yo_id)
                seguidos = 0
            except Exception as e:  # noqa: BLE001 - un caso no debe detener a los demás
                seguidos += 1
                _tarea["errores"] += 1
                with SessionLocal() as db:
                    _falla(db.scalar(select(Caso.numero).where(Caso.id == cid)) or str(cid),
                           str(e) if isinstance(e, glpi.ErrorGLPI) else f"Error interno: {type(e).__name__}")
                if not isinstance(e, glpi.ErrorGLPI):
                    log.exception("Envío masivo a GLPI: caso %s", cid)
                if g is not None:     # la sesión de GLPI pudo vencer: se abre otra
                    g.__exit__()
                    g = None
                if seguidos >= MAX_SEGUIDOS:
                    resultado = f"Detenido: {MAX_SEGUIDOS} fallas seguidas. Revise GLPI y vuelva a empezar"
                    break
                _parar.wait(1)
    finally:
        try:
            if g is not None:
                g.__exit__()
            with SessionLocal() as db:
                t = _tarea
                registrar(db, db.get(Usuario, yo_id), "enviar", "casos a GLPI (masivo)",
                          f"{resultado}: {t['creados']} tickets de {t['total']} casos; {t['errores']} con error")
                if resultado.startswith("Detenido:"):
                    avisos.falla_glpi(db, f"Envío masivo de casos: {t['fallas'][-1]['error']}")
                db.commit()
        except Exception:  # noqa: BLE001
            log.exception("Envío masivo a GLPI: no se pudo registrar el cierre")
        _tarea.update(activo=False, fin=datetime.now(timezone.utc), resultado=resultado)
        _candado.release()
