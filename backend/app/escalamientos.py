"""Escalamientos entre niveles (N1, N2, N3, Especialistas y Fábrica): cada uno va ligado a la alerta que se reportó al cliente
(WX) y, por ella, al cliente, o es otra solicitud (`tipo`), de un cliente o interna. Un nivel solo lo puede pasar a los que permite la matriz (REGLAS).

Se crean desde el caso o directamente en GLPI (se reconocen por el texto del título o la categoría de Configuración →
GLPI). Son internos: no cuentan como casos y no van en informes, correos ni presentaciones del cliente.

La plataforma manda y GLPI la acompaña: lo que se hace aquí se publica en el ticket (seguimientos, estado y solución) y
de GLPI solo se aplica lo que **cambió** desde la última lectura, para que las dos partes no se pisen.
"""
import html
import logging
import re
import threading
from datetime import datetime, timedelta, timezone

from sqlalchemy import and_, delete, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import avisos
from .alertas import CRITICIDAD, _clientes, _entero, _fecha, limpiar_ticket_propio, texto_plano
from .config import settings
from .db import SessionLocal
from .glpi import ESTADOS_GLPI, RESUELTOS, ClienteGLPI, ErrorGLPI
from .models import NIVELES_ESCAL as NIVEL, Alerta, Caso, Consecutivo, Escalamiento, EscalamientoNota, EscalamientoNovedad, Seguimiento, Usuario
from .security import tiene

log = logging.getLogger("uvicorn.error")

ABIERTOS = ("PENDIENTE", "EN_ATENCION", "DEVUELTO")
ETIQUETA = {"PENDIENTE": "Pendiente", "EN_ATENCION": "En atención", "DEVUELTO": "Falta información", "RESUELTO": "Resuelto"}
DIAS = 90                  # antigüedad máxima de los tickets que se traen
MAX_POR_VEZ = 100
EN_ESPERA = 4
# Matriz de derivación (diagrama del usuario, 2026-12-28): a qué niveles puede pasarlo cada uno. Especialistas puede pasarlo a
# otro especialista (horizontal) y es el único que llega a la fábrica, que es externa: su respuesta la registra un especialista
REGLAS = {"N1": ("N2", "N3", "ESPECIALISTA"), "N2": ("N1", "N3", "ESPECIALISTA"), "N3": ("N1", "N2", "ESPECIALISTA"),
          "ESPECIALISTA": ("N1", "N2", "N3", "ESPECIALISTA", "FABRICA"), "FABRICA": ()}
_ESC = re.compile(r"ESC-\d{4,}")
_WX = re.compile(r"(?<![A-Za-z0-9])WX\s*-?\s*(NOC)?\s*-?\s*(\d{1,7})(?!\d)", re.I)

_estado = {"ultima": None, "resultado": None, "error": None}
_candado = threading.Lock()    # una búsqueda a la vez
_ticket = threading.Lock()     # publicar en un ticket y leerlo nunca a la vez (la API corre en un solo proceso)


def integrado() -> bool:
    return bool(settings.glpi_activo and settings.glpi_escal_activo)


def numeros(texto: str | None) -> list[str]:
    """Números de alerta que menciona el texto: «[WX1234]», «wx-1234» o «WX NOC 12»."""
    return list(dict.fromkeys(f"WX{'NOC' if m[1] else ''}{m[2]}" for m in _WX.finditer(texto or "")))


def textos() -> dict[str, str]:
    """Texto del título por nivel. Si el configurado termina en N2 («Escalamiento N2»), los demás salen de él."""
    t = (settings.glpi_escal_texto or "").strip()
    if not t.upper().endswith("N2"):
        return {"N2": t} if t else {}
    return {n: t[:-2] + s for n, s in (("N2", t[-2:]), ("N1", "N1"), ("N3", "N3"), ("ESPECIALISTA", "Especialista"))}


def nivel_del_titulo(titulo: str | None) -> str | None:
    return next((n for n, t in textos().items() if t.lower() in (titulo or "").lower()), None)


def grupo(nivel: str) -> int | None:
    return settings.glpi_escal_grupo_id if nivel == "N2" else getattr(settings, f"glpi_escal_grupo_{nivel.lower()}")


def es_escalamiento(titulo: str | None, categoria) -> bool:
    """El ticket es un escalamiento y no una alerta del SIEM (la bandeja de alertas lo salta)."""
    if not integrado():
        return False
    return bool(nivel_del_titulo(titulo) or (settings.glpi_escal_categoria_id and _entero(categoria, 0) == settings.glpi_escal_categoria_id))


def siguiente_numero(db: Session) -> str:
    c = db.get(Consecutivo, "ESC", with_for_update=True)
    if c is None:
        c = Consecutivo(servicio="ESC", ultimo=0)
        db.add(c)
        db.flush()
    c.ultimo += 1
    return f"ESC-{c.ultimo:04d}"


# ------------------------------------------------------------------ niveles
def nivel_de(u: Usuario) -> str | None:
    """Nivel de la persona según su rol. Líder y Administrador no tienen uno: actúan en cualquiera."""
    return u.rol if u.rol in REGLAS else None


