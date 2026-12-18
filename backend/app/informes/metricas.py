"""Métricas de casos para el informe: periodo actual y los dos anteriores."""
import re
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import VIGENTE, Caso, Cliente, Tactica
from ..sla import CON_TIEMPO, MINUTOS, dentro as dentro_sla
from .paises import pais_es
from .periodos import etiqueta, etiqueta_corta, ultimos

TZ = ZoneInfo(settings.zona_horaria)
CRITICIDADES = ["Crítica", "Alta", "Media", "Baja"]


def _rango(ini: date, fin: date):
    return (Caso.fecha_bitacora >= ini, Caso.fecha_bitacora <= fin)


def _periodo(db: Session, base: list, ini: date, fin: date) -> dict:
    F = [*base, *_rango(ini, fin)]
    total, con_retro, mediana, con_tiempo, dentro = db.execute(select(
        func.count(), func.count().filter(Caso.estado != "SIN_RETRO"),
        func.percentile_cont(0.5).within_group(MINUTOS).filter(CON_TIEMPO),
        func.count().filter(CON_TIEMPO), func.count().filter(dentro_sla()),
    ).where(*F)).one()
    crit = dict(db.execute(select(Caso.criticidad, func.count()).where(*F).group_by(Caso.criticidad)).all())
    tac = {(nombre or "Sin táctica"): cuenta for nombre, cuenta in db.execute(
        select(Tactica.nombre, func.count())
        .select_from(Caso).outerjoin(Tactica, Tactica.id == Caso.tactica_id).where(*F)
        .group_by(Tactica.nombre)).all()}
    return {
        "inicio": ini.isoformat(), "fin": fin.isoformat(), "etiqueta": etiqueta(ini, fin), "corta": etiqueta_corta(ini, fin),
        "total": total, "criticidad": {c: crit.get(c, 0) for c in CRITICIDADES},
        "con_retro": con_retro, "sin_retro": total - con_retro,
        "mediana_minutos": round(mediana) if mediana is not None else None,
        "con_tiempo": con_tiempo, "dentro_sla": dentro, "tacticas": tac,
    }


_IP = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")
MAX_ANEXO = 400
MAX_EVENTOS = 6000   # eventos de los tres periodos en la presentación; con más, solo las cifras del periodo actual


def _detalle(db: Session, F: list, ini: date, fin: date) -> dict:
    """Comportamiento del periodo actual para el informe ejecutivo. Se congela con el informe final."""
    casos = db.scalars(select(Caso).where(*F).order_by(Caso.fecha_bitacora, Caso.id)).unique().all()
    dias = {ini + timedelta(days=i): [0, 0] for i in range((fin - ini).days + 1)}
    horas, semana, tecnicas, origenes, equipos = [0] * 24, [0] * 7, Counter(), Counter(), Counter()
    for c in casos:
        if c.fecha_bitacora in dias:
            dias[c.fecha_bitacora][0] += 1
            dias[c.fecha_bitacora][1] += c.criticidad in ("Crítica", "Alta")
            semana[c.fecha_bitacora.weekday()] += 1
        if c.fecha_evento:
            horas[c.fecha_evento.astimezone(TZ).hour] += 1
        if c.tecnica and c.tecnica.strip():
            tecnicas[" ".join(c.tecnica.split())] += 1
        g = " ".join((c.geolocalizacion or "").split())
        if g and g.upper() not in ("N/A", "NA", "-", "NO APLICA"):
            origenes[pais_es(g)] += 1
        for ip in dict.fromkeys(_IP.findall(c.reporting_ip or "")):
            equipos[ip] += 1
    fila = lambda c: {  # noqa: E731
        "numero": c.numero, "fecha": c.fecha_bitacora.strftime("%d/%m/%Y") if c.fecha_bitacora else "", "alerta": " ".join(c.alerta.split()),
        "criticidad": c.criticidad, "tactica": c.tactica.nombre if c.tactica else "", "estado": c.estado, "glpi": c.glpi_ticket_id}
    top = lambda k, m=8: [{"nombre": a, "total": b} for a, b in k.most_common(m)]  # noqa: E731
    return {
        "por_dia": [{"dia": d.isoformat(), "total": v[0], "altas": v[1]} for d, v in dias.items()],
        "por_hora": horas, "por_semana": semana, "tecnicas": top(tecnicas), "origenes": top(origenes), "equipos": top(equipos),
        "sin_respuesta": [fila(c) for c in casos if c.estado == "SIN_RETRO"][:60],
        "casos": [fila(c) for c in casos[:MAX_ANEXO]], "casos_total": len(casos),
    }


