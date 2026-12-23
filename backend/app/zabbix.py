"""Zabbix por API (JSON-RPC, solo lectura): datos NOC del informe de un cliente (decisión del usuario, 2026-12-07).

Cada cliente se asocia a un grupo de hosts de Zabbix (`Cliente.zabbix_grupo`). «Traer de Zabbix» en el informe guarda en
`informe.anexos` (y queda congelado con el informe final):
- `noc_zabbix`: eventos de problema de los tres periodos (total y por criticidad), Top 10 del periodo por host y alerta,
  y la lista del periodo para el anexo. Para estos clientes, «Gestión de eventos de NOC» cuenta estos eventos.
- `portales_web`: disponibilidad de cada portal en el periodo (disparadores cuyo nombre contiene `zabbix_portales_texto`)
  y el detalle de cada indisponibilidad. Solo los portales elegidos en el cliente (`Cliente.zabbix_portales`, con el
  nombre que llevan en el informe); sin elección, todos los del grupo.
- `agentes_noc`: hosts monitoreados del grupo con el estado del agente (fuentes NOC).
Token de API: Zabbix 6.4 o superior lo recibe en la cabecera Authorization; las versiones anteriores, en el campo `auth`.
"""
import re
from collections import Counter
from datetime import date, datetime, time as dtime, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx

from .config import settings

# Severidad de Zabbix -> criticidad de la plataforma
SEVERIDAD = {"5": "Crítica", "4": "Alta", "3": "Media", "2": "Baja", "1": "Baja", "0": "Baja"}
NOMBRE_SEVERIDAD = {"5": "Disaster", "4": "High", "3": "Average", "2": "Warning", "1": "Information", "0": "Not classified"}
CRITS = ["Crítica", "Alta", "Media", "Baja"]
MAX_EVENTOS = 20000      # por periodo
MAX_LISTA = 5000         # eventos que se guardan para el anexo
LOTE_IDS = 200           # el servidor web delante de Zabbix rechaza (400) pedidos con 1000 eventos
METRICAS_AGENTE = ("agent.ping", "system.uptime", "system.cpu.util")
HORAS_ACTIVO, HORAS_ADVERTENCIA = 1, 24      # último dato: hasta 1 h activo; hasta 24 h advertencia; más, sin datos
ATRAS_PORTALES = 400     # días antes del periodo en que pudo empezar una caída que lo toca (con 31, un portal caído desde hacía meses salía al 100 %)


class ErrorZabbix(Exception):
    pass


def activo() -> bool:
    return bool(settings.zabbix_url and settings.zabbix_token)


def _zona() -> ZoneInfo:
    return ZoneInfo(settings.zona_horaria)


