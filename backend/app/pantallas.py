"""Datos de las pantallas del SOC (televisores): totales y últimos casos, sin análisis, analistas ni evidencias.

Cuenta igual que el tablero: casos vigentes por `fecha_bitacora`, últimos 30 días contra los 30 anteriores.
Modo visitas: aquí mismo se quitan los nombres de los clientes, el SLA, los tiempos y los títulos de las alertas por
tratar. No basta con ocultarlos en la pantalla, porque quien tenga el enlace podría leer la respuesta.
IP: solo las externas de origen que se repiten (vista «Ataques y puertos»); nunca las internas ni las de los equipos que
reportan, y ninguna en modo visitas. En los títulos se tapan siempre.
Portales y NOC: lo que Zabbix ve ahora (zabbix_vivo.py). En visitas van sin nombres, sin problemas y sin horas de caída.
"""
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import zabbix, zabbix_vivo
from .alertas import PENDIENTES
from .config import settings
from .evento import ips, leer, reactivar
from .informes.contenido import nombre_corto_portal, tipo_portal
from .informes.mapa import ubicar
from .informes.paises import es_colombia, pais_es
from .models import CRITICIDADES, VIGENTE, Alerta, Caso, Cliente, Tactica
from .normalizacion import clave
from .sla import CON_TIEMPO, dentro

DIAS = 30
ULTIMOS = 6             # casos de la lista «Últimos casos»
RECIENTES = 40          # casos que el globo repasa cuando no hay nuevos
MINUTOS_CRITICA = 10    # una alerta crítica interrumpe la pantalla solo si acaba de entrar
DIAS_PROLONGADA = 7     # un portal caído hace más de una semana no es una novedad: se muestra aparte
SEVERIDAD_NOC = {"5": "Crítica", "4": "Alta", "3": "Media", "2": "Baja"}       # las informativas de Zabbix no cuentan como baja
DIAS_IP = 90            # ventana de las IP que se repiten: en 30 días casi no hay coincidencias entre clientes
IP = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")
SERVICIOS = {20: "FTP", 21: "FTP", 22: "SSH", 23: "Telnet", 25: "Correo SMTP", 53: "DNS", 67: "DHCP", 68: "DHCP", 69: "TFTP", 80: "Web HTTP", 88: "Kerberos",
             110: "Correo POP3", 111: "RPC", 123: "Hora NTP", 135: "RPC", 137: "NetBIOS", 138: "NetBIOS", 139: "NetBIOS", 143: "Correo IMAP", 161: "SNMP", 162: "SNMP",
             179: "BGP", 389: "LDAP", 443: "Web HTTPS", 445: "Archivos SMB", 465: "Correo SMTP", 500: "VPN IPsec", 514: "Syslog", 587: "Correo SMTP", 636: "LDAPS",
             993: "Correo IMAP", 995: "Correo POP3", 1433: "SQL Server", 1521: "Oracle", 1723: "VPN PPTP", 1900: "UPnP / SSDP", 3128: "Proxy", 3268: "LDAP", 3306: "MySQL",
             3389: "RDP", 3478: "STUN", 4500: "VPN IPsec", 5060: "Voz SIP", 5432: "PostgreSQL", 5900: "VNC", 5985: "WinRM", 5986: "WinRM", 6379: "Redis",
             7680: "Win. Update", 8080: "Web alterno", 8443: "Web alterno", 9200: "Elastic", 10443: "VPN SSL", 17185: "VxWorks", 27017: "MongoDB"}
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


SEPARA = r"\s*(?:[-–/,;.\n|()]|\by\b)\s*"


def paises_de(texto: str | None) -> list[dict]:
    """Países distintos de Colombia que nombra la geolocalización del caso, ya ubicados (lo que no es un país se omite)."""
    if not texto:
        return []
    nombres: list[str] = []
    for t in re.split(SEPARA, texto):
        n = _ESCRITO.get(clave(t)) or pais_es(t)
        if n != "Desconocido" and not es_colombia(n) and n not in nombres:
            nombres.append(n)
    vistos: dict[str, dict] = {}
    for p in ubicar([{"pais": n, "total": 1} for n in nombres])[0]:
        vistos.setdefault(p["pais"], {"pais": p["pais"], "lat": p["lat"], "lon": p["lon"]})
    return list(vistos.values())


def _tapar_ip(t: str) -> str:
    return IP.sub("IP", reactivar(" ".join((t or "").split())))[:160]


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


