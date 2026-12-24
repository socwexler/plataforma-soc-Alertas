"""Integración con GLPI 10 u 11 por la API REST «Legacy» (apirest.php).

GLPI se usa para que el cliente tenga un número de ticket y para hacerle seguimiento;
el detalle del caso vive en la plataforma.
"""
import html
import json
import logging
import secrets
import threading
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from . import avisos
from .config import settings
from .db import SessionLocal
from .models import Adjunto, Caso, Seguimiento, Usuario
from .notificacion import construir_notificacion, evidencias

log = logging.getLogger("uvicorn.error")

ESTADOS_GLPI = {1: "Nuevo", 2: "En curso (asignado)", 3: "En curso (planificado)", 4: "En espera",
                5: "Resuelto", 6: "Cerrado", 10: "Aprobación"}
RESUELTOS = (5, 6)   # 10 (Aprobación) es mayor pero sigue abierto: no comparar con < 5
# Criticidad del caso -> urgencia e impacto en GLPI (1 muy baja … 5 muy alta)
URGENCIA = {"Crítica": 5, "Alta": 4, "Media": 3, "Baja": 2}

_estado_sync = {"ultima": None, "resultado": None, "error": None}


class ErrorGLPI(Exception):
    pass


class ClienteGLPI:
    """Sesión de API de GLPI. Uso: `with ClienteGLPI() as g: g.crear_ticket(...)`.

    `silencioso`: GLPI no manda sus correos por lo que se haga en esta sesión (`_disablenotif`; envío masivo).
    """

    def __init__(self, silencioso: bool = False):
        self.silencioso = silencioso
        if not settings.glpi_activo:
            raise ErrorGLPI("La integración con GLPI no está configurada (Configuración → GLPI)")
        self.http = httpx.Client(base_url=settings.glpi_url.rstrip("/"), verify=settings.glpi_verificar_ssl,
                                 timeout=20, headers={"App-Token": settings.glpi_app_token,
                                                      "Content-Type": "application/json"})

    def __enter__(self):
        r = self._req("GET", "/initSession", headers={"Authorization": f"user_token {settings.glpi_user_token}"})
        self.http.headers["Session-Token"] = r["session_token"]
        return self

    def __exit__(self, *exc):
        try:
            self.http.get("/killSession")
        except httpx.HTTPError:
            pass
        self.http.close()

    def _req(self, metodo: str, ruta: str, **kw):
        try:
            r = self.http.request(metodo, ruta, **kw)
        except httpx.HTTPError as e:
            raise ErrorGLPI(f"No se pudo conectar con GLPI: {e}") from e
        if r.status_code >= 400:
            try:
                cuerpo = r.json()
                detalle = " - ".join(str(x) for x in cuerpo) if isinstance(cuerpo, list) else str(cuerpo)
            except ValueError:
                detalle = r.text[:300]
            raise ErrorGLPI(f"GLPI respondió {r.status_code}: {detalle}")
        return r.json() if r.content else None

    def _entrada(self, d: dict) -> dict:
        return {"input": {**d, "_disablenotif": True} if self.silencioso else d}

    # ------------------------------------------------------------ operaciones
    def sesion(self) -> dict:
        s = self._req("GET", "/getFullSession")["session"]
        return {"usuario": s.get("glpiname"), "entidad_activa": s.get("glpiactive_entity_name")}

    def crear_ticket(self, nombre: str, contenido: str, entidad_id: int, criticidad: str | None,
                     fecha: datetime | None = None, extra: dict | None = None) -> int:
        entrada = {
            "name": nombre[:250],
            "content": contenido,
            "entities_id": entidad_id,
            "type": settings.glpi_tipo_ticket,
            "urgency": URGENCIA.get(criticidad, 3),
            "impact": URGENCIA.get(criticidad, 3),
        }
        if settings.glpi_categoria_id:
            entrada["itilcategories_id"] = settings.glpi_categoria_id
        if settings.glpi_origen_id:
            entrada["requesttypes_id"] = settings.glpi_origen_id
        if fecha:   # fecha de apertura, en la hora del servidor de GLPI (la de Colombia)
            entrada["date"] = fecha.astimezone(ZoneInfo(settings.zona_horaria)).strftime("%Y-%m-%d %H:%M:%S")
        entrada.update(extra or {})
        r = self._req("POST", "/Ticket", json=self._entrada(entrada))
        if not isinstance(r, dict) or not r.get("id"):
            raise ErrorGLPI(f"GLPI no devolvió el número del ticket: {r}")
        return int(r["id"])

    def buscar_ticket(self, numero: str) -> int | None:
        """Ticket que ya tiene el número del caso al inicio del título: lo creó un intento que no alcanzó a responder."""
        r = self._req("GET", "/search/Ticket", params={
            "criteria[0][field]": 1, "criteria[0][searchtype]": "contains", "criteria[0][value]": numero,
            "forcedisplay[0]": 1, "forcedisplay[1]": 2, "range": "0-49"}) or {}
        ids = [int(x["2"]) for x in r.get("data") or []
               if str(x.get("1") or "").startswith(f"[{numero}]") and str(x.get("2", "")).isdigit()]
        return min(ids) if ids else None

    def estado_ticket(self, ticket_id: int) -> int:
        return int(self._req("GET", f"/Ticket/{ticket_id}")["status"])

    def titulo_ticket(self, ticket_id: int) -> str:
        return str(self._req("GET", f"/Ticket/{ticket_id}").get("name") or "")

    def cambiar_estado(self, ticket_id: int, estado: int) -> int:
        """Devuelve el estado con que quedó: GLPI puede no aceptar la transición sin dar error."""
        self._req("PUT", f"/Ticket/{ticket_id}", json=self._entrada({"id": ticket_id, "status": estado}))
        return self.estado_ticket(ticket_id)

    def cambiar_contenido(self, ticket_id: int, contenido: str):
        self._req("PUT", f"/Ticket/{ticket_id}", json=self._entrada({"id": ticket_id, "content": contenido}))

    def subir_documento(self, ticket_id: int, a: Adjunto) -> int:
        """Sube el archivo como documento de GLPI ya vinculado al ticket (como lo hace GLPI al pegar una imagen)."""
        vinculo = {"itemtype": "Ticket", "items_id": ticket_id}
        # al vincularlo en la misma petición GLPI siempre avisa por correo: en silencio se vincula aparte
        manifiesto = {"input": {"name": (a.descripcion or a.nombre)[:250], "_filename": [a.nombre],
                                **({} if self.silencioso else vinculo)}}
        r = self._req("POST", "/Document",
                      headers={"Content-Type": f"multipart/form-data; boundary={secrets.token_hex(16)}"},
                      files={"uploadManifest": (None, json.dumps(manifiesto), "application/json"),
                             "filename[0]": (a.nombre, a.contenido, a.mime)})
        if not isinstance(r, dict) or not r.get("id"):
            raise ErrorGLPI(f"GLPI no guardó {a.nombre}: {r}")
        if self.silencioso:
            self._req("POST", "/Document_Item", json=self._entrada({"documents_id": int(r["id"]), **vinculo}))
        return int(r["id"])

    def agregar_seguimiento(self, ticket_id: int, texto: str):
        self._req("POST", "/ITILFollowup",
                  json={"input": {"itemtype": "Ticket", "items_id": ticket_id, "content": texto}})

    def resolver_ticket(self, ticket_id: int, texto: str):
        self._req("POST", "/ITILSolution",
                  json={"input": {"itemtype": "Ticket", "items_id": ticket_id, "content": texto}})
        if self.estado_ticket(ticket_id) not in RESUELTOS:  # algunas configuraciones no cambian el estado solas
            self._req("PUT", f"/Ticket/{ticket_id}", json={"input": {"id": ticket_id, "status": 5}})