class ClienteZabbix:
    """Uso: `with ClienteZabbix() as z: z.llamar("host.get", {...})`."""

    def __init__(self):
        if not activo():
            raise ErrorZabbix("La integración con Zabbix no está configurada (Configuración → Zabbix)")
        self.url = settings.zabbix_url.rstrip("/")
        if not self.url.endswith(".php"):
            self.url += "/api_jsonrpc.php"
        self.http = httpx.Client(verify=settings.zabbix_verificar_ssl, timeout=60, follow_redirects=False)
        self.version = (0, 0)
        self._n = 0

    def __enter__(self):
        try:
            v = self.llamar("apiinfo.version", {}, auth=False)
            self.version = tuple(int(x) for x in re.findall(r"\d+", str(v))[:2]) or (0, 0)
        except Exception:
            self.http.close()
            raise
        return self

    def __exit__(self, *exc):
        self.http.close()
        return False

    def llamar(self, metodo: str, params, auth: bool = True):
        self._n += 1
        cuerpo = {"jsonrpc": "2.0", "method": metodo, "params": params, "id": self._n}
        cab = {"Content-Type": "application/json-rpc"}
        if auth:
            if self.version >= (6, 4):
                cab["Authorization"] = f"Bearer {settings.zabbix_token}"
            else:
                cuerpo["auth"] = settings.zabbix_token
        try:
            r = self.http.post(self.url, json=cuerpo, headers=cab)
        except httpx.HTTPError as e:
            raise ErrorZabbix(f"No se pudo conectar con Zabbix: {type(e).__name__}") from e
        if r.status_code in (401, 403):
            raise ErrorZabbix("Zabbix rechazó el token de API")
        if r.status_code >= 400:
            raise ErrorZabbix(f"Zabbix respondió {r.status_code}")
        try:
            j = r.json()
        except ValueError as e:
            raise ErrorZabbix("Zabbix no respondió como una API (revise la URL: termina en api_jsonrpc.php)") from e
        if "error" in j:
            err = j["error"] or {}
            texto = f"{err.get('message', '')} {err.get('data', '')}".strip()
            if re.search(r"not authori[sz]ed|session terminated|re-login|invalid.*token|api token", texto, re.I):
                raise ErrorZabbix("Zabbix rechazó el token de API (o no tiene permiso de lectura)")
            raise ErrorZabbix(f"Zabbix: {texto[:300]}")
        return j.get("result")

    # ------------------------------------------------------------ consultas
    def grupo(self, nombre: str) -> str:
        r = self.llamar("hostgroup.get", {"output": ["groupid", "name"], "filter": {"name": [nombre]}})
        if not r:
            raise ErrorZabbix(f"No existe el grupo de hosts «{nombre}» en Zabbix (o el token no lo puede ver)")
        return r[0]["groupid"]

    def hosts(self, gid: str) -> list[dict]:
        p = {"output": ["hostid", "host", "name", "status"], "groupids": [gid], "filter": {"status": "0"},
             "selectInterfaces": ["ip", "dns", "type", "main", "available", "error"], "selectParentTemplates": ["name"],
             "selectInventory": ["os"]}
        if self.version < (5, 4):    # antes, la disponibilidad del agente estaba en el host
            p["output"] += ["available", "error"]
            p["selectInterfaces"] = ["ip", "dns", "type", "main"]
        return self.llamar("host.get", p) or []

    def eventos(self, desde: float, hasta: float, gid: str | None = None, triggers: list[str] | None = None) -> list[dict]:
        p = {"output": ["eventid", "clock", "name", "severity", "r_eventid", "objectid"], "source": 0, "object": 0, "value": 1,
             "time_from": int(desde), "time_till": int(hasta), "selectHosts": ["host", "name"],
             "sortfield": ["clock", "eventid"], "sortorder": "ASC", "limit": MAX_EVENTOS}
        if gid:
            p["groupids"] = [gid]
        if triggers is not None:
            p["objectids"] = triggers
        return self.llamar("event.get", p) or []

    def notificados(self, desde: float, hasta: float, gid: str) -> list[dict]:
        """Eventos de problema que generaron al menos una notificación en el rango (como «NOC-CLIENTE: host - PROBLEM: …»).
        Cada evento cuenta una vez aunque se haya notificado a varios destinatarios."""
        alertas = self.llamar("alert.get", {"output": ["eventid", "alerttype"], "groupids": [gid], "time_from": int(desde),
                                             "time_till": int(hasta), "limit": 100000}) or []
        # alerttype 0 = mensaje (1 = comando remoto)
        ids = list(dict.fromkeys(a["eventid"] for a in alertas if a.get("eventid") and str(a.get("alerttype", "0")) == "0"))
        eventos = []
        for i in range(0, len(ids), LOTE_IDS):
            eventos += self.llamar("event.get", {"output": ["eventid", "clock", "name", "severity", "r_eventid", "objectid", "value"],
                                                "eventids": ids[i:i + LOTE_IDS], "selectHosts": ["host", "name"]}) or []
        return sorted((e for e in eventos if str(e.get("value")) == "1"), key=lambda e: (int(e["clock"]), e["eventid"]))

    def ultimos_datos(self, hostids: list[str]) -> dict[str, int]:
        """Último dato recibido de cada host en las métricas del agente (como el anexo de dispositivos NOC)."""
        salida = {}
        for i in range(0, len(hostids), LOTE_IDS):
            for it in self.llamar("item.get", {"output": ["hostid", "key_", "lastclock"], "hostids": hostids[i:i + LOTE_IDS],
                                                "filter": {"key_": list(METRICAS_AGENTE)}}) or []:
                salida[it["hostid"]] = max(salida.get(it["hostid"], 0), int(it.get("lastclock") or 0))
        return salida

    def recuperaciones(self, ids: list[str]) -> dict[str, int]:
        ids = [x for x in dict.fromkeys(ids) if x and x != "0"]
        salida = {}
        for i in range(0, len(ids), LOTE_IDS):
            for e in self.llamar("event.get", {"output": ["eventid", "clock"], "eventids": ids[i:i + LOTE_IDS]}) or []:
                salida[e["eventid"]] = int(e["clock"])
        return salida

    def disparadores(self, gid: str, texto: str) -> list[dict]:
        return self.llamar("trigger.get", {"output": ["triggerid", "description", "priority", "value", "lastchange"], "groupids": [gid],
                                           "search": {"description": texto}, "expandDescription": True,
                                           "selectHosts": ["host", "name"], "monitored": True}) or []

    def en_problema(self, gid: str) -> list[dict]:
        """Disparadores del grupo que están en problema ahora, con sus equipos."""
        return self.llamar("trigger.get", {"output": ["triggerid", "description", "priority", "lastchange"], "groupids": [gid],
                                           "filter": {"value": "1"}, "expandDescription": True, "selectHosts": ["hostid", "name"],
                                           "monitored": True}) or []

    def caidas(self, trig: list[dict], desde: float, hasta: float) -> list[tuple[dict, int, int | None]]:
        """Caídas de esos disparadores que tocan el rango: (evento, inicio, recuperación o None si sigue caído).
        Incluye las que empezaron mucho antes; si Zabbix ya borró el evento de una que sigue abierta, vale la hora del disparador."""
        ev = self.eventos(desde - ATRAS_PORTALES * 86400, hasta, triggers=[t["triggerid"] for t in trig]) if trig else []
        rec = self.recuperaciones([e.get("r_eventid") for e in ev])
        salida = [(e, int(e["clock"]), rec.get(e.get("r_eventid"))) for e in ev]
        abiertos = {e["objectid"] for e, _, r in salida if not r}
        for t in trig:
            ini = int(t.get("lastchange") or 0)
            if str(t.get("value")) == "1" and t["triggerid"] not in abiertos and 0 < ini <= hasta:
                salida.append(({"objectid": t["triggerid"], "name": t.get("description"), "severity": t.get("priority"), "hosts": t.get("hosts")}, ini, None))
        return [(e, i, r) for e, i, r in salida if not r or r > desde]