def gestiona(e: Escalamiento, u: Usuario) -> bool:
    """Puede tomarlo, resolverlo o pasarlo: quien es del nivel que lo tiene. Lo que está en la fábrica lo siguen los especialistas."""
    return tiene(u, "escalamientos.todos") or nivel_de(u) == ("ESPECIALISTA" if e.nivel == "FABRICA" else e.nivel)


def destinos(u: Usuario, e: Escalamiento | None = None) -> tuple[str, ...]:
    if e is None:
        return REGLAS.get(u.rol) or (("N1", "N2", "N3", "ESPECIALISTA") if tiene(u, "escalamientos.todos") else ())
    return REGLAS[e.nivel] if e.estado in ABIERTOS and gestiona(e, u) else ()


def mover(db: Session, e: Escalamiento, autor: Usuario | str, destino: str, motivo: str, para: Usuario | None = None, inicial: bool = False,
          publicar: bool = True):
    """Lo pasa a otro nivel: queda pendiente allá. En la fábrica no hay usuarios: lo sigue atendiendo quien lo pasó."""
    propio, desde, ahora = isinstance(autor, Usuario), autor.rol if inicial else e.nivel, datetime.now(timezone.utc)
    antes = (e.atiende_id, e.atiende_nombre)
    e.nivel, e.nivel_en, e.estado = destino, ahora, "PENDIENTE"
    e.para_id, e.para_nombre = (para.id, para.nombre) if para else (None, None)
    e.atiende_id = e.atiende_nombre = e.tomado_en = None
    if destino == "FABRICA":
        e.estado, e.tomado_en = "EN_ATENCION", ahora
        e.atiende_id, e.atiende_nombre = (autor.id, autor.nombre) if propio else antes
    elif propio:
        e.escala_id, e.escala_nombre, e.escala_nivel = autor.id, autor.nombre, desde
    elif antes[1]:    # lo reasignaron en GLPI: no se sabe quién, vale quien lo atendía
        e.escala_id, e.escala_nombre, e.escala_nivel = *antes, desde
    olvidar(db, e, "devuelto", "asignado")
    nota(db, e, autor, "estado" if inicial else "escalado", motivo, publicar and not inicial, de=desde, a=destino)
    if not inicial:
        en_caso(db, e, autor, f"{e.numero} pasó de {NIVEL[desde]} a {NIVEL[destino]}" + (f" ({e.fabrica})" if destino == "FABRICA" and e.fabrica else ""))
        novedad(db, e, participantes(e) - {autor.id if propio else None, e.para_id}, "escalado", autor)
    if e.para_id:
        novedad(db, e, {e.para_id}, "asignado", autor)


# ------------------------------------------------------------------ avisos en pantalla
def participantes(e: Escalamiento) -> set[int]:
    """Quien lo creó y quienes lo han pasado de un nivel a otro."""
    return {x for x in (e.creador_id, *(n.autor_id for n in e.notas if n.a)) if x}


def novedad(db: Session, e: Escalamiento, a: set[int], que: str, por: Usuario | str):
    """Deja a esas personas un aviso sin leer. Un comentario no reemplaza algo de más peso (que lo resolvieron, por ejemplo)."""
    ahora, nombre = datetime.now(timezone.utc), (por.nombre if isinstance(por, Usuario) else por)[:120]
    for uid in sorted(x for x in a if x):
        s = insert(EscalamientoNovedad).values(escalamiento_id=e.id, usuario_id=uid, que=que, por=nombre, en=ahora)
        db.execute(s.on_conflict_do_update(index_elements=["escalamiento_id", "usuario_id"], set_={"que": que, "por": nombre, "en": ahora},
                                           where=(EscalamientoNovedad.que == "comentario") if que == "comentario" else None))


def olvidar(db: Session, e: Escalamiento, *que: str, de: int | None = None):
    """Ya no es cierto (otra persona lo respondió, se reabrió…) o esa persona lo tiene abierto."""
    f = [EscalamientoNovedad.escalamiento_id == e.id]
    if que:
        f.append(EscalamientoNovedad.que.in_(que))
    if de:
        f.append(EscalamientoNovedad.usuario_id == de)
    db.execute(delete(EscalamientoNovedad).where(*f))


def sin_leer(yo: Usuario):
    return exists().where(EscalamientoNovedad.escalamiento_id == Escalamiento.id, EscalamientoNovedad.usuario_id == yo.id)


def bandeja(yo: Usuario):
    """Lo que le corresponde a su nivel: lo que tiene abierto y lo que le devolvieron por falta de información."""
    n = nivel_de(yo)
    if not n:
        return Escalamiento.estado.in_(ABIERTOS)
    suyos = ("ESPECIALISTA", "FABRICA") if n == "ESPECIALISTA" else (n,)
    return or_(and_(Escalamiento.estado.in_(ABIERTOS), Escalamiento.nivel.in_(suyos)), and_(Escalamiento.estado == "DEVUELTO", Escalamiento.escala_nivel == n))