# ------------------------------------------------------------------ servicio
def _seg(db: Session, caso: Caso, autor: Usuario | None, texto: str):
    db.add(Seguimiento(caso_id=caso.id, autor_id=autor.id if autor else None,
                       autor_nombre=autor.nombre if autor else "GLPI", tipo="glpi", comentario=texto))


def crear_ticket_para_caso(db: Session, caso: Caso, autor: Usuario | None, sesion: ClienteGLPI | None = None) -> int:
    """Crea el ticket y lo guarda en el caso. Si falla, deja el error en el caso y lanza ErrorGLPI.

    `sesion`: la del envío masivo (glpi_masivo.py): el ticket lleva la fecha del caso y no hay un aviso por cada falla.
    Si un intento anterior falló, primero se busca en GLPI: pudo crear el ticket sin alcanzar a responder.
    """
    if caso.glpi_ticket_id:
        raise ErrorGLPI(f"El caso ya tiene el ticket GLPI {caso.glpi_ticket_id}")
    tid = None
    try:
        if not caso.cliente.glpi_entidad_id:
            raise ErrorGLPI(f"El cliente {caso.cliente.codigo} no tiene asignada la entidad de GLPI (menú Clientes)")
        n = construir_notificacion(caso, ticket=True)
        with nullcontext(sesion) if sesion else ClienteGLPI() as g:
            tid = g.buscar_ticket(caso.numero) if caso.glpi_error else None
            hallado = tid is not None
            if sesion:   # si el servicio se detiene a mitad de camino, la marca hace que luego se busque antes de crear
                caso.glpi_error = "Envío a GLPI sin terminar"
                db.commit()
            tid = tid or g.crear_ticket(n["asunto"], n["html"], caso.cliente.glpi_entidad_id, caso.criticidad,
                                        (caso.fecha_reporte or caso.fecha_evento) if sesion else None)
            from .alertas import limpiar_ticket_propio   # aquí: alertas importa este módulo
            limpiar_ticket_propio(db, tid)
            caso.glpi_ticket_id = tid
            caso.glpi_estado = 1
            caso.glpi_error = None
            caso.glpi_sincronizado_en = datetime.now(timezone.utc)
            _seg(db, caso, autor, f"Ticket GLPI {tid} " + ("encontrado en GLPI: lo había creado un intento anterior" if hallado else "creado"))
            db.commit()
            _evidencias_en_plantilla(g, db, caso, autor)
            _aplicar_estado(g, db, caso, autor)
    except ErrorGLPI as e:
        caso.glpi_error = str(e) if tid is None else f"El ticket {tid} se creó, pero falló un paso posterior: {e}"
        if not sesion:
            avisos.falla_glpi(db, caso.glpi_error, caso)
        db.commit()
        if tid is None:
            raise
    db.commit()
    return tid