# ------------------------------------------------------------------ armado
def _rango(ini: date, fin: date) -> tuple[float, float]:
    z = _zona()
    return datetime.combine(ini, dtime(0), z).timestamp(), datetime.combine(fin, dtime(23, 59, 59), z).timestamp()


def _host(e: dict) -> str:
    h = (e.get("hosts") or [{}])[0]
    return h.get("name") or h.get("host") or "Sin host"


def _fecha(ts: float | None) -> str | None:
    return datetime.fromtimestamp(ts, _zona()).strftime("%Y-%m-%d %H:%M:%S") if ts else None


def _duracion(seg: float) -> str:
    seg = int(seg)
    d, r = divmod(seg, 86400)
    h, r = divmod(r, 3600)
    m, s = divmod(r, 60)
    partes = [f"{d}d" if d else "", f"{h}h" if h else "", f"{m}m" if m else ""]
    return " ".join(p for p in partes if p) or f"{s}s"


def _plataforma(h: dict) -> str:
    """Tipo de fuente NOC según las plantillas y el sistema operativo del inventario."""
    texto = " ".join([*(t.get("name", "") for t in h.get("parentTemplates") or []),
                      str((h.get("inventory") or {}).get("os") or "") if isinstance(h.get("inventory"), dict) else ""]).lower()
    for clave, nombre in (("windows", "Windows"), ("linux", "Linux"), ("forti", "Fortinet"), ("cisco", "Cisco"),
                          ("vmware", "VMware"), ("web", "Portales"), ("http", "Portales"), ("snmp", "Red (SNMP)")):
        if clave in texto:
            return nombre
    return "Desconocido"


def _agente(h: dict, viejo: bool, ultimo: int | None = None, ahora: float | None = None) -> tuple[str, str]:
    """(estado, detalle) del agente: Activo, Advertencia, Sin datos del agente o Sin agente.
    Con métricas del agente, por la hora del último dato; si no, por la disponibilidad de la interfaz (p. ej. SNMP)."""
    ifs = h.get("interfaces") or []
    if not ifs and not viejo:
        return "Sin agente", "El host no tiene interfaces (p. ej. un portal web)"
    error = (next((i.get("error") for i in ifs if i.get("error")), "") if not viejo else h.get("error")) or ""
    if ultimo:
        horas = ((ahora or datetime.now(timezone.utc).timestamp()) - ultimo) / 3600
        if horas <= HORAS_ACTIVO:
            return "Activo", "Agente reportando correctamente"
        if horas <= HORAS_ADVERTENCIA:
            return "Advertencia", f"Último dato hace {horas:.1f} h"
        return "Sin datos del agente", f"Sin datos desde hace {horas:.0f} h" + (f"; {error}" if error else "")
    if viejo:
        disp, error = str(h.get("available", "0")), h.get("error") or ""
    else:
        agente = next((i for i in ifs if str(i.get("type")) == "1" and str(i.get("main")) == "1"), None) \
            or next((i for i in ifs if str(i.get("type")) == "1"), None) or next(iter(ifs), None)
        if agente is None:
            return "Sin agente", "El host no tiene interfaces (p. ej. un portal web)"
        disp, error = str(agente.get("available", "0")), agente.get("error") or ""
    if disp == "1":
        return "Activo", "Agente reportando correctamente"
    if disp == "2":
        return "Sin datos del agente", error or "El agente no responde"
    return "Sin datos del agente", "Zabbix no recibe datos del host"


