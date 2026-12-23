"""Gestión de calidad: evaluación de los casos que reportan los N1 y resultados por analista.

Es información interna sobre el desempeño de las personas: cada N1 ve solo la suya, el CISO no la ve y nunca va en
informes, correos al cliente, GLPI, el seguimiento del caso ni en la consulta externa. La evaluación se crea en `casos.revisar`."""
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from ..auditoria import registrar
from ..db import get_db
from ..models import VIGENTE, Caso, Cliente, Evaluacion, NIVELES_CALIDAD, Seguimiento, Usuario
from ..schemas import EvaluacionOut, MotivoIn
from ..security import requiere, tiene, usuario_actual
from .tablero import _rango

router = APIRouter(prefix="/api", tags=["calidad"])
ACTIVA = Evaluacion.retirada_en.is_(None)
ORDEN = case({n: i for i, n in enumerate(NIVELES_CALIDAD)}, value=Evaluacion.nivel)   # 0 Conforme … 3 No conformidad
MAX_LISTA = 300


def retirar(e: Evaluacion, yo: Usuario, motivo: str):
    """No se borra: deja de contar y queda quién, cuándo y por qué."""
    e.retirada_en, e.retirada_por, e.retirada_motivo = datetime.now(timezone.utc), yo.nombre, motivo


def ultima(db: Session, caso_id: int) -> Evaluacion | None:
    return db.scalar(select(Evaluacion).where(Evaluacion.caso_id == caso_id, ACTIVA).order_by(Evaluacion.id.desc()).limit(1))


@router.get("/casos/{cid}/evaluaciones", response_model=list[EvaluacionOut])
def del_caso(cid: int, db: Session = Depends(get_db), yo: Usuario = Depends(usuario_actual)):
    """Evaluaciones del caso. El analista dueño ve las suyas (y quedan como vistas); los demás N1 y el CISO, ninguna."""
    c = db.get(Caso, cid)
    if not c:
        raise HTTPException(404, "Caso no encontrado")
    propio, revisor = c.analista_id == yo.id, tiene(yo, "calidad.ver")
    if not propio and not revisor:
        return []
    q = select(Evaluacion).where(Evaluacion.caso_id == cid).order_by(Evaluacion.id.desc())
    filas = db.scalars(q if revisor and not propio else q.where(ACTIVA)).all()
    if propio and any(e.vista_en is None for e in filas):
        for e in filas:
            e.vista_en = e.vista_en or datetime.now(timezone.utc)
        db.commit()
    return filas


@router.post("/calidad/evaluaciones/{eid}/retirar", status_code=204)
def retirar_evaluacion(eid: int, datos: MotivoIn, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("calidad.ver"))):
    """Quita una evaluación registrada por error: quien la hizo, el Líder o el Administrador."""
    e = db.get(Evaluacion, eid)
    if not e:
        raise HTTPException(404, "Evaluación no encontrada")
    c = db.get(Caso, e.caso_id, with_for_update={"of": Caso})
    db.refresh(e)
    if e.retirada_en:
        raise HTTPException(409, "La evaluación ya fue retirada")
    if c.analista_id == yo.id:
        raise HTTPException(403, "No puede retirar una evaluación de un caso propio")
    if e.evaluador_id != yo.id and not tiene(yo, "usuarios.admin"):
        raise HTTPException(403, "Solo quien hizo la evaluación, el Líder o el Administrador pueden retirarla")
    vigente = ultima(db, c.id)
    retirar(e, yo, datos.motivo)
    if vigente is e and c.revision in ("REVISADO", "OBSERVADO"):   # era la calificación actual: hay que volver a evaluarlo
        db.flush()
        # un caso importado no tiene revisión obligatoria: sin evaluaciones vuelve a su estado inicial
        libre = c.origen == "migracion" and ultima(db, c.id) is None
        c.revision, c.revisado_por, c.revisado_en = None if libre else "PENDIENTE", None, None
        db.add(Seguimiento(caso_id=c.id, autor_id=yo.id, autor_nombre=yo.nombre, tipo="revision",
                           comentario="Se retiró la revisión" + ("" if libre else ": vuelve a quedar por revisar")))
    registrar(db, yo, "retirar", f"una evaluación de calidad de {c.numero}", datos.motivo)
    db.commit()