def pendientes(db: Session, yo: Usuario) -> tuple[int, list[dict]]:
    """(contador del menú, avisos sin leer): lo que nadie de su nivel ha tomado, lo que le devolvieron y lo que no ha leído."""
    if not tiene(yo, "escalamientos.ver"):
        return 0, []
    nuevo = Escalamiento.estado == "PENDIENTE"
    if not tiene(yo, "escalamientos.todos"):
        nuevo &= Escalamiento.nivel == nivel_de(yo)
    cuantos = db.scalar(select(func.count()).select_from(Escalamiento).where(
        or_(nuevo, and_(Escalamiento.estado == "DEVUELTO", Escalamiento.escala_id == yo.id), sin_leer(yo))))
    filas = db.execute(select(Escalamiento, EscalamientoNovedad).join(EscalamientoNovedad, EscalamientoNovedad.escalamiento_id == Escalamiento.id)
                       .where(EscalamientoNovedad.usuario_id == yo.id).order_by(EscalamientoNovedad.en.desc()).limit(50)).unique()
    return cuantos, [{"id": e.id, "numero": e.numero, "caso_numero": e.caso_numero, "cliente": e.cliente.codigo if e.cliente else None,
                      "titulo": e.titulo, "nivel": e.nivel, "novedad": n.que, "por": n.por, "en": n.en} for e, n in filas]


def nota(db: Session, e: Escalamiento, autor: Usuario | str, tipo: str, texto: str, publicar: bool = False,
         seguimiento_id: int | None = None, cuando: datetime | None = None, de: str | None = None, a: str | None = None):
    """Agrega a la conversación y avisa a quien le interesa (los pasos de nivel los avisa `mover`)."""
    propio = isinstance(autor, Usuario)
    n = EscalamientoNota(autor_id=autor.id if propio else None, autor_nombre=(autor.nombre if propio else autor)[:120],
                         tipo=tipo, texto=texto, por_publicar=publicar and integrado(), glpi_seguimiento_id=seguimiento_id, de=de, a=a,
                         creado_en=cuando or datetime.now(timezone.utc))
    e.notas.append(n)
    yo = autor.id if propio else None
    if yo:
        olvidar(db, e, de=yo)    # lo tiene abierto
    if tipo == "respuesta":      # la pudo dar otro analista, por los turnos
        olvidar(db, e, "devuelto")
        novedad(db, e, {e.atiende_id} - {yo}, "respondido", autor)
    elif tipo == "reabierto":
        olvidar(db, e, "resuelto")
    elif tipo == "devuelto":
        novedad(db, e, {e.escala_id} - {yo}, "devuelto", autor)
    elif tipo == "conclusion":
        novedad(db, e, participantes(e) - {yo}, "resuelto", autor)
    elif tipo in ("comentario", "glpi", "fabrica"):
        quienes = (participantes(e) | {e.atiende_id}) - {yo, None}
        if propio and yo != e.atiende_id and quienes:    # un compañero del mismo nivel que ayuda en el turno no es una novedad
            quienes = set(db.scalars(select(Usuario.id).where(Usuario.id.in_(quienes), Usuario.rol != autor.rol)))
        novedad(db, e, quienes, "comentario", autor)
    return n


def en_caso(db: Session, e: Escalamiento, autor: Usuario | str, texto: str):
    """Deja constancia en el seguimiento de la alerta."""
    if e.caso_id:
        propio = isinstance(autor, Usuario)
        db.add(Seguimiento(caso_id=e.caso_id, autor_id=autor.id if propio else None,
                           autor_nombre=(autor.nombre if propio else autor)[:120], tipo="escalamiento", comentario=texto))


def enlazar(db: Session, e: Escalamiento, c: Caso, autor: Usuario | str):
    e.tipo, e.caso_id, e.caso, e.cliente_id, e.sin_enlace = None, c.id, c, None, None    # desde aquí el cliente es el de la alerta
    en_caso(db, e, autor, f"Escalado a {NIVEL[e.nivel]}: {e.numero}" + (f" (ticket GLPI {e.glpi_ticket_id})" if e.glpi_ticket_id else ""))


def motivo_sin_enlace(e: Escalamiento, c: Caso | None, numero: str) -> str | None:
    if c is None:
        return f"{numero} no existe en la plataforma"
    if c.anulado_en:
        return f"{numero} está anulado"
    if e.cliente_id and c.cliente_id != e.cliente_id:
        return f"{numero} es de {c.cliente.codigo}, pero {'la solicitud es' if e.tipo else 'el ticket está en la entidad'} de {e.cliente.codigo if e.cliente else 'otro cliente'}"
    return None


def buscar_caso(db: Session, numero: str) -> Caso | None:
    return db.scalar(select(Caso).where(func.upper(Caso.numero) == numero.upper()))


def _enlace_del_ticket(db: Session, e: Escalamiento, titulo: str, contenido: str):
    """Busca la alerta por su número: primero en el título y, si no está, en la descripción."""
    ns = numeros(titulo) or numeros(contenido)
    if not ns:
        e.sin_enlace = "El ticket no trae el número de la alerta (WX…)"
    elif len(ns) > 1:
        e.sin_enlace = f"El ticket menciona varias alertas: {', '.join(ns[:5])}"
    else:
        c = buscar_caso(db, ns[0])
        e.sin_enlace = motivo_sin_enlace(e, c, ns[0])
        if not e.sin_enlace:
            enlazar(db, e, c, "GLPI")


