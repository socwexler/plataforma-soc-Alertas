"""Bandeja «Escalamientos a N2»: lo que el N1 pasa al N2 sobre una alerta ya reportada. Interno: el CISO no la ve."""
from datetime import datetime, timedelta, timezone
from typing import Literal

from urllib.parse import quote

from fastapi import APIRouter, Depends, Form, HTTPException, Response, UploadFile
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from .. import adjuntos, avisos, correo, escalamientos as esc
from ..db import get_db
from ..glpi import ErrorGLPI
from ..models import Caso, Escalamiento, EscalamientoAdjunto, Usuario
from ..schemas import AdjuntoIn, EnlaceIn, EscalamientoDetalle, EscalamientoIn, EscalamientoOut, RespuestaIn, TextoIn
from ..security import requiere, tiene

router = APIRouter(prefix="/api/escalamientos", tags=["escalamientos"])
PRIORIDAD = {"Crítica": 0, "Alta": 1, "Media": 2, "Baja": 3}
VISTAS = {"abiertos": esc.ABIERTOS, "devueltos": ("DEVUELTO",), "resueltos": ("RESUELTO",)}
ANALISTA, REVISOR = requiere("casos.crear"), requiere("casos.revisar")


def _salida(e: Escalamiento, modelo=EscalamientoOut, yo: Usuario | None = None):
    ahora, inicio = datetime.now(timezone.utc), e.reabierto_en or e.creado_en
    m = lambda a, b: max(int((b - a).total_seconds() // 60), 0)  # noqa: E731
    return modelo.model_validate(e).model_copy(update={
        "novedad": e.novedad if yo and yo.id == e.creador_id else None,    # solo le interesa a quien lo escaló
        "minutos_tomar": m(inicio, e.tomado_en or e.resuelto_en or ahora), "minutos_total": m(inicio, e.resuelto_en or ahora)})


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


def _cerrar(db: Session, e: Escalamiento):
    """Guarda, publica en GLPI y devuelve el detalle. Una falla de GLPI no deshace lo hecho: queda en glpi_error."""
    db.commit()
    esc.publicar(db, e)
    db.expire_all()
    return _salida(_uno(db, e.id), EscalamientoDetalle)


@router.get("")
def listar(vista: Literal["abiertos", "devueltos", "sin_enlazar", "resueltos", "todos", "sin_leer"] = "abiertos", cliente_id: int | None = None,
           caso_id: int | None = None, mios: bool = False, q: str | None = None, pagina: int = 1, tamano: int = 50,
           db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    f = []
    if vista in VISTAS:
        f.append(Escalamiento.estado.in_(VISTAS[vista]))
    elif vista == "sin_enlazar":
        f += [Escalamiento.caso_id.is_(None), Escalamiento.estado != "RESUELTO"]
    sin_leer = (Escalamiento.creador_id == yo.id) & Escalamiento.novedad.is_not(None)
    if vista == "sin_leer":
        f.append(sin_leer)
    if caso_id:
        f.append(Escalamiento.caso_id == caso_id)
    if cliente_id:
        f.append(func.coalesce(Caso.cliente_id, Escalamiento.cliente_id) == cliente_id)
    if mios:
        f.append(or_(Escalamiento.creador_id == yo.id, Escalamiento.atiende_id == yo.id))
    if q and q.strip():
        t = q.strip()
        f.append(or_(Escalamiento.numero.ilike(f"%{t}%"), Escalamiento.titulo.ilike(f"%{t}%"), Caso.numero.ilike(f"%{t}%"),
                     *([Escalamiento.glpi_ticket_id == int(t)] if t.isdigit() and len(t) < 10 else [])))
    base = select(Escalamiento).outerjoin(Caso, Caso.id == Escalamiento.caso_id).where(*f)
    total = db.scalar(select(func.count()).select_from(base.with_only_columns(Escalamiento.id).subquery()))
    urgencia = [Escalamiento.prioridad == p for p in PRIORIDAD]
    orden = ([x.desc() for x in urgencia] + [Escalamiento.creado_en.asc()]) if vista not in ("resueltos", "todos", "sin_leer") else [Escalamiento.creado_en.desc()]
    filas = db.scalars(base.order_by(*orden, Escalamiento.id).offset((max(pagina, 1) - 1) * tamano).limit(min(max(tamano, 1), 200))).unique().all()
    cuenta = dict(db.execute(select(Escalamiento.estado, func.count()).group_by(Escalamiento.estado)).all())
    desde = datetime.now(timezone.utc) - timedelta(days=30)
    inicio = func.coalesce(Escalamiento.reabierto_en, Escalamiento.creado_en)
    minutos = lambda col: func.avg(func.extract("epoch", col - inicio) / 60)  # noqa: E731
    tomar, resolver = (db.scalar(select(minutos(c)).where(c.is_not(None), inicio >= desde))
                       for c in (Escalamiento.tomado_en, Escalamiento.resuelto_en))
    return {
        "total": total, "items": [_salida(e, yo=yo) for e in filas],
        "resumen": {"pendientes": cuenta.get("PENDIENTE", 0), "en_atencion": cuenta.get("EN_ATENCION", 0), "devueltos": cuenta.get("DEVUELTO", 0),
                    "sin_enlazar": db.scalar(select(func.count()).select_from(Escalamiento).where(Escalamiento.caso_id.is_(None), Escalamiento.estado != "RESUELTO")),
                    "sin_leer": db.scalar(select(func.count()).select_from(Escalamiento).where(sin_leer)),
                    "promedio_tomar": round(tomar) if tomar is not None else None, "promedio_resolver": round(resolver) if resolver is not None else None},
        "integracion": esc.estado(),
    }


@router.post("/traer")
def traer(db: Session = Depends(get_db), _=Depends(ANALISTA)):
    """Busca ahora en GLPI (además de la búsqueda periódica)."""
    try:
        r = esc.traer(db)
    except ErrorGLPI as e:
        db.rollback()
        raise HTTPException(400 if "activad" in str(e) or "configurada" in str(e) else 502, str(e))
    esc._estado.update(ultima=datetime.now(timezone.utc), resultado=r, error=None)
    return r


@router.post("", response_model=EscalamientoDetalle, status_code=201)
def crear(datos: EscalamientoIn, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    c = db.get(Caso, datos.caso_id)
    if not c:
        raise HTTPException(404, "Caso no encontrado")
    if c.anulado_en:
        raise HTTPException(409, f"{c.numero} está anulado: no se puede escalar")
    e = Escalamiento(numero=esc.siguiente_numero(db), caso_id=c.id, titulo=" ".join(c.alerta.split())[:300], motivo=datos.motivo,
                     prioridad=datos.prioridad or c.criticidad or "Media", estado="PENDIENTE", origen="app", solicitud=datos.solicitud or None,
                     creador_id=yo.id, creador_nombre=yo.nombre, creado_en=datetime.now(timezone.utc))
    db.add(e)
    db.flush()
    db.refresh(e)
    esc.nota(db, e, yo, "estado", f"Escalado a N2 desde {c.numero}")
    esc.en_caso(db, e, yo, f"Escalado a N2: {e.numero}")
    avisos.escalamiento_nuevo(db, e)
    return _cerrar(db, e)


@router.get("/{eid}", response_model=EscalamientoDetalle)
def obtener(eid: int, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    """Si lo abre quien lo escaló, la novedad del N2 queda leída (la respuesta todavía la trae, para saber cuál era)."""
    e = _uno(db, eid)
    r = _salida(e, EscalamientoDetalle, yo)
    if r.novedad:    # solo la que se está mostrando: si llega otra en este instante, sigue sin leer
        db.execute(update(Escalamiento).where(Escalamiento.id == eid, Escalamiento.novedad_en == e.novedad_en)
                   .values(novedad=None, novedad_en=None).execution_options(synchronize_session=False))
        db.commit()
    return r


def _tomar(e: Escalamiento, yo: Usuario):
    e.atiende_id, e.atiende_nombre = yo.id, yo.nombre
    e.tomado_en = e.tomado_en or datetime.now(timezone.utc)


@router.post("/{eid}/tomar", response_model=EscalamientoDetalle)
def tomar(eid: int, db: Session = Depends(get_db), yo: Usuario = Depends(REVISOR)):
    e = _abierto(db, eid)
    if e.estado == "EN_ATENCION" and e.atiende_id == yo.id:
        return _salida(e, EscalamientoDetalle)
    if e.estado != "PENDIENTE":
        raise HTTPException(409, f"{e.numero} lo atiende {e.atiende_nombre}" if e.estado == "EN_ATENCION" else f"{e.numero} está devuelto al N1")
    _tomar(e, yo)
    e.estado = "EN_ATENCION"
    esc.nota(db, e, yo, "estado", "Lo tomó para atenderlo", True)
    return _cerrar(db, e)


@router.post("/{eid}/liberar", response_model=EscalamientoDetalle)
def liberar(eid: int, db: Session = Depends(get_db), yo: Usuario = Depends(REVISOR)):
    """Vuelve a «Pendiente», p. ej. al cambiar de turno."""
    e = _abierto(db, eid, "EN_ATENCION")
    e.estado, e.atiende_id, e.atiende_nombre, e.tomado_en = "PENDIENTE", None, None, None
    esc.nota(db, e, yo, "estado", "Lo liberó: vuelve a quedar pendiente", True)
    return _cerrar(db, e)


@router.post("/{eid}/devolver", response_model=EscalamientoDetalle)
def devolver(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(REVISOR)):
    e = _abierto(db, eid, "PENDIENTE", "EN_ATENCION")
    if not e.atiende_nombre:
        _tomar(e, yo)
    e.estado = "DEVUELTO"
    esc.nota(db, e, yo, "devuelto", datos.texto, True)
    avisos.escalamiento_cambio(db, e, "devuelto")
    return _cerrar(db, e)


@router.post("/{eid}/responder", response_model=EscalamientoDetalle)
def responder(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    """El N1 entrega lo que faltaba: vuelve a quien lo atendía. Lo puede hacer otro analista, por los turnos."""
    e = _abierto(db, eid, "DEVUELTO")
    e.estado = "EN_ATENCION" if e.atiende_nombre else "PENDIENTE"
    esc.nota(db, e, yo, "respuesta", datos.texto, True)
    return _cerrar(db, e)


@router.post("/{eid}/comentar", response_model=EscalamientoDetalle)
def comentar(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    e = _abierto(db, eid)
    esc.nota(db, e, yo, "comentario", datos.texto, True)
    return _cerrar(db, e)


@router.post("/{eid}/resolver", response_model=EscalamientoDetalle)
def resolver(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(REVISOR)):
    e = _abierto(db, eid)
    if not e.caso_id:
        raise HTTPException(409, "Enlácelo primero con su alerta (WX…): la conclusión queda en ella")
    if not e.atiende_nombre:
        _tomar(e, yo)
    e.estado, e.conclusion, e.resuelto_en = "RESUELTO", datos.texto, datetime.now(timezone.utc)
    esc.nota(db, e, yo, "conclusion", datos.texto, True)
    esc.en_caso(db, e, yo, f"{e.numero} resuelto por {yo.nombre}: {datos.texto}")
    avisos.escalamiento_cambio(db, e, "resuelto")
    return _cerrar(db, e)


@router.post("/{eid}/enlazar", response_model=EscalamientoDetalle)
def enlazar(eid: int, datos: EnlaceIn, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    """Para los que llegan de GLPI sin un número de alerta que sirva. Cambiar un enlace ya hecho es de los revisores."""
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
        return _salida(e, EscalamientoDetalle)
    if e.caso_id:
        esc.en_caso(db, e, yo, f"{e.numero} se enlazó con otra alerta: {c.numero}")
    esc.enlazar(db, e, c, yo)
    esc.nota(db, e, yo, "estado", f"Enlazado con {c.numero}", True)
    return _cerrar(db, e)


@router.post("/{eid}/glpi", response_model=EscalamientoDetalle)
def reintentar(eid: int, db: Session = Depends(get_db), _=Depends(ANALISTA)):
    """Crea el ticket que falta o vuelve a publicar lo que falló."""
    e = _uno(db, eid)
    if not esc.integrado():
        raise HTTPException(400, "Los escalamientos con GLPI no están activados (Configuración → GLPI)")
    return _cerrar(db, e)


@router.post("/{eid}/reabrir", response_model=EscalamientoDetalle)
def reabrir(eid: int, datos: TextoIn, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    """El cliente volvió a responder: queda pendiente para el N2, con lo que dijo el cliente. Lo puede hacer el N1."""
    e = _abierto(db, eid, "RESUELTO")
    if e.caso and e.caso.anulado_en:
        raise HTTPException(409, f"{e.caso_numero} está anulado")
    esc.marcar_reapertura(db, e)
    e.estado, e.solicitud = "PENDIENTE", datos.texto
    e.atiende_id = e.atiende_nombre = e.tomado_en = None
    esc.nota(db, e, yo, "reabierto", datos.texto, True)
    esc.en_caso(db, e, yo, f"{e.numero} reabierto por respuesta del cliente: {datos.texto}")
    avisos.escalamiento_nuevo(db, e, reabre=yo.nombre)
    return _cerrar(db, e)


# ------------------------------------------------------------------ archivos y capturas
@router.post("/{eid}/adjuntos", response_model=EscalamientoDetalle, status_code=201)
def subir(eid: int, archivos: list[UploadFile], descripciones: list[str] = Form([]), db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    """En cualquier estado: después de resolver se necesitan para la respuesta al cliente. Con GLPI van como documentos del ticket."""
    e = _uno(db, eid, True)
    try:
        datos = adjuntos.leer(e.adjuntos, archivos, None, descripciones, "escalamiento")
    except adjuntos.ErrorAdjunto as x:
        raise HTTPException(422, str(x))
    e.adjuntos += [EscalamientoAdjunto(subido_por_id=yo.id, subido_por=yo.nombre, incluir=False, **d) for d in datos]
    esc.nota(db, e, yo, "archivo", "Agregó " + ", ".join(d["nombre"] for d in datos))
    return _cerrar(db, e)


def _adjunto(db: Session, eid: int, aid: int) -> EscalamientoAdjunto:
    a = db.get(EscalamientoAdjunto, aid)
    if not a or a.escalamiento_id != eid:
        raise HTTPException(404, "Archivo no encontrado")
    return a


@router.get("/{eid}/adjuntos/{aid}")
def descargar(eid: int, aid: int, db: Session = Depends(get_db), _=Depends(ANALISTA)):
    a = _adjunto(db, eid, aid)
    return Response(a.contenido, media_type=a.mime, headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(a.nombre)}",
        "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store"})


@router.patch("/{eid}/adjuntos/{aid}", response_model=EscalamientoDetalle)
def marcar(eid: int, aid: int, datos: AdjuntoIn, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    e, a = _uno(db, eid, True), _adjunto(db, eid, aid)
    if datos.incluir is not None and datos.incluir != a.incluir:
        if a.tipo == "GESTION":
            raise HTTPException(422, "Es un correo guardado: es interno y no va en la respuesta al cliente")
        a.incluir = datos.incluir
        esc.nota(db, e, yo, "archivo", f"{a.nombre}: {'va' if a.incluir else 'no va'} en la respuesta al cliente")
    if "descripcion" in datos.model_fields_set:
        a.descripcion = (datos.descripcion or "").strip() or None
    db.commit()
    db.expire_all()
    return _salida(_uno(db, eid), EscalamientoDetalle)


@router.delete("/{eid}/adjuntos/{aid}", response_model=EscalamientoDetalle)
def quitar(eid: int, aid: int, db: Session = Depends(get_db), yo: Usuario = Depends(ANALISTA)):
    """Quien lo subió o un revisor. Si ya está en el ticket de GLPI, allá se conserva."""
    e, a = _uno(db, eid, True), _adjunto(db, eid, aid)
    if a.subido_por_id != yo.id and not tiene(yo, "casos.revisar"):
        raise HTTPException(403, f"Lo subió {a.subido_por}: solo esa persona o un N2 lo puede quitar")
    esc.nota(db, e, yo, "archivo", f"Quitó {a.nombre} (SHA-256 {a.sha256[:16]}…)" + (f"; en GLPI queda el documento {a.glpi_documento_id}" if a.glpi_documento_id else ""))
    e.adjuntos.remove(a)
    db.commit()
    db.expire_all()
    return _salida(_uno(db, eid), EscalamientoDetalle)


# ------------------------------------------------------------------ respuesta al cliente
def _para_responder(db: Session, eid: int, bloquear: bool = False) -> Escalamiento:
    e = _uno(db, eid, bloquear)
    if not e.caso_id:
        raise HTTPException(409, "Enlácelo primero con su alerta (WX…): de ella salen el cliente y sus destinatarios")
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
                    headers={"Content-Disposition": f'attachment; filename="{e.caso_numero}_{e.cliente.codigo}_respuesta.eml"'})
