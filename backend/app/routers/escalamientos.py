"""Bandeja «Escalamientos»: lo que un nivel pasa a otro sobre una alerta ya reportada u otra solicitud. Interno: el CISO no la ve."""
from datetime import datetime, timedelta, timezone
from typing import Literal

from urllib.parse import quote

from fastapi import APIRouter, Depends, Form, HTTPException, Response, UploadFile
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from .. import adjuntos, avisos, correo, escalamientos as esc
from ..db import get_db
from ..glpi import ErrorGLPI
from ..models import NIVELES_ESCAL as NIVEL, TIPOS_SOLICITUD, Caso, Cliente, Escalamiento, EscalamientoAdjunto, EscalamientoNovedad, Usuario
from ..schemas import AdjuntoIn, EnlaceIn, EscalamientoDetalle, EscalamientoIn, EscalamientoOut, FabricaIn, Nivel, PaseIn, RespuestaIn, SolicitudIn, TextoIn
from ..security import requiere, tiene

router = APIRouter(prefix="/api/escalamientos", tags=["escalamientos"])
PRIORIDAD = {"Crítica": 0, "Alta": 1, "Media": 2, "Baja": 3}
VISTAS = {"abiertos": esc.ABIERTOS, "devueltos": ("DEVUELTO",), "resueltos": ("RESUELTO",)}
# VER: la bandeja y lo que permita la matriz (_gestiona). ANALISTA: además escribe al cliente (no los especialistas)
VER, ANALISTA = requiere("escalamientos.ver"), requiere("casos.crear")