# ------------------------------------------------------------------ de la plataforma a GLPI
def _html(texto: str) -> str:
    return html.escape(texto).replace("\n", "<br>")


def _titulo_ticket(e: Escalamiento) -> str:
    texto = textos().get("ESPECIALISTA" if e.nivel == "FABRICA" else e.nivel) or settings.glpi_escal_texto or "Escalamiento N2"
    asunto = " ".join((e.caso.alerta if e.caso else e.titulo).split())
    return f"{texto} {e.numero} [{e.caso_numero or e.tipo}] {e.cliente.codigo if e.cliente else 'Interno'} - {asunto}"


def _es_su_ticket(e: Escalamiento, titulo: str) -> bool:
    """El ticket lo creó esta plataforma para este escalamiento: otra instalación con el mismo GLPI puede tener el mismo ESC."""
    if e.caso_id:
        return e.numero in titulo and e.caso_numero in numeros(titulo)
    desde = lambda t: " ".join(t.split()).partition(e.numero)[2][:150]  # noqa: E731 - el texto del nivel pudo cambiar
    return bool(e.tipo) and e.numero in titulo and desde(html.unescape(titulo)) == desde(_titulo_ticket(e))


def _crear_ticket(g: ClienteGLPI, db: Session, e: Escalamiento):
    c, cl = e.caso, e.cliente
    entidad = settings.glpi_escal_entidad_id or cl.glpi_entidad_id
    if not entidad:
        raise ErrorGLPI(f"El cliente {cl.codigo} no tiene asignada la entidad de GLPI (menú Clientes)")
    tid = None
    if e.glpi_error:    # un intento anterior pudo crearlo sin alcanzar a responder
        r = g._req("GET", "/search/Ticket", params={
            "criteria[0][field]": 1, "criteria[0][searchtype]": "contains", "criteria[0][value]": e.numero,
            "forcedisplay[0]": 1, "forcedisplay[1]": 2, "range": "0-49"}) or {}
        ids = [int(x["2"]) for x in r.get("data") or [] 
               if _es_su_ticket(e, str(x.get("1") or "")) and str(x.get("2", "")).isdigit()]
        tid = min(ids) if ids else None
    if tid is None:
        enlace = f"{settings.url_plataforma}/escalamientos?ver={e.id}" if settings.url_plataforma else None
        filas = [("Escalamiento", e.numero), ("Alerta reportada", c.numero) if c else ("Solicitud", e.tipo),
                 ("Cliente", f"{cl.codigo} - {cl.nombre}" if cl else "Interno, sin cliente"),
                 ("Alerta", c.alerta) if c else ("Asunto", e.titulo), ("Prioridad", e.prioridad), ("Lo escala", e.creador_nombre), ("Nivel", NIVEL[e.nivel])]
        if e.nivel == "FABRICA":
            filas.append(("Fábrica", " · ".join(x for x in (e.fabrica, e.fabrica_caso and f"caso {e.fabrica_caso}") if x)))
        if c and c.glpi_ticket_id:
            filas.append(("Ticket de la alerta", str(c.glpi_ticket_id)))
        if e.solicitud:
            filas.append(("Solicitud del cliente", e.solicitud))
        cuerpo = "".join(f"<p><b>{_html(k)}:</b> {_html(v)}</p>" for k, v in filas) + f"<p><b>Qué necesita:</b><br>{_html(e.motivo)}</p>"
        if enlace:
            cuerpo += f'<p><a href="{html.escape(enlace)}">Abrir en la plataforma</a></p>'
        extra = {"itilcategories_id": settings.glpi_escal_categoria_id or 0}
        if grupo(e.nivel):
            extra["_groups_id_assign"] = grupo(e.nivel)
        tid = g.crear_ticket(_titulo_ticket(e), cuerpo, entidad, e.prioridad, extra=extra)
    limpiar_ticket_propio(db, tid)
    e.glpi_ticket_id, e.glpi_entidad_id, e.glpi_estado = tid, entidad, g.estado_ticket(tid)
    e.glpi_error = None
    db.commit()


def _asignar_grupo(g: ClienteGLPI, tid: int, nivel: str):
    """Asigna el ticket al grupo del nivel y retira los de los otros niveles. Sin grupo configurado no cambia nada."""
    quiero = grupo(nivel)
    if not quiero:
        return
    filas = {_entero(x.get("groups_id"), 0): _entero(x.get("id"), 0) for x in g._req("GET", f"/Ticket/{tid}/Group_Ticket", params={"range": "0-49"}) or []
             if _entero(x.get("type"), 0) == 2}
    if quiero not in filas:
        g._req("POST", "/Group_Ticket", json=g._entrada({"tickets_id": tid, "groups_id": quiero, "type": 2}))
    for x in {grupo(n) for n in REGLAS} & set(filas) - {quiero}:
        try:
            g._req("DELETE", f"/Group_Ticket/{filas[x]}")
        except ErrorGLPI as err:    # el perfil puede no permitir quitarlo: el del nivel ya quedó asignado
            log.warning("GLPI no retiró el grupo %s del ticket %s: %s", x, tid, err)