@lru_cache(maxsize=4000)
def _primer_pais(geo: str | None) -> str | None:
    for t in re.split(SEPARA, geo or ""):
        n = _ESCRITO.get(clave(t)) or pais_es(t)
        if n != "Desconocido":
            return "Colombia" if es_colombia(n) else (paises_de(t) or [{"pais": n}])[0]["pais"]
    return None


def _origen(ev, geo: str | None) -> str | None:
    """De dónde viene: «Red interna», el primer país que nombra la geolocalización o «Sin país». None: el caso no trae IP de origen."""
    if not ev.origen:
        return None
    if not any(i.is_global for i in ev.origen):
        return "Red interna"
    return _primer_pais(geo) or "Sin país"


def ataques(db: Session, f: list, nombres: _Nombres, hoy, cliente_id: int | None) -> dict:
    """Vista «Ataques y puertos», con lo que el analista escribe en el análisis (ver evento.py). Un caso cuenta una vez por puerto o firma."""
    ini, ini_ant, ini_ip = (hoy - timedelta(days=d - 1) for d in (DIAS, 2 * DIAS, DIAS_IP))
    propias = {i for t in db.scalars(select(Caso.reporting_ip).distinct().where(VIGENTE, Caso.reporting_ip.is_not(None))) for i in ips(t)}
    total = con_datos = 0
    flujo, puertos, firmas = Counter(), {}, {}
    por_ip: dict = {}
    for cli, dia, geo, analisis in db.execute(select(Caso.cliente_id, Caso.fecha_bitacora, Caso.geolocalizacion, Caso.analisis)
                                              .where(*f, Caso.fecha_bitacora.between(ini_ip, hoy))):
        ev = leer(analisis)
        actual = dia >= ini
        if actual:
            total += 1
            o = _origen(ev, geo)
            if o and (ev.puertos or ev.accion):
                con_datos += 1
                flujo[(o, ev.puertos[0] if ev.puertos else None, ev.accion)] += 1
        if dia >= ini_ant:
            for p in ev.puertos:
                puertos.setdefault(p, [0, 0])[0 if actual else 1] += 1
            if ev.firma:
                x = firmas.setdefault(clave(ev.firma), {"nombre": ev.firma, "actual": 0, "anterior": 0, "acciones": Counter()})
                x["actual" if actual else "anterior"] += 1
                if actual and ev.accion:
                    x["acciones"][ev.accion] += 1
        for i in ev.origen:
            if i.is_global and i not in propias:
                x = por_ip.setdefault(i, {"casos": 0, "clientes": set(), "paises": Counter(), "acciones": set(), "ultimo": dia})
                x["casos"] += 1
                x["clientes"].add(cli)
                x["ultimo"] = max(x["ultimo"], dia)
                x["acciones"].add(ev.accion)
                x["paises"].update([p for p in [_origen(ev, geo)] if p != "Sin país"])
    # Con un solo cliente no hay cruce entre clientes: se listan las que más se repiten en él
    rep = sorted(((i, x) for i, x in por_ip.items() if (x["casos"] > 1 if cliente_id else len(x["clientes"]) > 1)),
                 key=lambda y: (-len(y[1]["clientes"]), -y[1]["casos"], -y[1]["ultimo"].toordinal(), int(y[0])))
    # El dibujo lleva los orígenes y puertos principales; el resto se junta para que la suma siga siendo el total
    def principales(k: int, n: int) -> set:
        c = Counter()
        for x, v in flujo.items():
            c[x[k]] += v
        return {x for x, _ in sorted(c.items(), key=lambda y: (-y[1], str(y[0])))[:n]}
    po, pp = principales(0, 6), principales(1, 7)
    corto = Counter()
    for (o, p, a), n in flujo.items():
        corto[(o if o in po else "Otros países", (str(p) if p else "Sin puerto") if p in pp else "Otros puertos", a or "sin_dato")] += n
    top_p = sorted(((p, x) for p, x in puertos.items() if x[0]), key=lambda y: (-y[1][0], y[0]))[:7]
    top_f = sorted((x for x in firmas.values() if x["actual"]), key=lambda x: (-x["actual"], x["nombre"]))[:7]
    return {
        "total": total, "con_datos": con_datos, "dias_ip": DIAS_IP,
        "flujo": [{"origen": o, "puerto": p, "servicio": SERVICIOS.get(int(p), "") if p.isdigit() else "", "accion": a, "total": n}
                  for (o, p, a), n in sorted(corto.items(), key=lambda y: (-y[1], y[0]))],
        "puertos": [{"puerto": p, "servicio": SERVICIOS.get(p, ""), "actual": x[0], "anterior": x[1]} for p, x in top_p],
        "firmas": [{"nombre": nombres.titulo(x["nombre"]), "actual": x["actual"], "anterior": x["anterior"],
                    "accion": x["acciones"].most_common(1)[0][0] if x["acciones"] else None} for x in top_f],
        "ips_total": len(rep),
        "ips": None if nombres.visitas else [{
            "ip": str(i), "pais": x["paises"].most_common(1)[0][0] if x["paises"] else None, "casos": x["casos"], "ultimo": x["ultimo"],
            "clientes": sorted(nombres.cliente(c) for c in x["clientes"]),
            "accion": next((a for a in ("permitido", "detectado", "bloqueado") if a in x["acciones"]), None)} for i, x in rep[:6]],
    }