def _ruta_web() -> str:
    """Ruta de GLPI en su servidor ('' o p. ej. '/glpi'): los documentos se enlazan igual que los pega GLPI."""
    return urlsplit(settings.glpi_url or "").path.rstrip("/").rsplit("/apirest.php", 1)[0].rstrip("/")


def src_documento(doc_id: int, ticket_id: int) -> str:
    return f"{_ruta_web()}/front/document.send.php?docid={doc_id}&itemtype=Ticket&items_id={ticket_id}"


def _subir(g: ClienteGLPI, db: Session, caso: Caso, lista: list[Adjunto]):
    for a in lista:
        if not a.glpi_documento_id:
            a.glpi_documento_id = g.subir_documento(caso.glpi_ticket_id, a)
            db.commit()   # uno por uno: si falla el siguiente, no se vuelve a subir este


def escribir_plantilla(g: ClienteGLPI, caso: Caso):
    """Deja en la descripción del ticket la plantilla del caso, con las evidencias que ya son documentos del ticket."""
    tid = caso.glpi_ticket_id
    ev = evidencias(caso, lambda a: src_documento(a.glpi_documento_id, tid) if a.glpi_documento_id else "")
    g.cambiar_contenido(tid, construir_notificacion(caso, [e for e in ev if e[0]], ticket=True)["html"])


