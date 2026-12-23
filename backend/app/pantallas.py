"""Datos de las pantallas del SOC (televisores): totales y últimos casos, sin análisis, IP, analistas ni evidencias.

Cuenta igual que el tablero: casos vigentes por `fecha_bitacora`, últimos 30 días contra los 30 anteriores.
Modo visitas: aquí mismo se quitan los nombres de los clientes, el SLA, los tiempos y los títulos de las alertas por
tratar. No basta con ocultarlos en la pantalla, porque quien tenga el enlace podría leer la respuesta.
"""
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .alertas import PENDIENTES
from .config import settings
from .informes.mapa import ubicar
from .informes.paises import es_colombia, pais_es
from .models import CRITICIDADES, VIGENTE, Alerta, Caso, Cliente, Tactica
from .normalizacion import clave
from .sla import CON_TIEMPO, dentro

DIAS = 30
ULTIMOS = 6             # casos de la lista «Últimos casos»
RECIENTES = 40          # casos que el globo repasa cuando no hay nuevos
MINUTOS_CRITICA = 10    # una alerta crítica interrumpe la pantalla solo si acaba de entrar
IP = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")
# Como los escriben los analistas en «Geolocalización» y no están en los nombres del informe
_ESCRITO = {
    "holanda": "Países Bajos", "piases bajos": "Países Bajos", "amsterdam": "Países Bajos", "amstendram": "Países Bajos",
    "inglaterra": "Reino Unido", "reino unidos": "Reino Unido", "londres": "Reino Unido", "emiratos arabes": "Emiratos Árabes Unidos",
    "arab emirates": "Emiratos Árabes Unidos", "dubai": "Emiratos Árabes Unidos", "dudai": "Emiratos Árabes Unidos",
    "luxenburgo": "Luxemburgo", "estdos unidos": "Estados Unidos", "estaods unidos": "Estados Unidos", "eeuu": "Estados Unidos",
    "ee uu": "Estados Unidos", "usa": "Estados Unidos", "miami": "Estados Unidos", "camada": "Canadá", "korea del sur": "Corea del Sur",
    "hon kong": "Hong Kong", "brussels": "Bélgica", "turkia": "Turquía", "azerbaian": "Azerbaiyán", "las seychelles": "Seychelles",
    "colobmia": "Colombia", "colomnbia": "Colombia", "colomnia": "Colombia",
}


def paises_de(texto: str | None) -> list[dict]:
    """Países distintos de Colombia que nombra la geolocalización del caso, ya ubicados (lo que no es un país se omite)."""
    if not texto:
        return []
    nombres: list[str] = []
    for t in re.split(r"\s*(?:[-–/,;.\n|()]|\by\b)\s*", texto):
        n = _ESCRITO.get(clave(t)) or pais_es(t)
        if n != "Desconocido" and not es_colombia(n) and n not in nombres:
            nombres.append(n)
    vistos: dict[str, dict] = {}
    for p in ubicar([{"pais": n, "total": 1} for n in nombres])[0]:
        vistos.setdefault(p["pais"], {"pais": p["pais"], "lat": p["lat"], "lon": p["lon"]})
    return list(vistos.values())


def _tapar_ip(t: str) -> str:
    return IP.sub("IP", " ".join((t or "").split()))[:160]


class _Nombres:
    """Cómo se muestra cada cliente: su código, o «Cliente 3» en modo visitas (también dentro de los títulos)."""

    def __init__(self, clientes: list[Cliente], visitas: bool):
        self.visitas = visitas
        self.por_id = {c.id: (f"Cliente {i}" if visitas else c.codigo) for i, c in enumerate(clientes, 1)}
        propios = sorted({x.strip() for c in clientes for x in (c.codigo, c.nombre) if x and x.strip()}, key=len, reverse=True)
        self.patron = re.compile(r"(?<!\w)(?:" + "|".join(map(re.escape, propios)) + r")(?!\w)", re.I) if visitas and propios else None

    def cliente(self, i: int | None) -> str:
        return self.por_id.get(i, "Cliente" if self.visitas else "Sin cliente")

    def titulo(self, t: str) -> str:
        t = _tapar_ip(t)
        return self.patron.sub("cliente", t) if self.patron else t