PREVIO = {"fabrica": "Respuesta de la fábrica: "}


def publicar(db: Session, e: Escalamiento):
    """Lleva a GLPI lo pendiente: el ticket, los comentarios y el estado. Si GLPI falla, lo hecho aquí se conserva y se reintenta."""
    if not integrado() or (e.glpi_ticket_id is None and (e.origen == "glpi" or not (e.caso_id or e.tipo))):
        return
    if not e.glpi_ticket_id and not e.cliente and not settings.glpi_escal_entidad_id:
        return    # interna: sin la entidad aparte no hay dónde crear su ticket, y en la de un cliente la podría ver
    with _ticket:
        try:
            with ClienteGLPI() as g:
                if not e.glpi_ticket_id:
                    _crear_ticket(g, db, e)
                tid, actual = e.glpi_ticket_id, g.estado_ticket(e.glpi_ticket_id)
                if actual in RESUELTOS and e.estado != "RESUELTO":
                    if not any(n.por_publicar and n.tipo == "reabierto" for n in e.notas):    # lo cerraron en GLPI: vale lo de GLPI
                        _leer(g, db, e, _quien_soy(g))
                        db.commit()
                        return
                    actual = g.cambiar_estado(tid, 2)
                    if actual in RESUELTOS:
                        raise ErrorGLPI(f"GLPI no permitió reabrir el ticket {tid} ({ESTADOS_GLPI[actual]}). Ábralo de nuevo en GLPI y use «Reintentar»")
                    e.glpi_estado = actual
                    db.commit()
                if actual not in RESUELTOS:    # en un ticket resuelto no se agregan: van si se reabre
                    for a in [x for x in e.adjuntos if not x.glpi_documento_id]:
                        a.glpi_documento_id = g.subir_documento(tid, a)
                        db.commit()
                if actual not in RESUELTOS and any(x.por_publicar and x.tipo in ("escalado", "fabrica", "reabierto") for x in e.notas):
                    _asignar_grupo(g, tid, e.nivel)
                ultima = next((x for x in reversed(e.notas) if x.tipo == "conclusion"), None)
                for n in [x for x in e.notas if x.por_publicar]:
                    if n is ultima and e.estado == "RESUELTO":
                        if actual not in RESUELTOS:
                            g.resolver_ticket(tid, f"<p>{_html(n.texto)}</p><p>{_html(n.autor_nombre)}, {NIVEL[e.nivel]} (plataforma SOC)</p>")
                    else:
                        previo = f"Escalado de {NIVEL.get(n.de, n.de)} a {NIVEL[n.a]}: " if n.tipo == "escalado" else PREVIO.get(n.tipo, "")
                        if n.tipo == "reabierto":
                            previo = "Reabierto. Respuesta del cliente: " if e.cliente else "Reabierto: "
                        r = g._req("POST", "/ITILFollowup", json=g._entrada({"itemtype": "Ticket", "items_id": tid,
                                   "content": f"<p><b>{_html(n.autor_nombre)}:</b> {previo}{_html(n.texto)}</p>"}))
                        n.glpi_seguimiento_id = _entero((r or {}).get("id"), None) if isinstance(r, dict) else None
                    n.por_publicar = False
                    db.commit()    # uno por uno: si falla el siguiente, este no se repite
                actual = g.estado_ticket(tid)
                destino = {"EN_ATENCION": EN_ESPERA if e.nivel == "FABRICA" else 2, "DEVUELTO": EN_ESPERA,
                           "PENDIENTE": 2 if actual == EN_ESPERA else None}.get(e.estado)
                if destino and actual != destino and actual not in RESUELTOS:
                    actual = g.cambiar_estado(tid, destino)
                    if actual != destino:
                        e.glpi_estado = actual
                        raise ErrorGLPI(f"GLPI no aceptó el estado «{ESTADOS_GLPI[destino]}» para el ticket {tid}. "
                                        "Revise en GLPI el perfil del usuario de servicio")
                e.glpi_estado, e.glpi_error = actual, None
        except ErrorGLPI as err:
            db.rollback()
            e.glpi_error = str(err)
            avisos.falla_glpi(db, f"{e.numero}: {err}", e.caso)
        db.commit()