def _de_zabbix(clientes: list[Cliente], cliente_id: int | None, noc: bool) -> tuple[list[tuple[Cliente, dict]], dict]:
    """Clientes con grupo de Zabbix y lo último leído de cada uno, y el estado de la lectura para la pantalla."""
    cl = [c for c in clientes if c.activo and c.zabbix_grupo and (c.servicio_noc or not noc)]
    estado = {"estado": "listo", "actualizado": None, "con_zabbix": len(cl), "falla_desde": None}
    if not zabbix.activo():
        return [], estado | {"estado": "sin_configurar"}
    # Se piden todos, no solo el filtrado: al cambiar de cliente la respuesta ya está lista
    leido = zabbix_vivo.leer({c.zabbix_grupo: any(x.servicio_noc for x in cl if x.zabbix_grupo == c.zabbix_grupo) for c in cl})
    pares = [(c, leido[c.zabbix_grupo]) for c in cl if not cliente_id or c.id == cliente_id]
    buenos = [(c, g) for c, g in pares if g["leido"]]
    fallas = [g["falla_desde"] for _, g in pares if g["falla_desde"]]
    if fallas:
        estado["falla_desde"] = datetime.fromtimestamp(min(fallas), timezone.utc)
    if buenos:
        estado["actualizado"] = datetime.fromtimestamp(min(g["leido"] for _, g in buenos), timezone.utc)
    elif pares:
        estado["estado"] = "error" if fallas else "cargando"
    return buenos, estado


def portales(clientes: list[Cliente], nombres: _Nombres, cliente_id: int | None, ahora: datetime) -> dict:
    """Portales web elegidos en la ficha de cada cliente, con los nombres del informe: estado de ahora y disponibilidad de 30 días."""
    pares, estado = _de_zabbix(clientes, cliente_id, noc=False)
    lista = []
    for c, g in pares:
        for t, nombre in zabbix._elegidos(g["portales"], c.zabbix_portales):
            p = {"nombre": nombre, "disparador": t.get("description")}
            caido = str(t.get("value")) == "1"
            desde = int(t.get("lastchange") or 0) if caido else 0
            lista.append({"id": f"{c.id}-{t['triggerid']}", "nombre": _tapar_ip(nombre_corto_portal(p)), "tipo": tipo_portal(p), "cliente": nombres.cliente(c.id),
                          "caido": caido, "prolongada": bool(desde) and ahora.timestamp() - desde > DIAS_PROLONGADA * 86400,
                          "desde": datetime.fromtimestamp(desde, timezone.utc) if desde else None, **zabbix_vivo.disponibilidad(g["caidas"].get(t["triggerid"], []), DIAS, ahora)})
    lista.sort(key=lambda x: x["id"])
    if nombres.visitas:
        for i, x in enumerate(lista, 1):
            x.update(id=f"p{i}", nombre=f"Portal {i}", desde=None)
    return estado | {"lista": lista, "dias_prolongada": DIAS_PROLONGADA,
                     "promedio": round(sum(x["disponibilidad"] for x in lista) / len(lista), 2) if lista else None}


def _nombre_equipo(h: dict) -> str:
    """Muchos equipos se llaman en Zabbix como su IP, que no se muestra: se usa el otro nombre o su número de Zabbix."""
    for n in (h["nombre"], h["host"]):
        if IP.sub("", n).strip(" -_()[]:"):
            return _tapar_ip(n)
    return f"Equipo {h['id']} de Zabbix"


