"""Presentación gerencial: la operación completa para la jefatura del área. Interna, solo Líder y Administrador (`gerencial.ver`).

Entrega los casos vigentes de los últimos meses en filas compactas y la página calcula (`frontend/src/gerencial/calculo.js`):
así cambiar de mes, de cliente o abrir un detalle es inmediato. Se cuenta igual que el tablero: por `fecha_bitacora` y con el SLA
de `sla.py`. Lleva nombres de clientes y SLA: nada de aquí va en lo que ve un cliente. Los analistas van como un número sin
nombre (solo para saber cuántas personas participaron), y no salen análisis, registros, IP ni números de caso.
"""
from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Response
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import CRITICIDADES, NIVELES_CALIDAD, VIGENTE, Caso, Cliente, Escalamiento, Evaluacion, Tactica
from ..pantallas import _tapar_ip, paises_de
from ..security import requiere
from ..sla import CON_TIEMPO, MINUTOS, dentro
from . import calidad

router = APIRouter(prefix="/api/gerencial", tags=["gerencial"])
MESES = 25      # este año y el anterior completos, para poder comparar


class _Indice:
    """Lista de valores distintos: en cada fila va solo su posición."""

    def __init__(self):
        self.lista, self.pos = [], {}

    def __call__(self, v):
        if v is None:
            return None
        if v not in self.pos:
            self.pos[v] = len(self.lista)
            self.lista.append(v)
        return self.pos[v]


@router.get("")
def datos(respuesta: Response, db: Session = Depends(get_db), _=Depends(requiere("gerencial.ver"))):
    respuesta.headers["Cache-Control"] = "private, no-store"
    hoy = datetime.now(ZoneInfo(settings.zona_horaria)).date()
    n = hoy.year * 12 + hoy.month - 1 - (MESES - 1)
    base = date(n // 12, n % 12 + 1, 1)
    dia = lambda d: (d - base).days  # noqa: E731
    rango = [VIGENTE, Caso.fecha_bitacora.between(base, hoy)]

    clientes = list(db.scalars(select(Cliente).order_by(Cliente.codigo)))
    pos = {c.id: i for i, c in enumerate(clientes)}
    tacticas = db.execute(select(Tactica.id, Tactica.nombre).order_by(Tactica.orden)).all()
    pos_t = {t: i for i, (t, _n) in enumerate(tacticas)}
    pos_c = {c: i for i, c in enumerate(CRITICIDADES)}
    alertas, paises, personas, geo = _Indice(), _Indice(), _Indice(), {}

    local = func.timezone(settings.zona_horaria, Caso.fecha_evento)
    hora = func.extract("isodow", local) * 24 - 24 + func.extract("hour", local)     # 0 = lunes a las 00 h
    casos = []
    for d, cli, serv, crit, tac, al, mi, ok, retro, h, g, an in db.execute(
            select(Caso.fecha_bitacora, Caso.cliente_id, Caso.servicio, Caso.criticidad, Caso.tactica_id, Caso.alerta,
                   case((CON_TIEMPO, MINUTOS)), dentro(), Caso.estado != "SIN_RETRO", hora, Caso.geolocalizacion, Caso.analista_id)
            .where(*rango).order_by(Caso.fecha_bitacora, Caso.id)):
        if g not in geo:
            geo[g] = [paises(p["pais"]) for p in paises_de(g)]
        casos.append([dia(d), pos[cli], int(serv == "NOC"), pos_c.get(crit), pos_t.get(tac), alertas(_tapar_ip(al)),
                      None if mi is None else round(float(mi), 2), None if mi is None else int(ok), int(retro),
                      None if h is None else int(h), geo[g], personas(an)])

    zona = func.timezone(settings.zona_horaria, Escalamiento.creado_en)
    escal = [[dia(d.date()), pos.get(e.cliente.id) if e.cliente else None, e.estado]
             for e, d in db.execute(select(Escalamiento, zona).where(func.date(zona) >= base).order_by(Escalamiento.id)).unique()]

    # cada caso cuenta una vez, con su evaluación más seria (como en Gestión de calidad)
    peor = select(Evaluacion.caso_id, func.max(calidad.ORDEN).label("orden")).where(calidad.ACTIVA).group_by(Evaluacion.caso_id).subquery()
    evaluados = [[dia(d), pos[cli], int(o)] for d, cli, o in
                 db.execute(select(Caso.fecha_bitacora, Caso.cliente_id, peor.c.orden).join(peor, peor.c.caso_id == Caso.id).where(*rango))]

    return {
        "hoy": dia(hoy), "base": base, "objetivos": settings.sla_objetivos, "aviso_contrato": settings.contrato_aviso_dias,
        "clientes": [{"codigo": c.codigo, "nombre": c.nombre, "activo": c.activo, "noc": c.servicio_noc,
                      "contrato_fin": dia(c.contrato_fin) if c.contrato_fin else None} for c in clientes],
        "criticidades": CRITICIDADES, "tacticas": [x for _t, x in tacticas], "alertas": alertas.lista, "paises": paises.lista,
        "niveles": NIVELES_CALIDAD, "casos": casos, "escalamientos": escal, "calidad": evaluados,
    }