def _portal(descripcion: str) -> str:
    m = re.search(r'"([^"]+)"', descripcion)
    nombre = m.group(1).strip() if m else descripcion.strip()
    lugar = re.search(r"monitoreo\s+(externo|interno)", descripcion, re.I)
    return f"{nombre} ({lugar.group(1).lower()})" if lugar and m else nombre


def _texto(t: dict) -> str:
    return " ".join((t.get("description") or "").split())


def _elegidos(trig: list[dict], portales: list[dict] | None) -> list[tuple[dict, str]]:
    """Disparadores de portales que van en el informe, con el nombre que llevan. `portales` None = todos los del grupo.
    Cada elegido se busca por su id y, si ya no existe (disparador vuelto a crear), por el texto del disparador."""
    if portales is None:
        return [(t, _portal(t.get("description") or "")) for t in trig]
    por_id = {str(t["triggerid"]): t for t in trig}
    por_texto = {_texto(t): t for t in trig}
    salida, vistos = [], set()
    for p in portales:
        t = por_id.get(str(p.get("id"))) or por_texto.get(" ".join((p.get("disparador") or "").split()))
        if t and t["triggerid"] not in vistos:
            vistos.add(t["triggerid"])
            salida.append((t, p.get("nombre") or _portal(t.get("description") or "")))
    return salida


def portales_del_grupo(grupo_nombre: str) -> list[dict]:
    """Portales web que Zabbix monitorea en el grupo, para elegir cuáles van en el informe (menú Clientes)."""
    texto = (settings.zabbix_portales_texto or "").strip()
    if not texto:
        raise ErrorZabbix("Falta el texto de los disparadores de portales (Configuración → Zabbix)")
    with ClienteZabbix() as z:
        trig = z.disparadores(z.grupo(grupo_nombre), texto)
    return sorted(({"id": str(t["triggerid"]), "disparador": _texto(t), "host": _host(t), "sugerido": _portal(t.get("description") or "")}
                   for t in trig), key=lambda x: (x["sugerido"].lower(), x["host"].lower()))