def _evidencias_en_plantilla(g: ClienteGLPI, db: Session, caso: Caso, autor: Usuario | None):
    """Las evidencias van como documentos del ticket y se muestran en el recuadro «Evidencias» de su descripción."""
    lista = [a for a in caso.adjuntos if a.incluir and a.tipo == "EVIDENCIA"]
    if not lista:
        return
    _subir(g, db, caso, lista)
    tid = caso.glpi_ticket_id
    escribir_plantilla(g, caso)
    _seg(db, caso, autor, f"Evidencias en el ticket GLPI {tid}: " + ", ".join(a.nombre for a in lista))
    db.commit()


def publicar_evidencias(db: Session, caso: Caso, lista: list[Adjunto], autor: Usuario | None):
    """Evidencias agregadas cuando el ticket ya existe: van como documentos y en un seguimiento con su descripción."""
    tid = caso.glpi_ticket_id
    with ClienteGLPI() as g:
        _subir(g, db, caso, lista)
        partes = []
        for a in lista:
            ancho = min(a.ancho or 770, 770)
            partes.append(f'<p><img src="{html.escape(src_documento(a.glpi_documento_id, tid))}" width="{ancho}" '
                          f'alt="{html.escape(a.descripcion or a.nombre)}" style="max-width:100%">'
                          + (f"<br>{html.escape(a.descripcion)}" if a.descripcion else "") + "</p>")
        g.agregar_seguimiento(tid, "<p>Evidencia agregada por el SOC de Wexler:</p>" + "".join(partes))
    _seg(db, caso, autor, f"Evidencias publicadas en el ticket GLPI {tid}: " + ", ".join(a.nombre for a in lista))


def estado_destino(caso: Caso) -> int | None:
    """Estado que debe tener el ticket según el del caso (Configuración → GLPI); None = no se cambia."""
    return {"CON_RETRO": settings.glpi_estado_con_retro, "SIN_RETRO": settings.glpi_estado_sin_retro}.get(caso.estado) or None


def _aplicar_estado(g: ClienteGLPI, db: Session, caso: Caso, autor: Usuario | None):
    destino, tid = estado_destino(caso), caso.glpi_ticket_id
    if not destino:
        return
    actual = g.estado_ticket(tid)
    caso.glpi_estado, caso.glpi_sincronizado_en = actual, datetime.now(timezone.utc)
    if actual == destino:
        return
    if actual in RESUELTOS:   # no se reabre desde la plataforma
        _seg(db, caso, autor, f"El ticket GLPI {tid} está {ESTADOS_GLPI[actual].lower()}: no se cambió a «{ESTADOS_GLPI.get(destino, destino)}»")
        return
    nuevo = g.cambiar_estado(tid, destino)
    caso.glpi_estado = nuevo
    if nuevo != destino:
        raise ErrorGLPI(f"GLPI no aceptó el estado «{ESTADOS_GLPI.get(destino, destino)}» para el ticket {tid} "
                        f"(quedó en «{ESTADOS_GLPI.get(nuevo, nuevo)}»). Revise en GLPI el perfil del usuario de servicio")
    _seg(db, caso, autor, f"Estado del ticket {tid} en GLPI: {ESTADOS_GLPI.get(actual, actual)} → {ESTADOS_GLPI.get(nuevo, nuevo)}")


def llevar_estado(db: Session, caso: Caso, autor: Usuario | None):
    """Pone el ticket en el estado que corresponde al caso. Si GLPI falla, queda en caso.glpi_error (el caso no se afecta)."""
    if not (caso.glpi_ticket_id and settings.glpi_activo and estado_destino(caso)):
        return
    try:
        with ClienteGLPI() as g:
            _aplicar_estado(g, db, caso, autor)
        caso.glpi_error = None
    except ErrorGLPI as e:
        caso.glpi_error = f"No se pudo cambiar el estado del ticket en GLPI: {e}"
    db.commit()


def publicar_seguimiento(caso: Caso, texto: str):
    with ClienteGLPI() as g:
        g.agregar_seguimiento(caso.glpi_ticket_id, texto)