# ------------------------------------------------------------------ de GLPI a la plataforma
class _Quien:
    """Usuarios de GLPI (con memoria) y el propio usuario de servicio."""

    def __init__(self, g: ClienteGLPI, propio: int | None):
        self.g, self.propio, self.vistos = g, propio, {}

    def nombre(self, uid) -> tuple[str, str]:
        """(usuario, nombre) en GLPI."""
        uid = _entero(uid, 0)
        if uid not in self.vistos:
            try:
                u = (self.g._req("GET", f"/User/{uid}") or {}) if uid else {}
            except ErrorGLPI:
                u = {}
            login = str(u.get("name") or "")
            completo = " ".join(str(x) for x in (u.get("firstname"), u.get("realname")) if x).strip()
            self.vistos[uid] = (login, (completo or login or "GLPI")[:120])
        return self.vistos[uid]

    def usuario(self, db: Session, uid) -> tuple[Usuario | None, str]:
        """El usuario de la plataforma con el mismo nombre de usuario o el mismo nombre."""
        login, nombre = self.nombre(uid)
        u = None
        if login:
            u = db.scalar(select(Usuario).where(func.lower(Usuario.usuario) == login.lower())) or \
                db.scalar(select(Usuario).where(func.lower(Usuario.nombre) == nombre.lower()).order_by(Usuario.id).limit(1))
        return u, (u.nombre if u else nombre)


def _quien_soy(g: ClienteGLPI) -> _Quien:
    s = (g._req("GET", "/getFullSession") or {}).get("session") or {}
    return _Quien(g, _entero(s.get("glpiID"), None))


def marcar_reapertura(db: Session, e: Escalamiento):
    """Lo que se anula al reabrir. La conclusión y la respuesta anteriores quedan en la conversación; los tiempos cuentan de nuevo."""
    if e.respuesta and not any(n.tipo == "correo" and n.texto.endswith(e.respuesta) for n in e.notas):
        nota(db, e, e.respuesta_por or "Plataforma", "correo", f"Respuesta que se había preparado:\n{e.respuesta}")
    e.resuelto_en = e.conclusion = e.respuesta = e.respuesta_por = None
    e.reabierto_en, e.reaperturas = datetime.now(timezone.utc), (e.reaperturas or 0) + 1
    e.nivel_en, e.nivel = e.reabierto_en, "ESPECIALISTA" if e.nivel == "FABRICA" else e.nivel    # vuelve a quien lo resolvió
    for a in e.adjuntos:    # los que ya se enviaron no van otra vez en la siguiente respuesta
        a.incluir = False


def _reabrir(db: Session, e: Escalamiento):
    olvidar(db, e, "resuelto", "devuelto")
    if e.estado == "RESUELTO":
        marcar_reapertura(db, e)
        e.tomado_en = e.reabierto_en if e.atiende_nombre else None
    e.estado = "EN_ATENCION" if e.atiende_nombre else "PENDIENTE"


def _leer(g: ClienteGLPI, db: Session, e: Escalamiento, q: _Quien):
    """Aplica al escalamiento lo que cambió en su ticket desde la última lectura."""
    tid = e.glpi_ticket_id
    t = g._req("GET", f"/Ticket/{tid}") or {}
    personas = g._req("GET", f"/Ticket/{tid}/Ticket_User", params={"range": "0-49"}) or []
    segs = g._req("GET", f"/Ticket/{tid}/ITILFollowup", params={"range": "0-499"}) or []
    est = _entero(t.get("status"), 1)
    ahora = datetime.now(timezone.utc)
    # GLPI asigna como técnico a quien crea el ticket: ese no es quien lo atiende
    crearon = {_entero(p.get("users_id"), 0) for p in personas if _entero(p.get("type"), 0) == 1} | {_entero(t.get("users_id_recipient"), 0), q.propio}
    tecs = [_entero(p.get("users_id"), 0) for p in personas if _entero(p.get("type"), 0) == 2]
    tec = next((x for x in tecs if x and x not in crearon), None)
    ya = {n.glpi_seguimiento_id for n in e.notas if n.glpi_seguimiento_id}
    for s in sorted(segs, key=lambda x: _entero(x.get("id"), 0)):
        sid = _entero(s.get("id"), None)
        if sid in ya or _entero(s.get("users_id"), 0) == q.propio:    # lo publicó la plataforma
            continue
        u, nombre = q.usuario(db, s.get("users_id"))
        texto = texto_plano(s.get("content"))
        if texto:
            n = nota(db, e, u or nombre, "glpi", texto, seguimiento_id=sid, cuando=_fecha(s.get("date")))
            n.autor_nombre = nombre
    tecnico = q.nombre(tec)[0] or None if tec else None
    antes = e.glpi_estado
    if est != antes or tecnico != e.glpi_tecnico:
        previo = e.estado
        if est in RESUELTOS:
            if e.estado != "RESUELTO" and antes not in RESUELTOS:    # si ya lo estaba, se reabrió aquí y falta reabrirlo allá
                sols = g._req("GET", f"/Ticket/{tid}/ITILSolution", params={"range": "0-49"}) or []
                ult = max(sols, key=lambda x: _entero(x.get("id"), 0), default={})
                u, nombre = q.usuario(db, ult.get("users_id") or tec)
                e.estado, e.resuelto_en = "RESUELTO", ahora
                e.conclusion = texto_plano(ult.get("content")) or "Resuelto en GLPI sin conclusión escrita"
                e.tomado_en = e.tomado_en or ahora
                if not e.atiende_nombre:
                    e.atiende_id, e.atiende_nombre = u.id if u else None, nombre
                nota(db, e, u or nombre, "conclusion", e.conclusion)
                en_caso(db, e, u or nombre, f"{e.numero} resuelto en GLPI por {nombre}: {e.conclusion}")
                avisos.escalamiento_cambio(db, e, "resuelto", sorted(participantes(e) - {u.id if u else None}))
        elif est == EN_ESPERA:
            if antes != EN_ESPERA and e.estado != "DEVUELTO" and e.nivel != "FABRICA":    # con la fábrica es lo normal
                e.estado = "DEVUELTO"
                novedad(db, e, {e.escala_id}, "devuelto", "GLPI")
                avisos.escalamiento_cambio(db, e, "devuelto", [e.escala_id] if e.escala_id else [])
        else:
            if (e.estado == "RESUELTO" and antes in RESUELTOS) or (e.estado == "DEVUELTO" and antes == EN_ESPERA):
                _reabrir(db, e)
            if tec and tecnico != e.glpi_tecnico and e.estado in ("PENDIENTE", "EN_ATENCION") and e.nivel != "FABRICA":
                u, nombre = q.usuario(db, tec)
                if u and nivel_de(u) != e.nivel and nivel_de(u) in REGLAS[e.nivel]:    # se lo asignaron a alguien de otro nivel
                    mover(db, e, "GLPI", nivel_de(u), f"En GLPI se le asignó a {nombre}", publicar=False)
                e.estado, e.atiende_id, e.atiende_nombre = "EN_ATENCION", u.id if u else None, nombre
                e.tomado_en = e.tomado_en or ahora
        if e.estado != previo and e.estado != "RESUELTO":
            quien = f" ({e.atiende_nombre})" if e.estado == "EN_ATENCION" else ""
            nota(db, e, "GLPI", "estado", f"En GLPI: {ETIQUETA[previo]} → {ETIQUETA[e.estado]}{quien}")
        e.glpi_estado, e.glpi_tecnico = est, tecnico
    if not e.caso_id and not e.tipo:    # la alerta pudo registrarse después, o corrigieron el número en GLPI
        titulo = " ".join(str(t.get("name") or "").split())[:300]
        e.titulo = titulo or e.titulo
        _enlace_del_ticket(db, e, titulo, texto_plano(t.get("content")))
    if not any(n.por_publicar for n in e.notas):
        e.glpi_error = None