def traer(grupo_nombre: str, periodos: list[tuple[date, date, str]], noc: bool = True,
          portales_elegidos: list[dict] | None = None) -> dict:
    """Datos de Zabbix del grupo para los periodos [(inicio, fin, etiqueta corta)], el último es el del informe.
    Sin servicio NOC (`noc=False`) solo trae la disponibilidad de los portales web: p. ej. un cliente SOC cuyo grupo
    solo tiene los portales, cuyos «eventos» son las mismas caídas. `portales_elegidos` (del cliente): solo esos portales
    y con ese nombre; None = todos."""
    ini, fin, _ = periodos[-1]
    desde, hasta = _rango(ini, fin)
    with ClienteZabbix() as z:
        viejo = z.version < (5, 4)
        gid = z.grupo(grupo_nombre)

        # ---- eventos NOC de los tres periodos
        resumen, actuales = [], []
        por_notificacion = settings.zabbix_eventos != "problemas"
        for i, f, corta in (periodos if noc else []):
            ev = z.notificados(*_rango(i, f), gid) if por_notificacion else z.eventos(*_rango(i, f), gid=gid)
            crit = Counter(SEVERIDAD.get(str(e.get("severity")), "Baja") for e in ev)
            resumen.append({"corta": corta, "inicio": i.isoformat(), "fin": f.isoformat(), "total": len(ev),
                            "criticidad": {c: crit.get(c, 0) for c in CRITS}})
            actuales = ev
        por_alerta = Counter()
        sev_alerta = {}
        for e in actuales:
            k = (_host(e), " ".join((e.get("name") or "").split()))
            por_alerta[k] += 1
            sev_alerta[k] = max(sev_alerta.get(k, "0"), str(e.get("severity", "0")))
        rec = z.recuperaciones([e.get("r_eventid") for e in actuales[:MAX_LISTA]])
        eventos_noc = None if not noc else {"periodos": resumen, "total": len(actuales), "alertas_distintas": len(por_alerta),
               "criterio": "notificaciones" if por_notificacion else "problemas",
               "top": [{"host": h, "alerta": a, "total": n, "criticidad": SEVERIDAD.get(sev_alerta[(h, a)], "Baja")}
                       for (h, a), n in por_alerta.most_common(10)],
               "eventos": [{"fecha": _fecha(int(e["clock"])), "host": _host(e), "alerta": " ".join((e.get("name") or "").split()),
                            "severidad": NOMBRE_SEVERIDAD.get(str(e.get("severity")), str(e.get("severity"))),
                            "estado": "RESUELTO" if rec.get(e.get("r_eventid")) else "EN PROBLEMA",
                            "recuperado": _fecha(rec.get(e.get("r_eventid")))}
                           for e in actuales[:MAX_LISTA]]}

        # ---- disponibilidad de portales web
        portales = None
        texto = (settings.zabbix_portales_texto or "").strip()
        trig = z.disparadores(gid, texto) if texto else []
        elegidos = _elegidos(trig, portales_elegidos)
        if elegidos:
            ahora = datetime.now(timezone.utc).timestamp()
            fin_real = min(hasta + 1, ahora)
            largo = max(fin_real - desde, 1)
            caido, caidas, detalle = Counter(), Counter(), []
            for e, ini_e, recuperado in z.caidas([t for t, _ in elegidos], desde, hasta):
                fin_e = recuperado or ahora
                solape = min(fin_e, fin_real) - max(ini_e, desde)
                if solape <= 0:
                    continue
                caido[e["objectid"]] += solape
                caidas[e["objectid"]] += 1
                detalle.append({"severidad": NOMBRE_SEVERIDAD.get(str(e.get("severity")), ""), "inicio": _fecha(ini_e),
                                "recuperado": _fecha(recuperado),
                                "estado": "RESOLVED" if recuperado else "PROBLEM", "host": _host(e),
                                "problema": " ".join((e.get("name") or "").split()), "duracion": _duracion(fin_e - ini_e)})
            lista = []
            for t, nombre in elegidos:
                seg = min(caido.get(t["triggerid"], 0), largo)
                lista.append({"nombre": nombre, "host": _host(t), "disparador": _texto(t),
                              "disponibilidad": round(100 - seg / largo * 100, 2), "problemas": round(seg / largo * 100, 2),
                              "caidas": caidas.get(t["triggerid"], 0), "tiempo_caido": _duracion(seg) if seg else ""})
            lista.sort(key=lambda x: (x["disponibilidad"], x["nombre"].lower()))
            detalle.sort(key=lambda x: x["inicio"] or "", reverse=True)
            portales = {"portales": lista, "indisponibilidad": detalle[:2000], "en_zabbix": len(trig),
                        "filtro": portales_elegidos is not None,
                        "promedio": round(sum(x["disponibilidad"] for x in lista) / len(lista), 2)}

        # ---- agentes (fuentes NOC)
        agentes = []
        hosts = z.hosts(gid) if noc else []
        ultimos = z.ultimos_datos([h["hostid"] for h in hosts]) if hosts else {}
        ahora = datetime.now(timezone.utc).timestamp()
        for h in hosts:
            u = ultimos.get(h["hostid"]) or None
            estado, det = _agente(h, viejo, u, ahora)
            ip = next((i.get("ip") or i.get("dns") for i in h.get("interfaces") or [] if i.get("ip") or i.get("dns")), None)
            agentes.append({"host": h.get("name") or h.get("host"), "ip": ip, "estado": estado,
                            "novedad": "NO" if estado == "Activo" else "SI", "detalle": det, "tipo": _plataforma(h),
                            "ultimo_dato": _fecha(u), "horas": round((ahora - u) / 3600, 3) if u else None})
        agentes.sort(key=lambda x: (x["estado"] == "Activo", (x["host"] or "").lower()))
        por_estado, por_tipo = Counter(a["estado"] for a in agentes), Counter(a["tipo"] for a in agentes)
        agentes_noc = {"total": len(agentes), "activos": por_estado.get("Activo", 0),
                       "por_estado": [{"estado": e, "total": n} for e, n in por_estado.most_common()],
                       "por_tipo": [{"tipo": t, "total": n} for t, n in por_tipo.most_common()],
                       "lista": agentes[:3000]} if any(a["estado"] != "Sin agente" for a in agentes) else None   # solo portales: sin fuentes NOC

        return {"noc_zabbix": eventos_noc, "portales_web": portales, "agentes_noc": agentes_noc,
                "zabbix": {"grupo": grupo_nombre, "version": ".".join(map(str, z.version)),
                           "traido_en": datetime.now(_zona()).isoformat(timespec="minutes")}}


def probar() -> dict:
    with ClienteZabbix() as z:
        grupos = z.llamar("hostgroup.get", {"output": ["groupid"], "countOutput": True})
        return {"version": ".".join(map(str, z.version)), "grupos": int(grupos or 0)}