def datos(db: Session, visitas: bool, cliente_id: int | None = None) -> dict:
    ahora = datetime.now(timezone.utc)
    hoy = ahora.astimezone(ZoneInfo(settings.zona_horaria)).date()
    ini, ini_ant = hoy - timedelta(days=DIAS - 1), hoy - timedelta(days=2 * DIAS - 1)
    # Los deshabilitados conservan su número para que «Cliente 3» sea siempre el mismo
    todos = list(db.scalars(select(Cliente).order_by(Cliente.id)))
    nombres = _Nombres(todos, visitas)
    f = [VIGENTE] + ([Caso.cliente_id == cliente_id] if cliente_id else [])
    actual, anterior = [*f, Caso.fecha_bitacora.between(ini, hoy)], [*f, Caso.fecha_bitacora.between(ini_ant, ini - timedelta(days=1))]
    es_actual = Caso.fecha_bitacora >= ini

    # ---------- mapa
    paises, fuera, recientes = Counter(), 0, []
    donde: dict[str, dict] = {}
    cuando = func.coalesce(Caso.fecha_reporte, Caso.fecha_evento, Caso.creado_en)
    for i, geo, t, alerta, crit, cli in db.execute(
            select(Caso.id, Caso.geolocalizacion, cuando, Caso.alerta, Caso.criticidad, Caso.cliente_id).where(*actual).order_by(cuando.desc(), Caso.id.desc())):
        ps = paises_de(geo)
        if not ps:
            continue
        fuera += 1
        for p in ps:
            paises[p["pais"]] += 1
            donde[p["pais"]] = p
        if len(recientes) < RECIENTES:
            recientes.append({"id": i, "t": t, "alerta": nombres.titulo(alerta), "criticidad": crit, "cliente": nombres.cliente(cli), "paises": ps[:4]})

    # ---------- operación
    total, hoy_n, con_tiempo, en_sla = db.execute(select(
        func.count(), func.count().filter(Caso.fecha_bitacora == hoy), func.count().filter(CON_TIEMPO), func.count().filter(dentro())).where(*actual)).one()
    crit = dict(db.execute(select(Caso.criticidad, func.count()).where(*actual).group_by(Caso.criticidad)).all())
    dias = dict(db.execute(select(Caso.fecha_bitacora, func.count()).where(*actual).group_by(Caso.fecha_bitacora)).all())
    ultimos = [{"id": c.id, "t": c.momento, "alerta": nombres.titulo(c.alerta), "criticidad": c.criticidad, "cliente": nombres.cliente(c.cliente_id),
                "paises": paises_de(c.geolocalizacion)[:4]}
               for c in db.execute(select(Caso.id, cuando.label("momento"), Caso.alerta, Caso.criticidad, Caso.cliente_id, Caso.geolocalizacion)
                                   .where(*actual).order_by(cuando.desc(), Caso.id.desc()).limit(ULTIMOS))]
    bandeja = bool(settings.glpi_activo and settings.glpi_alertas_activo)
    pend = list(db.scalars(select(Alerta).where(Alerta.estado.in_(PENDIENTES), *([Alerta.cliente_id == cliente_id] if cliente_id else []))).unique()) if bandeja else []
    pend.sort(key=lambda a: a.fecha_alerta + timedelta(minutes=a.sla_minutos))

    # ---------- pulso
    tac = {i: [0, 0] for i, in db.execute(select(Tactica.id).order_by(Tactica.orden))}
    for t, act, ant in db.execute(select(Caso.tactica_id, func.count().filter(es_actual), func.count().filter(~es_actual))
                                  .where(*f, Caso.fecha_bitacora.between(ini_ant, hoy), Caso.tactica_id.is_not(None)).group_by(Caso.tactica_id)):
        tac[t] = [act, ant]
    orden = {t: i for i, t in enumerate(tac)}
    nombre_t = dict(db.execute(select(Tactica.id, Tactica.nombre)).all())
    top = db.execute(select(Caso.alerta, func.count(), func.array_agg(Caso.tactica_id.distinct())).where(*actual)
                     .group_by(Caso.alerta).order_by(func.count().desc(), Caso.alerta).limit(20)).all()
    antes = dict(db.execute(select(Caso.alerta, func.count()).where(*anterior, Caso.alerta.in_([a for a, _, _ in top])).group_by(Caso.alerta)).all()) if top else {}

    # ---------- alertas críticas que acaban de entrar
    limite, criticas = ahora - timedelta(minutes=MINUTOS_CRITICA), []
    for a in pend:
        if a.criticidad == "Crítica" and a.importada_en >= limite:
            criticas.append({"id": f"a{a.id}", "tipo": "alerta", "titulo": None if visitas else _tapar_ip(a.titulo), "cliente": nombres.cliente(a.cliente_id), "pais": None})
    for c in db.execute(select(Caso.id, Caso.alerta, Caso.cliente_id, Caso.geolocalizacion).where(
            *f, Caso.origen == "app", Caso.criticidad == "Crítica", Caso.creado_en >= limite,
            ~select(Alerta.id).where(Alerta.caso_id == Caso.id).exists())):   # si vino de la bandeja, ya se anunció
        ps = paises_de(c.geolocalizacion)
        criticas.append({"id": f"c{c.id}", "tipo": "caso", "titulo": nombres.titulo(c.alerta), "cliente": nombres.cliente(c.cliente_id), "pais": ps[0]["pais"] if ps else None})

    return {
        "ahora": ahora, "visitas": visitas, "cliente": cliente_id, "dias": DIAS,
        "clientes": [{"id": c.id, "nombre": nombres.cliente(c.id)} for c in todos if c.activo],
        "mapa": {"total": total, "fuera": fuera, "recientes": recientes,
                 "paises": [{**donde[p], "total": n} for p, n in sorted(paises.items(), key=lambda x: (-x[1], x[0]))]},
        "operacion": {
            "bandeja": bandeja, "por_tratar": len(pend), "hoy": hoy_n,
            "criticidad": {c: crit.get(c, 0) for c in CRITICIDADES} | ({"Sin": crit[None]} if crit.get(None) else {}),
            "por_dia": [{"dia": ini + timedelta(days=i), "total": dias.get(ini + timedelta(days=i), 0)} for i in range(DIAS)],
            "ultimos": ultimos,
            "sla": None if visitas else {"dentro": en_sla, "con_tiempo": con_tiempo},
            "pendientes": None if visitas else [{
                "id": a.id, "titulo": _tapar_ip(a.titulo), "cliente": nombres.cliente(a.cliente_id), "criticidad": a.criticidad or "Media",
                "minutos": a.sla_minutos, "vence": a.fecha_alerta + timedelta(minutes=a.sla_minutos), "en_gestion": a.estado == "EN_GESTION"} for a in pend[:8]],
        },
        "pulso": {
            "tacticas": [{"nombre": nombre_t[t], "actual": x[0], "anterior": x[1]} for t, x in tac.items()],
            "alertas": [{"alerta": nombres.titulo(a), "actual": n, "anterior": antes.get(a, 0), "tacticas": sorted(orden[t] for t in ts if t)} for a, n, ts in top],
        },
        "criticas": criticas,
    }