def _buscar(g: ClienteGLPI, desde: datetime) -> list[int]:
    """Tickets abiertos con el texto del título o la categoría configurados (cualquiera de los dos)."""
    from zoneinfo import ZoneInfo
    fecha = desde.astimezone(ZoneInfo(settings.zona_horaria)).strftime("%Y-%m-%d %H:%M:%S")
    ids: dict[int, None] = {}
    for campo, tipo, valor in (*((1, "contains", t) for t in textos().values()), (7, "equals", settings.glpi_escal_categoria_id)):
        if not valor:
            continue
        p = {"forcedisplay[0]": 2, "sort": 15, "order": "ASC", "range": "0-499"}
        for i, (c, s, v) in enumerate(((12, "equals", "notold"), (15, "morethan", fecha), (campo, tipo, valor))):
            if i:
                p[f"criteria[{i}][link]"] = "AND"
            p.update({f"criteria[{i}][field]": c, f"criteria[{i}][searchtype]": s, f"criteria[{i}][value]": v})
        r = g._req("GET", "/search/Ticket", params=p) or {}
        ids.update({int(x["2"]): None for x in r.get("data") or [] if str(x.get("2", "")).isdigit()})
    return list(ids)


def _nuevo(g: ClienteGLPI, db: Session, tid: int, mapa: dict[int, int], q: _Quien) -> bool:
    t = g._req("GET", f"/Ticket/{tid}") or {}
    if not es_escalamiento(t.get("name"), t.get("itilcategories_id")) or _entero(t.get("status"), 1) in RESUELTOS:
        return False
    m = _ESC.search(t.get("name") or "")
    if m and _entero(t.get("users_id_recipient"), 0) == q.propio:
        # Lo creó una plataforma: es el de un intento que no alcanzó a responder, o de otra instalación con el mismo GLPI
        e = db.scalar(select(Escalamiento).where(Escalamiento.numero == m[0], Escalamiento.origen == "app", Escalamiento.glpi_ticket_id.is_(None)))
        if e and _es_su_ticket(e, t.get("name") or ""):
            e.glpi_ticket_id, e.glpi_entidad_id, e.glpi_estado = tid, _entero(t.get("entities_id"), None), _entero(t.get("status"), 1)
            db.commit()    # lo que falte publicar sale en el reintento
        return False
    limpiar_ticket_propio(db, tid)    # pudo entrar a la bandeja de alertas antes de activar los escalamientos
    entidad = _entero(t.get("entities_id"), None)
    titulo = " ".join(str(t.get("name") or f"Ticket {tid}").split())[:300]
    u, nombre = q.usuario(db, t.get("users_id_recipient"))
    contenido = texto_plano(t.get("content"))
    e = Escalamiento(numero=siguiente_numero(db), titulo=titulo, motivo=contenido or titulo, estado="PENDIENTE", origen="glpi",
                     prioridad=CRITICIDAD.get(_entero(t.get("urgency"), 3), "Media"), creador_id=u.id if u else None,
                     creador_nombre=nombre, nivel=nivel_del_titulo(t.get("name")) or "N2", nivel_en=_fecha(t.get("date")) or datetime.now(timezone.utc),
                     escala_id=u.id if u else None, escala_nombre=nombre, escala_nivel=u.rol if u else "N1", glpi_ticket_id=tid, glpi_entidad_id=entidad,
                     cliente_id=None if entidad == settings.glpi_escal_entidad_id else mapa.get(entidad), creado_en=_fecha(t.get("date")))
    db.add(e)
    db.flush()
    db.refresh(e)
    nota(db, e, u or nombre, "estado", f"Creado en GLPI (ticket {tid})", de=e.escala_nivel, a=e.nivel)
    _leer(g, db, e, q)
    avisos.escalamiento_nuevo(db, e)
    db.commit()
    return True