@router.get("/calidad")
def resultados(
    desde: date | None = None,
    hasta: date | None = None,
    cliente_id: int | None = None,
    servicio: str | None = None,
    analista_id: int | None = None,
    nivel: str | None = None,
    db: Session = Depends(get_db),
    yo: Usuario = Depends(usuario_actual),
):
    """Resultados por analista. Cada caso cuenta una vez, con su evaluación más seria: corregirlo no la borra.
    Un N1 recibe solo sus casos, pida lo que pida."""
    todos = tiene(yo, "calidad.ver")
    if not todos and not tiene(yo, "casos.crear"):
        raise HTTPException(403, "No tiene permiso para ver la gestión de calidad")
    if nivel and nivel not in NIVELES_CALIDAD[1:]:
        raise HTTPException(422, "Nivel no válido")
    desde, hasta = _rango(desde, hasta)
    F = [VIGENTE, Caso.fecha_bitacora >= desde, Caso.fecha_bitacora <= hasta]
    if cliente_id:
        F.append(Caso.cliente_id == cliente_id)
    if servicio:
        F.append(Caso.servicio == servicio)
    if not todos:
        analista_id = yo.id
        F.append(Caso.analista_id == yo.id)
    G = [*F, Caso.analista_id == analista_id] if analista_id else F   # el detalle; la tabla de analistas usa F

    peor = select(Evaluacion.caso_id, func.max(ORDEN).label("orden")).where(ACTIVA).group_by(Evaluacion.caso_id).subquery()
    cuenta = [func.count(peor.c.orden).filter(peor.c.orden == i) for i in range(len(NIVELES_CALIDAD))]
    # los reportó un N1 en la plataforma, o son importados que alguien evaluó (los demás importados no cuentan)
    medidas = (func.count().filter(Caso.revision.is_not(None)), func.count(peor.c.orden), *cuenta,
               func.count().filter(Caso.revision == "PENDIENTE"))

    def fila(r):
        return {"reportados": r[0], "evaluados": r[1], **dict(zip(NIVELES_CALIDAD, r[2:6])), "pendientes": r[6]}

    base = lambda *c: select(*c).select_from(Caso).outerjoin(peor, peor.c.caso_id == Caso.id)  # noqa: E731
    resumen = fila(db.execute(base(*medidas).where(*G)).one())

    motivos = {}
    for uid, m, n in db.execute(select(Caso.analista_id, Evaluacion.motivo, func.count()).join(Evaluacion, Evaluacion.caso_id == Caso.id)
                                .where(*F, ACTIVA, Evaluacion.nivel != "CONFORME").group_by(Caso.analista_id, Evaluacion.motivo)):
        motivos.setdefault(uid, {})[m] = n
    por_motivo: dict[str, int] = {}
    for uid, x in motivos.items():
        if not analista_id or uid == analista_id:
            for m, n in x.items():
                por_motivo[m] = por_motivo.get(m, 0) + n

    analistas = []
    if todos:
        for r in db.execute(base(Usuario.id, Usuario.nombre, *medidas).join(Usuario, Usuario.id == Caso.analista_id)
                            .where(*F, (Caso.revision.is_not(None)) | (peor.c.orden.is_not(None))).group_by(Usuario.id, Usuario.nombre)):
            x = motivos.get(r[0]) or {}
            analistas.append({"id": r[0], "nombre": r[1], **fila(r[2:]),
                              "motivo": min(x, key=lambda m: (-x[m], m)) if x else None})
        analistas.sort(key=lambda a: (-a["NO_CONFORMIDAD"], -a["MEJORA"], -a["ACOMPANAMIENTO"], a["nombre"]))

    H = [*G, ACTIVA, Evaluacion.nivel == nivel if nivel else Evaluacion.nivel != "CONFORME"]
    lista = db.execute(select(Evaluacion, Caso.numero, Caso.alerta, Caso.criticidad, Caso.revision, Cliente.codigo, Usuario.nombre)
                       .join(Caso, Caso.id == Evaluacion.caso_id).join(Cliente, Cliente.id == Caso.cliente_id)
                       .outerjoin(Usuario, Usuario.id == Caso.analista_id)
                       .where(*H).order_by(Evaluacion.id.desc()).limit(MAX_LISTA)).all()
    return {
        "desde": desde, "hasta": hasta, "propio": not todos, "resumen": resumen, "por_analista": analistas,
        "por_motivo": [{"motivo": m, "total": n} for m, n in sorted(por_motivo.items(), key=lambda x: (-x[1], x[0]))],
        "total_evaluaciones": db.scalar(select(func.count()).select_from(Evaluacion).join(Caso, Caso.id == Evaluacion.caso_id).where(*H)),
        "evaluaciones": [{"id": e.id, "caso_id": e.caso_id, "numero": num, "cliente": cod, "alerta": al, "criticidad": cr, "analista": an,
                          "nivel": e.nivel, "motivo": e.motivo, "comentario": e.comentario, "devuelto": e.devuelto,
                          "corregido": e.devuelto and rev != "OBSERVADO", "evaluador": e.evaluador_nombre,
                          "creado_en": e.creado_en, "vista_en": e.vista_en} for e, num, al, cr, rev, cod, an in lista],
    }