def noc(clientes: list[Cliente], nombres: _Nombres, cliente_id: int | None) -> dict:
    """Equipos de los clientes con servicio NOC y los disparadores que están en problema ahora."""
    pares, estado = _de_zabbix(clientes, cliente_id, noc=True)
    equipos, ultimos, sevs = [], [], Counter()
    for c, g in pares:
        por_equipo: dict[str, list] = {}
        for t in g["problemas"]:
            for h in t.get("hosts") or []:
                por_equipo.setdefault(h["hostid"], []).append(t)
        for h in g["equipos"]:
            ps = sorted(por_equipo.get(h["id"], []), key=lambda t: (-int(t.get("priority") or 0), -int(t.get("lastchange") or 0)))
            pr = [{"nombre": _tapar_ip(t.get("description")), "severidad": SEVERIDAD_NOC.get(str(t.get("priority")), "Informativa"),
                   "desde": datetime.fromtimestamp(int(t.get("lastchange") or 0), timezone.utc)} for t in ps]
            sevs.update(x["severidad"] for x in pr)
            e = {"id": f"{c.id}-{h['id']}", "nombre": _nombre_equipo(h), "tipo": "Otros" if h["tipo"] == "Desconocido" else h["tipo"], "cliente": nombres.cliente(c.id),
                 "severidad": pr[0]["severidad"] if pr else None, "sin_datos": h["sin_datos"], "total": len(pr), "problemas": pr[:4]}
            equipos.append(e)
            ultimos += [{"equipo": e["id"], "nombre_equipo": e["nombre"], "cliente": e["cliente"], **x} for x in pr if x["severidad"] != "Informativa"]
    equipos.sort(key=lambda x: x["id"])
    ultimos.sort(key=lambda x: x["desde"], reverse=True)
    if nombres.visitas:
        for i, x in enumerate(equipos, 1):
            x.update(id=f"e{i}", nombre=f"Equipo {i}", problemas=[])
        ultimos = None
    return estado | {"equipos": equipos, "por_severidad": {s: sevs.get(s, 0) for s in (*CRITICIDADES, "Informativa")}, "ultimos": ultimos and ultimos[:8]}


def cartera(db: Session, clientes: list[Cliente], nombres: _Nombres, f: list, hoy, cliente_id: int | None) -> list[dict]:
    """Vista «Clientes»: lo de cada cliente en 30 días, contado igual que el tablero."""
    ini, ini_ant = hoy - timedelta(days=DIAS - 1), hoy - timedelta(days=2 * DIAS - 1)
    por = {c.id: {"id": c.id, "nombre": nombres.cliente(c.id), "total": 0, "anterior": 0, "hoy": 0, "sin_retro": 0, "criticidad": Counter(), "dias": [0] * DIAS,
                  "alertas": Counter(), "paises": Counter()} for c in clientes if not cliente_id or c.id == cliente_id}
    for cli, dia, crit, estado, alerta, geo in db.execute(select(Caso.cliente_id, Caso.fecha_bitacora, Caso.criticidad, Caso.estado, Caso.alerta, Caso.geolocalizacion)
                                                          .where(*f, Caso.fecha_bitacora.between(ini_ant, hoy))):
        x = por.get(cli)
        if not x:
            continue
        if dia < ini:
            x["anterior"] += 1
            continue
        x["total"] += 1
        x["hoy"] += dia == hoy
        x["sin_retro"] += estado == "SIN_RETRO"
        x["criticidad"][crit or "Sin"] += 1
        x["dias"][(dia - ini).days] += 1
        x["alertas"][alerta] += 1
        x["paises"].update(p["pais"] for p in paises_de(geo))
    for x in por.values():
        x["alertas"] = [{"alerta": nombres.titulo(a), "total": n} for a, n in sorted(x["alertas"].items(), key=lambda y: (-y[1], y[0]))[:3]]
        x["paises"] = [p for p, _ in sorted(x["paises"].items(), key=lambda y: (-y[1], y[0]))[:3]]
        if nombres.visitas:
            x["sin_retro"] = None
    # Un cliente deshabilitado con casos recientes sigue contando, como en el mapa y el tablero
    activos = {c.id for c in clientes if c.activo}
    return sorted((x for x in por.values() if x["total"] or x["id"] in activos), key=lambda x: (-x["total"], x["id"]))


def datos(db: Session, visitas: bool, cliente_id: int | None = None, vistas: list[str] | tuple = ()) -> dict:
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
        "ataques": ataques(db, f, nombres, hoy, cliente_id),
        # Solo lo que esta pantalla muestra: Zabbix no se consulta si ningún televisor lo pide
        **({"portales": portales(todos, nombres, cliente_id, ahora)} if "portales" in vistas else {}),
        **({"noc": noc(todos, nombres, cliente_id)} if "noc" in vistas else {}),
        **({"cartera": cartera(db, todos, nombres, f, hoy, cliente_id)} if "clientes" in vistas else {}),
        "criticas": criticas,
    }
