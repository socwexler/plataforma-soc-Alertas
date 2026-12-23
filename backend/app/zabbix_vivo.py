"""Zabbix en vivo para las pantallas del SOC (portales web y equipos NOC), solo lectura.

Varios televisores piden datos cada 15 segundos: Zabbix se consulta en segundo plano, una sola vez para todos, y solo
mientras alguna pantalla lo pide. El estado se lee cada minuto; lo pesado (caídas de 30 días, equipos y último dato de
cada agente), cada 10 minutos. Si Zabbix falla, queda lo último leído y la hora desde la que falla.
"""
import logging
import threading
import time
from datetime import datetime, timedelta
from datetime import time as dtime
from zoneinfo import ZoneInfo

from . import zabbix
from .config import settings

log = logging.getLogger("soc.zabbix")
CADA, CADA_PESADO = 55, 600
DIAS = 31                   # días de caídas que se leen: los 30 de la pantalla y uno de margen
_cache: dict[tuple, dict] = {}
_candado = threading.Lock()
_leyendo = False


def _llave(grupo: str) -> tuple:
    # Con otra dirección u otro texto de portales, lo leído antes no sirve
    return settings.zabbix_url, settings.zabbix_portales_texto, grupo


def _nuevo() -> dict:
    return {"portales": [], "caidas": {}, "problemas": [], "equipos": [], "leido": None, "pesado": 0.0, "intento": 0.0, "falla_desde": None, "gid": None, "noc": False}


def leer(grupos: dict[str, bool]) -> dict[str, dict]:
    """Lo último leído de cada grupo {nombre: ¿con servicio NOC?}, sin esperar a Zabbix."""
    global _leyendo
    ahora = time.time()
    with _candado:
        r, faltan = {}, []
        for g, noc in grupos.items():
            x = _cache.setdefault(_llave(g), _nuevo())
            r[g] = dict(x)
            if ahora - x["intento"] >= CADA or (noc and not x["noc"]):
                faltan.append((g, noc))
        if faltan and not _leyendo:
            _leyendo = True
            threading.Thread(target=_actualizar, args=(faltan,), name="zabbix-vivo", daemon=True).start()
    return r


def _actualizar(grupos: list[tuple[str, bool]]):
    global _leyendo
    try:
        for g, noc in grupos:
            k = _llave(g)
            with _candado:
                previo = dict(_cache.get(k) or _nuevo())
            try:
                nuevo = {**_consultar(g, noc, previo), "leido": time.time(), "falla_desde": None}
            except Exception as e:      # noqa: BLE001 - la pantalla sigue con lo último leído
                log.warning("Pantallas: no se pudo leer Zabbix: %s", e if isinstance(e, zabbix.ErrorZabbix) else type(e).__name__)
                nuevo = {"falla_desde": previo["falla_desde"] or time.time()}
            with _candado:
                _cache[k] = {**previo, **nuevo, "noc": noc, "intento": time.time()}
    finally:
        with _candado:
            _leyendo = False


def _consultar(grupo: str, noc: bool, previo: dict) -> dict:
    ahora = time.time()
    pesado = ahora - previo["pesado"] >= CADA_PESADO or (noc and not previo["noc"])
    texto = (settings.zabbix_portales_texto or "").strip()
    with zabbix.ClienteZabbix() as z:
        gid = previo["gid"] if previo["gid"] and not pesado else z.grupo(grupo)
        r = {"gid": gid, "portales": z.disparadores(gid, texto) if texto else [], "problemas": z.en_problema(gid) if noc else []}
        cambio = {t["triggerid"]: t.get("value") for t in r["portales"]} != {t["triggerid"]: t.get("value") for t in previo["portales"]}
        if pesado or cambio:        # un portal que cae o vuelve cambia su disponibilidad: se lee de una vez
            caidas: dict[str, list] = {}
            for e, ini, fin in z.caidas(r["portales"], ahora - DIAS * 86400, ahora):
                caidas.setdefault(e["objectid"], []).append((ini, fin))
            r["caidas"] = caidas
        if pesado:
            hosts = z.hosts(gid) if noc else []
            ultimos = z.ultimos_datos([h["hostid"] for h in hosts]) if hosts else {}
            viejo = z.version < (5, 4)
            r["equipos"] = [{"id": h["hostid"], "nombre": h.get("name") or h.get("host") or "", "host": h.get("host") or "", "tipo": zabbix._plataforma(h),
                             "sin_datos": zabbix._agente(h, viejo, ultimos.get(h["hostid"]) or None, ahora)[0] == "Sin datos del agente"} for h in hosts]
            r["pesado"] = ahora
    return r


def disponibilidad(caidas: list[tuple[int, int | None]], dias: int, ahora: datetime) -> dict:
    """Disponibilidad de los últimos `dias` días de calendario (hasta este momento), igual que en el informe, y la de cada día."""
    z = ZoneInfo(settings.zona_horaria)
    hoy, fin = ahora.astimezone(z).date(), ahora.timestamp()
    cortes = [datetime.combine(hoy - timedelta(days=dias - 1 - i), dtime(0), z).timestamp() for i in range(dias)] + [fin]
    abajo = [0.0] * dias
    veces = 0
    for ini, rec in caidas:
        f = min(rec or fin, fin)
        if f <= cortes[0]:
            continue
        veces += 1
        for i in range(dias):
            abajo[i] += max(0.0, min(f, cortes[i + 1]) - max(ini, cortes[i]))
    def arriba(seg: float, largo: float) -> float:
        return round(100 - min(seg, largo) / max(largo, 1) * 100, 2)
    return {"disponibilidad": arriba(sum(abajo), fin - cortes[0]), "caidas": veces, "por_dia": [arriba(s, cortes[i + 1] - cortes[i]) for i, s in enumerate(abajo)]}