def traer(db: Session) -> dict:
    """Trae los tickets nuevos y lo que cambió en los que siguen abiertos."""
    if not settings.glpi_activo:
        raise ErrorGLPI("La integración con GLPI no está configurada (Configuración → GLPI)")
    if not settings.glpi_escal_activo:
        raise ErrorGLPI("Los escalamientos con GLPI no están activados (Configuración → GLPI)")
    if not _candado.acquire(timeout=60):
        raise ErrorGLPI("Ya hay una búsqueda de escalamientos en curso")
    try:
        nuevos = errores = 0
        with ClienteGLPI() as g:
            q, mapa = _quien_soy(g), _clientes(db)
            ids = _buscar(g, datetime.now(timezone.utc) - timedelta(days=DIAS))
            conocidos = {t: i for i, t in db.execute(select(Escalamiento.id, Escalamiento.glpi_ticket_id).where(Escalamiento.glpi_ticket_id.is_not(None)))}
            ajenos = set(db.scalars(select(Caso.glpi_ticket_id).where(Caso.glpi_ticket_id.in_(ids)))) if ids else set()
            ajenos |= set(db.scalars(select(Alerta.glpi_ticket_id).where(Alerta.glpi_ticket_id.in_(ids), Alerta.analista_id.is_not(None)))) if ids else set()
            for tid in [x for x in ids if x not in conocidos and x not in ajenos][:MAX_POR_VEZ]:
                with _ticket:
                    if db.scalar(select(Escalamiento.id).where(Escalamiento.glpi_ticket_id == tid)):
                        continue    # lo acaba de crear la plataforma
                    try:
                        nuevos += _nuevo(g, db, tid, mapa, q)
                    except IntegrityError:
                        db.rollback()
            abiertos = set(ids)
            revisar = db.scalars(select(Escalamiento.id).where(Escalamiento.glpi_ticket_id.is_not(None), Escalamiento.estado.in_(ABIERTOS))).all()
            revisar = [*revisar, *(i for t, i in conocidos.items() if t in abiertos and i not in set(revisar))]    # resueltos que reabrieron en GLPI
            for i in revisar:
                with _ticket:
                    e = db.get(Escalamiento, i, populate_existing=True, with_for_update={"of": Escalamiento})
                    try:
                        _leer(g, db, e, q)
                    except ErrorGLPI as err:
                        db.rollback()
                        e.glpi_error = str(err)
                        errores += 1
                    db.commit()
        # lo que no se pudo publicar en su momento
        for e in db.scalars(select(Escalamiento).where(Escalamiento.estado.in_((*ABIERTOS, "RESUELTO")), Escalamiento.glpi_error.is_not(None))
                            .limit(20)).unique().all():
            if e.origen == "app" or any(n.por_publicar for n in e.notas):
                publicar(db, e)
        return {"revisados": len(revisar), "nuevos": nuevos, "errores": errores}
    finally:
        _candado.release()


def ejecutar() -> dict:
    with SessionLocal() as db:
        try:
            _estado["resultado"] = traer(db)
            _estado["error"] = None
        except Exception as e:  # noqa: BLE001 - se registra y se reintenta en el próximo ciclo
            db.rollback()
            if not _estado["error"]:   # solo al empezar a fallar
                avisos.falla_glpi(db, f"Escalamientos: {e}")
                db.commit()
            _estado["error"] = str(e)
            log.warning("Búsqueda de escalamientos en GLPI falló: %s", e)
        _estado["ultima"] = datetime.now(timezone.utc)
    return _estado


def estado() -> dict:
    return {"activo": integrado(), "minutos": settings.glpi_escal_minutos, "texto": " · ".join(f"«{t}»" for t in textos().values()),
            "ultima": _estado["ultima"], "resultado": _estado["resultado"], "error": _estado["error"]}


def iniciar(parar: threading.Event):
    def ciclo():
        ultima = datetime.now(timezone.utc)
        while not parar.wait(20):
            if integrado() and datetime.now(timezone.utc) - ultima >= timedelta(minutes=settings.glpi_escal_minutos):
                ultima = datetime.now(timezone.utc)
                ejecutar()

    hilo = threading.Thread(target=ciclo, name="escalamientos-glpi", daemon=True)
    hilo.start()
    return hilo