def _salida(e: Escalamiento, yo: Usuario, modelo=EscalamientoOut, novedad: str | None = None):
    ahora, inicio = datetime.now(timezone.utc), e.reabierto_en or e.creado_en
    m = lambda a, b: max(int((b - a).total_seconds() // 60), 0)  # noqa: E731
    return modelo.model_validate(e).model_copy(update={
        "novedad": novedad, "gestiona": esc.gestiona(e, yo), **({"destinos": list(esc.destinos(yo, e))} if modelo is EscalamientoDetalle else {}),
        "minutos_tomar": m(e.nivel_en, e.tomado_en or e.resuelto_en or ahora), "minutos_total": m(inicio, e.resuelto_en or ahora)})


def _uno(db: Session, eid: int, bloquear: bool = False) -> Escalamiento:
    e = db.get(Escalamiento, eid, populate_existing=bloquear, with_for_update={"of": Escalamiento} if bloquear else None)
    if not e:
        raise HTTPException(404, "Escalamiento no encontrado")
    return e


def _abierto(db: Session, eid: int, *estados: str) -> Escalamiento:
    e = _uno(db, eid, True)
    if e.estado not in (estados or esc.ABIERTOS):
        raise HTTPException(409, f"{e.numero} está «{esc.ETIQUETA[e.estado]}»: actualice la página")
    return e


def _gestiona(db: Session, eid: int, yo: Usuario, *estados: str) -> Escalamiento:
    """El escalamiento abierto, si quien lo pide es del nivel que lo tiene."""
    e = _uno(db, eid, True)
    if not esc.gestiona(e, yo):
        raise HTTPException(403, f"{e.numero} lo tiene {NIVEL[e.nivel]}: solo ese nivel lo puede atender o pasar"
                            if e.nivel != "FABRICA" else f"{e.numero} está en la fábrica: lo siguen los especialistas")
    return _abierto(db, eid, *estados)


def _en_fabrica(e: Escalamiento):
    if e.nivel == "FABRICA":
        raise HTTPException(409, f"{e.numero} está en la fábrica: registre primero su respuesta")


def _pase(db: Session, datos: PaseIn, permitidos: tuple[str, ...], yo: Usuario) -> Usuario | None:
    """Comprueba la matriz y a quién va dirigido."""
    if datos.nivel not in permitidos:
        raise HTTPException(422, f"No se puede escalar a {NIVEL[datos.nivel]} desde aquí. Permitido: {', '.join(NIVEL[n] for n in permitidos) or 'ninguno'}")
    if datos.nivel == "FABRICA":
        if len(datos.fabrica or "") < 2:
            raise HTTPException(422, "Indique el fabricante o proveedor")
        return None
    if not datos.para_id:
        return None
    u = db.get(Usuario, datos.para_id)
    if not u or not u.activo or u.rol != datos.nivel:
        raise HTTPException(422, f"Esa persona no es de {NIVEL[datos.nivel]} o está deshabilitada")
    if u.id == yo.id:
        raise HTTPException(422, "Elija a otra persona: usted lo está escalando")
    return u


def _cliente(db: Session, tipo: str, cliente_id: int | None):
    """Cliente de una solicitud; sin él es interna."""
    if not cliente_id:
        if tipo == "Solicitud del cliente":
            raise HTTPException(422, "Elija el cliente que hizo la solicitud")
        return
    c = db.get(Cliente, cliente_id)
    if not c or not c.activo:
        raise HTTPException(422, "Ese cliente no existe o está deshabilitado")


def _cerrar(db: Session, e: Escalamiento, yo: Usuario):
    """Guarda, publica en GLPI y devuelve el detalle. Una falla de GLPI no deshace lo hecho: queda en glpi_error."""
    db.commit()
    esc.publicar(db, e)
    db.expire_all()
    return _salida(_uno(db, e.id), yo, EscalamientoDetalle)


@router.get("")
def listar(vista: Literal["bandeja", "abiertos", "devueltos", "sin_enlazar", "resueltos", "todos", "sin_leer"] = "abiertos",
           nivel: Nivel | None = None, clase: Literal["alerta", "solicitud"] | None = None, cliente_id: int | None = None, caso_id: int | None = None, mios: bool = False, q: str | None = None, pagina: int = 1, tamano: int = 50,
           db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    f = []
    if vista in VISTAS:
        f.append(Escalamiento.estado.in_(VISTAS[vista]))
    elif vista == "sin_enlazar":
        f += [Escalamiento.caso_id.is_(None), Escalamiento.tipo.is_(None), Escalamiento.estado != "RESUELTO"]
    if clase:
        f.append(Escalamiento.tipo.is_not(None) if clase == "solicitud" else Escalamiento.tipo.is_(None))
    sin_leer, bandeja = esc.sin_leer(yo), esc.bandeja(yo)
    if vista in ("sin_leer", "bandeja"):
        f.append(sin_leer if vista == "sin_leer" else bandeja)
    if nivel:
        f.append(Escalamiento.nivel == nivel)
    if caso_id:
        f.append(Escalamiento.caso_id == caso_id)
    if cliente_id:
        f.append(func.coalesce(Caso.cliente_id, Escalamiento.cliente_id) == cliente_id)
    if mios:
        f.append(or_(*(c == yo.id for c in (Escalamiento.creador_id, Escalamiento.atiende_id, Escalamiento.escala_id, Escalamiento.para_id))))
    if q and q.strip():
        t = q.strip()
        f.append(or_(Escalamiento.numero.ilike(f"%{t}%"), Escalamiento.titulo.ilike(f"%{t}%"), Caso.numero.ilike(f"%{t}%"), Escalamiento.tipo.ilike(f"%{t}%"),
                     *([Escalamiento.glpi_ticket_id == int(t)] if t.isdigit() and len(t) < 10 else [])))
    base = select(Escalamiento).outerjoin(Caso, Caso.id == Escalamiento.caso_id).where(*f)
    total = db.scalar(select(func.count()).select_from(base.with_only_columns(Escalamiento.id).subquery()))
    urgencia = [Escalamiento.prioridad == p for p in PRIORIDAD]
    orden = ([x.desc() for x in urgencia] + [Escalamiento.creado_en.asc()]) if vista not in ("resueltos", "todos", "sin_leer") else [Escalamiento.creado_en.desc()]
    filas = db.scalars(base.order_by(*orden, Escalamiento.id).offset((max(pagina, 1) - 1) * tamano).limit(min(max(tamano, 1), 200))).unique().all()
    por_nivel, cuenta = {n: {"PENDIENTE": 0, "EN_ATENCION": 0, "DEVUELTO": 0} for n in NIVEL}, {}
    for n, est, c in db.execute(select(Escalamiento.nivel, Escalamiento.estado, func.count()).where(Escalamiento.estado.in_(esc.ABIERTOS))
                                .group_by(Escalamiento.nivel, Escalamiento.estado)):
        por_nivel[n][est], cuenta[est] = c, cuenta.get(est, 0) + c
    mias = dict(db.execute(select(EscalamientoNovedad.escalamiento_id, EscalamientoNovedad.que)
                           .where(EscalamientoNovedad.usuario_id == yo.id, EscalamientoNovedad.escalamiento_id.in_([e.id for e in filas]))).all())
    contar = lambda *w: db.scalar(select(func.count()).select_from(Escalamiento).where(*w))  # noqa: E731
    desde = datetime.now(timezone.utc) - timedelta(days=30)
    inicio = func.coalesce(Escalamiento.reabierto_en, Escalamiento.creado_en)
    # el de tomarlos, desde que llegó al nivel; sin los que no esperaron a nadie (los de la fábrica)
    tomar, resolver = (db.scalar(select(func.avg(func.extract("epoch", c - d) / 60)).where(c > d, d >= desde))
                       for c, d in ((Escalamiento.tomado_en, Escalamiento.nivel_en), (Escalamiento.resuelto_en, inicio)))
    return {
        "total": total, "items": [_salida(e, yo, novedad=mias.get(e.id)) for e in filas],
        "resumen": {"pendientes": cuenta.get("PENDIENTE", 0), "en_atencion": cuenta.get("EN_ATENCION", 0), "devueltos": cuenta.get("DEVUELTO", 0),
                    "sin_enlazar": contar(Escalamiento.caso_id.is_(None), Escalamiento.tipo.is_(None), Escalamiento.estado != "RESUELTO"),
                    "sin_leer": contar(sin_leer), "bandeja": contar(bandeja), "por_nivel": por_nivel,
                    "promedio_tomar": round(tomar) if tomar is not None else None, "promedio_resolver": round(resolver) if resolver is not None else None},
        "nivel": esc.nivel_de(yo), "integracion": esc.estado(),
    }


@router.get("/destinos")
def ver_destinos(db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Matriz de derivación, a quién puede escalar quien consulta una alerta y las personas de cada nivel."""
    personas = {n: [] for n in NIVEL}
    for u in db.scalars(select(Usuario).where(Usuario.activo, Usuario.password_hash.is_not(None), Usuario.rol.in_(NIVEL)).order_by(Usuario.nombre)):
        personas[u.rol].append({"id": u.id, "nombre": u.nombre})
    return {"nivel": esc.nivel_de(yo), "destinos": esc.destinos(yo), "reglas": esc.REGLAS, "personas": personas, "tipos": TIPOS_SOLICITUD}


@router.post("/traer")
def traer(db: Session = Depends(get_db), _=Depends(VER)):
    """Busca ahora en GLPI (además de la búsqueda periódica)."""
    try:
        r = esc.traer(db)
    except ErrorGLPI as e:
        db.rollback()
        raise HTTPException(400 if "activad" in str(e) or "configurada" in str(e) else 502, str(e))
    esc._estado.update(ultima=datetime.now(timezone.utc), resultado=r, error=None)
    return r


@router.post("", response_model=EscalamientoDetalle, status_code=201)
def crear(datos: EscalamientoIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    c = db.get(Caso, datos.caso_id) if datos.caso_id else None
    if datos.caso_id and not c:
        raise HTTPException(404, "Caso no encontrado")
    if c and c.anulado_en:
        raise HTTPException(409, f"{c.numero} está anulado: no se puede escalar")
    if not c:
        _cliente(db, datos.tipo, datos.cliente_id)
    para = _pase(db, datos, esc.destinos(yo), yo)
    e = Escalamiento(numero=esc.siguiente_numero(db), caso_id=c.id if c else None, tipo=datos.tipo, cliente_id=datos.cliente_id, nivel=datos.nivel, escala_id=yo.id, escala_nombre=yo.nombre, escala_nivel=yo.rol, titulo=" ".join(c.alerta.split())[:300] if c else datos.asunto, motivo=datos.motivo,
                     prioridad=datos.prioridad or (c.criticidad if c else None) or "Media", estado="PENDIENTE", origen="app", solicitud=datos.solicitud or None,
                     creador_id=yo.id, creador_nombre=yo.nombre, creado_en=datetime.now(timezone.utc))
    db.add(e)
    db.flush()
    db.refresh(e)
    if datos.nivel == "FABRICA":
        e.fabrica, e.fabrica_caso = datos.fabrica, datos.fabrica_caso or None
    esc.mover(db, e, yo, datos.nivel, f"Escalado a {NIVEL[datos.nivel]} desde {c.numero}" if c else f"Escalado a {NIVEL[datos.nivel]}: {datos.tipo[0].lower()}{datos.tipo[1:]}", para, inicial=True)
    esc.en_caso(db, e, yo, f"Escalado a {NIVEL[datos.nivel]}: {e.numero}")
    if datos.nivel != "FABRICA":
        avisos.escalamiento_nuevo(db, e)
    return _cerrar(db, e, yo)


@router.get("/{eid}", response_model=EscalamientoDetalle)
def obtener(eid: int, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Su novedad queda leída (la respuesta todavía la trae, para saber cuál era)."""
    e, n = _uno(db, eid), db.get(EscalamientoNovedad, (eid, yo.id))
    r = _salida(e, yo, EscalamientoDetalle, n.que if n else None)
    if n:    # solo la que se está mostrando: si llega otra en este instante, sigue sin leer
        db.execute(delete(EscalamientoNovedad).where(EscalamientoNovedad.escalamiento_id == eid, EscalamientoNovedad.usuario_id == yo.id,
                                                     EscalamientoNovedad.en == n.en).execution_options(synchronize_session=False))
        db.commit()
    return r


def _tomar(db: Session, e: Escalamiento, yo: Usuario):
    e.atiende_id, e.atiende_nombre = yo.id, yo.nombre
    esc.olvidar(db, e, "asignado")    # ya lo tomaron, aunque estuviera dirigido a otra persona
    e.tomado_en = e.tomado_en or datetime.now(timezone.utc)


@router.post("/{eid}/tomar", response_model=EscalamientoDetalle)
def tomar(eid: int, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    e = _gestiona(db, eid, yo)
    if e.estado == "EN_ATENCION" and e.atiende_id == yo.id:
        return _salida(e, yo, EscalamientoDetalle)
    if e.estado != "PENDIENTE":
        raise HTTPException(409, f"{e.numero} lo atiende {e.atiende_nombre}" if e.estado == "EN_ATENCION" else f"{e.numero} espera información de {e.escala_nombre}")
    _tomar(db, e, yo)
    e.estado = "EN_ATENCION"
    esc.nota(db, e, yo, "estado", "Lo tomó para atenderlo", True)
    return _cerrar(db, e, yo)


@router.post("/{eid}/escalar", response_model=EscalamientoDetalle)
def escalar(eid: int, datos: PaseIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Lo pasa a otro nivel de los que permite la matriz. A la fábrica no se envía nada: queda registrado con quién se abrió el caso."""
    e = _gestiona(db, eid, yo)
    _en_fabrica(e)
    para = _pase(db, datos, esc.destinos(yo, e), yo)
    if datos.nivel == "FABRICA":
        e.fabrica, e.fabrica_caso = datos.fabrica, datos.fabrica_caso or None
    esc.mover(db, e, yo, datos.nivel, datos.motivo, para)
    if datos.nivel != "FABRICA":
        avisos.escalamiento_nuevo(db, e)
    return _cerrar(db, e, yo)


@router.post("/{eid}/fabrica", response_model=EscalamientoDetalle)
def fabrica(eid: int, datos: FabricaIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Lo que respondió la fábrica (vuelve a Especialistas, a quien lo registra) o el número del caso abierto con ella."""
    e = _gestiona(db, eid, yo)
    if e.nivel != "FABRICA":
        raise HTTPException(409, f"{e.numero} no está en la fábrica: actualice la página")
    if not datos.texto and (not datos.caso or datos.caso == e.fabrica_caso):
        raise HTTPException(422, "Escriba lo que respondió la fábrica o el número del caso")
    if datos.caso and datos.caso != e.fabrica_caso:
        e.fabrica_caso = datos.caso
        esc.nota(db, e, yo, "estado", f"Caso en la fábrica: {datos.caso}", True)
    if datos.texto:
        if len(datos.texto) < 3:
            raise HTTPException(422, "Escriba lo que respondió la fábrica")
        ahora = datetime.now(timezone.utc)
        e.nivel, e.nivel_en, e.tomado_en, e.atiende_id, e.atiende_nombre = "ESPECIALISTA", ahora, ahora, yo.id, yo.nombre
        esc.nota(db, e, yo, "fabrica", datos.texto, True, de="FABRICA", a="ESPECIALISTA")
        esc.en_caso(db, e, yo, f"{e.numero}: respondió la fábrica, vuelve a Especialistas")
    return _cerrar(db, e, yo)


@router.post("/{eid}/liberar", response_model=EscalamientoDetalle)
def liberar(eid: int, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Vuelve a «Pendiente», p. ej. al cambiar de turno."""
    e = _gestiona(db, eid, yo, "EN_ATENCION")
    _en_fabrica(e)
    e.estado, e.atiende_id, e.atiende_nombre, e.tomado_en = "PENDIENTE", None, None, None
    esc.nota(db, e, yo, "estado", "Lo liberó: vuelve a quedar pendiente", True)
    return _cerrar(db, e, yo)


@router.post("/{eid}/devolver", response_model=EscalamientoDetalle)
def devolver(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Pide información a quien lo pasó. No cambia de nivel: al responder vuelve a quien lo atendía."""
    e = _gestiona(db, eid, yo, "PENDIENTE", "EN_ATENCION")
    _en_fabrica(e)
    if not e.atiende_nombre:
        _tomar(db, e, yo)
    e.estado = "DEVUELTO"
    esc.nota(db, e, yo, "devuelto", datos.texto, True)
    avisos.escalamiento_cambio(db, e, "devuelto", [e.escala_id] if e.escala_id not in (None, yo.id) else [])
    return _cerrar(db, e, yo)


@router.post("/{eid}/responder", response_model=EscalamientoDetalle)
def responder(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Entrega lo que faltaba: vuelve a quien lo atendía. Lo puede hacer otro analista, por los turnos."""
    e = _abierto(db, eid, "DEVUELTO")
    e.estado = "EN_ATENCION" if e.atiende_nombre else "PENDIENTE"
    esc.nota(db, e, yo, "respuesta", datos.texto, True)
    return _cerrar(db, e, yo)


@router.post("/{eid}/comentar", response_model=EscalamientoDetalle)
def comentar(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    e = _abierto(db, eid)
    esc.nota(db, e, yo, "comentario", datos.texto, True)
    return _cerrar(db, e, yo)


@router.post("/{eid}/resolver", response_model=EscalamientoDetalle)
def resolver(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    e = _gestiona(db, eid, yo)
    if not e.caso_id and not e.tipo:
        raise HTTPException(409, "Enlácelo primero con su alerta (WX…) o indique que es otra solicitud")
    if not e.atiende_nombre:
        _tomar(db, e, yo)
    e.estado, e.conclusion, e.resuelto_en = "RESUELTO", datos.texto, datetime.now(timezone.utc)
    esc.nota(db, e, yo, "conclusion", datos.texto, True)
    esc.en_caso(db, e, yo, f"{e.numero} resuelto por {yo.nombre}: {datos.texto}")
    avisos.escalamiento_cambio(db, e, "resuelto", sorted(esc.participantes(e) - {yo.id}))
    return _cerrar(db, e, yo)


@router.post("/{eid}/enlazar", response_model=EscalamientoDetalle)
def enlazar(eid: int, datos: EnlaceIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Para los que llegan de GLPI sin un número de alerta que sirva y las solicitudes que sí eran de una alerta. Cambiar un enlace ya hecho es de los revisores."""
    e = _uno(db, eid, True)
    if e.caso_id and (e.origen != "glpi" or not tiene(yo, "casos.revisar")):
        raise HTTPException(409, f"{e.numero} ya está enlazado con {e.caso_numero}")
    ns = esc.numeros(datos.numero)
    c = esc.buscar_caso(db, ns[0]) if len(ns) == 1 else None
    if not ns:
        raise HTTPException(422, "Escriba el número de la alerta, por ejemplo WX1234")
    if error := esc.motivo_sin_enlace(e, c, ns[0]):
        raise HTTPException(422, error)
    if e.caso_id == c.id:
        return _salida(e, yo, EscalamientoDetalle)
    if e.caso_id:
        esc.en_caso(db, e, yo, f"{e.numero} se enlazó con otra alerta: {c.numero}")
    era = f" (era: {e.tipo[0].lower()}{e.tipo[1:]})" if e.tipo else ""
    if not e.cliente:    # sin cliente nadie pudo elegir qué se le envía a este
        _sin_respuesta(e)
    esc.enlazar(db, e, c, yo)
    esc.nota(db, e, yo, "estado", f"Enlazado con {c.numero}{era}", True)
    return _cerrar(db, e, yo)


def _sin_respuesta(e: Escalamiento):
    """Al cambiar de cliente se descarta lo preparado para enviar: ni el texto ni los archivos pasan a otro."""
    e.respuesta = e.respuesta_por = None
    for a in e.adjuntos:
        a.incluir = False


@router.post("/{eid}/solicitud", response_model=EscalamientoDetalle)
def solicitud(eid: int, datos: SolicitudIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """No es de una alerta: indica qué es y de qué cliente (o interna). También corrige el tipo o el cliente mientras esté abierto."""
    e = _abierto(db, eid)
    if e.caso_id:
        raise HTTPException(409, f"{e.numero} es de la alerta {e.caso_numero}")
    if e.tipo and yo.id != e.creador_id and not esc.gestiona(e, yo):
        raise HTTPException(403, "Lo corrige quien lo creó o el nivel que lo tiene")
    if datos.cliente_id != e.cliente_id:
        if e.cliente_id and e.glpi_ticket_id:
            raise HTTPException(409, f"Su ticket de GLPI ya está en la entidad de {e.cliente.codigo}: no se puede cambiar de cliente")
        _sin_respuesta(e)
    _cliente(db, datos.tipo, datos.cliente_id)
    if (e.tipo, e.cliente_id) == (datos.tipo, datos.cliente_id):
        return _salida(e, yo, EscalamientoDetalle)
    e.tipo, e.cliente_id, e.sin_enlace = datos.tipo, datos.cliente_id, None
    db.flush()
    db.refresh(e, ["cliente_entidad"])
    esc.nota(db, e, yo, "estado", f"Es una solicitud sin alerta: {datos.tipo} · {e.cliente.codigo if e.cliente else 'interna, sin cliente'}", True)
    return _cerrar(db, e, yo)


@router.post("/{eid}/glpi", response_model=EscalamientoDetalle)
def reintentar(eid: int, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Crea el ticket que falta o vuelve a publicar lo que falló."""
    e = _uno(db, eid)
    if not esc.integrado():
        raise HTTPException(400, "Los escalamientos con GLPI no están activados (Configuración → GLPI)")
    return _cerrar(db, e, yo)


@router.post("/{eid}/reabrir", response_model=EscalamientoDetalle)
def reabrir(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    """El cliente volvió a responder: queda pendiente en el nivel que lo resolvió, con lo que dijo. Lo puede hacer el N1."""
    e = _abierto(db, eid, "RESUELTO")
    if e.caso and e.caso.anulado_en:
        raise HTTPException(409, f"{e.caso_numero} está anulado")
    esc.marcar_reapertura(db, e)
    e.estado = "PENDIENTE"
    if e.cliente:    # en una interna no hay cliente: queda en la conversación
        e.solicitud = datos.texto
    e.atiende_id = e.atiende_nombre = e.tomado_en = e.para_id = e.para_nombre = None
    esc.nota(db, e, yo, "reabierto", datos.texto, True)
    esc.en_caso(db, e, yo, f"{e.numero} reabierto por respuesta del cliente: {datos.texto}")    # las solicitudes no tienen caso
    avisos.escalamiento_nuevo(db, e, reabre=yo.nombre)
    return _cerrar(db, e, yo)


# ------------------------------------------------------------------ archivos y capturas
@router.post("/{eid}/adjuntos", response_model=EscalamientoDetalle, status_code=201)
def subir(eid: int, archivos: list[UploadFile], descripciones: list[str] = Form([]), db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """En cualquier estado: después de resolver se necesitan para la respuesta al cliente. Con GLPI van como documentos del ticket."""
    e = _uno(db, eid, True)
    try:
        datos = adjuntos.leer(e.adjuntos, archivos, None, descripciones, "escalamiento")
    except adjuntos.ErrorAdjunto as x:
        raise HTTPException(422, str(x))
    e.adjuntos += [EscalamientoAdjunto(subido_por_id=yo.id, subido_por=yo.nombre, incluir=False, **d) for d in datos]
    esc.nota(db, e, yo, "archivo", "Agregó " + ", ".join(d["nombre"] for d in datos))
    return _cerrar(db, e, yo)


def _adjunto(db: Session, eid: int, aid: int) -> EscalamientoAdjunto:
    a = db.get(EscalamientoAdjunto, aid)
    if not a or a.escalamiento_id != eid:
        raise HTTPException(404, "Archivo no encontrado")
    return a


@router.get("/{eid}/adjuntos/{aid}")
def descargar(eid: int, aid: int, db: Session = Depends(get_db), _=Depends(VER)):
    a = _adjunto(db, eid, aid)
    return Response(a.contenido, media_type=a.mime, headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(a.nombre)}",
        "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store"})


@router.patch("/{eid}/adjuntos/{aid}", response_model=EscalamientoDetalle)
def marcar(eid: int, aid: int, datos: AdjuntoIn, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    e, a = _uno(db, eid, True), _adjunto(db, eid, aid)
    if datos.incluir is not None and datos.incluir != a.incluir:
        if not tiene(yo, "casos.crear"):
            raise HTTPException(403, "Lo que va al cliente lo eligen los analistas")
        if a.tipo == "GESTION":
            raise HTTPException(422, "Es un correo guardado: es interno y no va en la respuesta al cliente")
        a.incluir = datos.incluir
        esc.nota(db, e, yo, "archivo", f"{a.nombre}: {'va' if a.incluir else 'no va'} en la respuesta al cliente")
    if "descripcion" in datos.model_fields_set:
        a.descripcion = (datos.descripcion or "").strip() or None
    db.commit()
    db.expire_all()
    return _salida(_uno(db, eid), yo, EscalamientoDetalle)


@router.delete("/{eid}/adjuntos/{aid}", response_model=EscalamientoDetalle)
def quitar(eid: int, aid: int, db: Session = Depends(get_db), yo: Usuario = Depends(VER)):
    """Quien lo subió o un revisor. Si ya está en el ticket de GLPI, allá se conserva."""
    e, a = _uno(db, eid, True), _adjunto(db, eid, aid)
    if a.subido_por_id != yo.id and not tiene(yo, "casos.revisar"):
        raise HTTPException(403, f"Lo subió {a.subido_por}: solo esa persona o un revisor lo puede quitar")
    esc.nota(db, e, yo, "archivo", f"Quitó {a.nombre} (SHA-256 {a.sha256[:16]}…)" + (f"; en GLPI queda el documento {a.glpi_documento_id}" if a.glpi_documento_id else ""))
    e.adjuntos.remove(a)
    db.commit()
    db.expire_all()
    return _salida(_uno(db, eid), yo, EscalamientoDetalle)


# ------------------------------------------------------------------ respuesta al cliente
def _para_responder(db: Session, eid: int, bloquear: bool = False) -> Escalamiento:
    e = _uno(db, eid, bloquear)
    if not e.caso_id and not e.tipo:
        raise HTTPException(409, "Enlácelo primero con su alerta (WX…) o indique que es otra solicitud: de ahí salen el cliente y sus destinatarios")
    if not e.cliente:
        raise HTTPException(409, f"{e.numero} es interno: no tiene un cliente al cual responder")
    return e


@router.get("/{eid}/respuesta")
def ver_respuesta(eid: int, db: Session = Depends(get_db), _=Depends(ANALISTA)):
    return correo.preparar_respuesta(db, _para_responder(db, eid))


@router.put("/{eid}/respuesta")
def guardar_respuesta(eid: int, datos: RespuestaIn, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    e = _para_responder(db, eid, True)
    if "solicitud" in datos.model_fields_set:
        e.solicitud = datos.solicitud or None
    if (datos.texto or None) != e.respuesta:
        e.respuesta, e.respuesta_por = datos.texto or None, yo.nombre if datos.texto else None
    db.commit()
    db.expire_all()
    return correo.preparar_respuesta(db, _para_responder(db, eid))


@router.post("/{eid}/respuesta.eml")
def generar_respuesta(eid: int, confirmar: bool = False, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    """Borrador para Outlook. No envía nada; queda registrado quién lo generó, para quién y con qué texto."""
    e = _para_responder(db, eid, True)
    if not e.respuesta:
        raise HTTPException(409, "Guarde primero el texto de la respuesta")
    d = correo.preparar_respuesta(db, e)
    if d["bloqueos"]:
        raise HTTPException(422, ". ".join(d["bloqueos"]))
    if d["advertencias"] and not confirmar:
        raise HTTPException(409, "Confirme las advertencias: " + ". ".join(d["advertencias"]))
    contenido = correo.borrador_respuesta(e, d)
    texto = f"Borrador de respuesta al cliente. Para: {', '.join(d['para'])}. CC: {', '.join(d['cc']) or 'ninguno'}"
    if d["archivos"]:
        texto += "\nArchivos: " + ", ".join(x["nombre"] for x in d["archivos"])
    if d["advertencias"]:
        texto += "\nAdvertencias aceptadas: " + "; ".join(d["advertencias"])
    esc.en_caso(db, e, yo, f"{e.numero}: {texto[0].lower()}{texto[1:]}")
    esc.nota(db, e, yo, "correo", f"{texto}\n\n{e.respuesta}")
    db.commit()
    return Response(contenido, media_type="message/rfc822",
                    headers={"Content-Disposition": f'attachment; filename="{e.caso_numero or e.numero}_{e.cliente.codigo}_respuesta.eml"'})