def _eventos(db: Session, base: list, periodos: list) -> list[dict] | None:
    """Eventos de los tres periodos para filtrar y ver el detalle en la presentación (lo mismo que ve el cliente en el
    anexo; sin tiempos ni datos internos). p = índice del periodo. Se congela con el informe final."""
    F = [*base, *_rango(periodos[0][0], periodos[-1][1])]
    if db.scalar(select(func.count()).select_from(Caso).where(*F)) > MAX_EVENTOS:
        return None
    salida = []
    for c in db.scalars(select(Caso).where(*F).order_by(Caso.fecha_bitacora, Caso.id)).unique():
        p = next(i for i, (a, b) in enumerate(periodos) if a <= c.fecha_bitacora <= b)
        salida.append({"p": p, "n": c.numero, "f": c.fecha_bitacora.strftime("%d/%m/%Y"), "a": " ".join(c.alerta.split()),
                       "c": c.criticidad or "Sin", "t": c.tactica.nombre if c.tactica else "Sin táctica", "e": c.estado})
    return salida


def calcular(db: Session, cliente: Cliente, inicio: date) -> dict:
    periodos = ultimos(inicio, cliente.dia_corte, 3)
    ini_actual, fin_actual = periodos[-1]
    servicios = {}
    for servicio in ("SOC", "NOC"):
        base = [VIGENTE, Caso.cliente_id == cliente.id, Caso.servicio == servicio]
        contratado = cliente.servicio_soc if servicio == "SOC" else cliente.servicio_noc
        hay = db.scalar(select(func.count()).select_from(Caso).where(*base, *_rango(periodos[0][0], fin_actual)))
        if not contratado and not hay:
            continue
        filas = [_periodo(db, base, i, f) for i, f in periodos]

        F = [*base, *_rango(ini_actual, fin_actual)]
        por_alerta = defaultdict(Counter)
        for alerta, crit, n in db.execute(
                select(Caso.alerta, Caso.criticidad, func.count()).where(*F).group_by(Caso.alerta, Caso.criticidad)):
            por_alerta[alerta][crit or "Sin"] += n
        top = sorted(por_alerta.items(), key=lambda kv: -sum(kv[1].values()))[:10]
        top_alertas = [{"alerta": a, "total": sum(c.values()), "criticidad": c.most_common(1)[0][0],
                        "por_criticidad": dict(c)} for a, c in top]
        destacados = [{
            "numero": c.numero, "fecha": c.fecha_evento.astimezone(TZ).strftime("%d/%m/%Y %H:%M") if c.fecha_evento else "",
            "alerta": c.alerta, "criticidad": c.criticidad, "estado": c.estado, "glpi": c.glpi_ticket_id,
        } for c in db.scalars(select(Caso).where(*F, Caso.criticidad.in_(["Crítica", "Alta"]))
                              .order_by(Caso.fecha_evento).limit(20)).unique()]

        nombres_tac = sorted({t for p in filas for t in p["tacticas"]}, key=lambda t: -filas[-1]["tacticas"].get(t, 0))
        servicios[servicio] = {
            "periodos": filas,
            "top_alertas": top_alertas,
            "destacados": destacados,
            "detalle": _detalle(db, F, ini_actual, fin_actual),
            "eventos": _eventos(db, base, periodos),
            "tacticas": [{"tactica": t, "valores": [p["tacticas"].get(t, 0) for p in filas]} for t in nombres_tac],
        }
    return {
        "periodos": [{"inicio": i.isoformat(), "fin": f.isoformat(), "etiqueta": etiqueta(i, f),
                      "corta": etiqueta_corta(i, f)} for i, f in periodos],
        "sla": settings.sla_objetivos,
        "fuente_siem": cliente.fuente_siem,            # igual: el nombre del SIEM en el informe final no cambia
        "servicios": servicios,
        "calculado_en": datetime.now(TZ).isoformat(timespec="minutes"),
    }