def resolver_ticket_de_caso(db: Session, caso: Caso, autor: Usuario | None):
    texto = "Caso cerrado por el SOC de Wexler."
    if caso.acciones_cliente:
        texto += f"\n\nAcciones ejecutadas por el cliente:\n{caso.acciones_cliente}"
    with ClienteGLPI() as g:
        g.resolver_ticket(caso.glpi_ticket_id, texto)
        caso.glpi_estado = g.estado_ticket(caso.glpi_ticket_id)
    caso.glpi_sincronizado_en = datetime.now(timezone.utc)
    _seg(db, caso, autor, f"Ticket GLPI {caso.glpi_ticket_id} marcado como resuelto")


def sincronizar(db: Session, dias: int = 90, maximo: int = 300) -> dict:
    """Actualiza el estado de los tickets no cerrados de los últimos `dias` días."""
    desde = datetime.now(timezone.utc) - timedelta(days=dias)
    casos = db.scalars(
        select(Caso).where(Caso.glpi_ticket_id.is_not(None), Caso.fecha_evento >= desde,
                           or_(Caso.glpi_estado.is_(None), Caso.glpi_estado != 6))
        .order_by(Caso.glpi_sincronizado_en.asc().nulls_first()).limit(maximo)
    ).unique().all()
    cambios = errores = 0
    if casos:
        with ClienteGLPI() as g:
            for c in casos:
                try:
                    nuevo = g.estado_ticket(c.glpi_ticket_id)
                except ErrorGLPI as e:
                    errores += 1
                    c.glpi_error = str(e)
                    continue
                if nuevo != c.glpi_estado:
                    if c.glpi_estado is not None:
                        _seg(db, c, None, f"Estado del ticket {c.glpi_ticket_id} en GLPI: "
                                          f"{ESTADOS_GLPI.get(c.glpi_estado, c.glpi_estado)} → {ESTADOS_GLPI.get(nuevo, nuevo)}")
                    c.glpi_estado = nuevo
                    cambios += 1
                c.glpi_error = None
                c.glpi_sincronizado_en = datetime.now(timezone.utc)
    db.commit()
    return {"revisados": len(casos), "cambios": cambios, "errores": errores}


def estado_integracion() -> dict:
    return {
        "activo": settings.glpi_activo,
        "url_web": settings.glpi_url_web,
        "crear_por_defecto": settings.glpi_crear_por_defecto,
        "resolver_al_cerrar": settings.glpi_resolver_al_cerrar,
        "sync_minutos": settings.glpi_sync_minutos,
        "ultima_sincronizacion": _estado_sync["ultima"],
        "resultado_sincronizacion": _estado_sync["resultado"],
        "error_sincronizacion": _estado_sync["error"],
        "estados": ESTADOS_GLPI,
    }


def ejecutar_sincronizacion():
    with SessionLocal() as db:
        try:
            _estado_sync["resultado"] = sincronizar(db)
            _estado_sync["error"] = None
        except Exception as e:  # noqa: BLE001 - se registra y se reintenta en el próximo ciclo
            db.rollback()
            if not _estado_sync["error"]:   # solo al empezar a fallar, no en cada intento
                avisos.falla_glpi(db, f"Sincronización: {e}")
                db.commit()
            _estado_sync["error"] = str(e)
            log.warning("Sincronización GLPI falló: %s", e)
        _estado_sync["ultima"] = datetime.now(timezone.utc)
    return _estado_sync


def iniciar_sincronizacion_periodica(parar: threading.Event):
    def ciclo():
        ultima = datetime.now(timezone.utc)
        while not parar.wait(30):   # la configuración puede cambiar en cualquier momento
            cada = settings.glpi_sync_minutos or 0
            if settings.glpi_activo and cada > 0 and datetime.now(timezone.utc) - ultima >= timedelta(minutes=cada):
                ultima = datetime.now(timezone.utc)
                ejecutar_sincronizacion()

    hilo = threading.Thread(target=ciclo, name="sync-glpi", daemon=True)
    hilo.start()
    return hilo
