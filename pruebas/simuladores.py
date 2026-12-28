"""Simuladores para las pruebas de configuración (solo biblioteca estándar): GLPI, FortiSIEM, API genérica, SMTP y Gemini.

Corre en un contenedor aparte de la red de soc-prueba. HTTP en 9000 y SMTP en 2525. GET /_ver devuelve lo recibido.
"""
import base64
import json
import os
import re
import socketserver
import threading
from email.parser import BytesParser
from email.policy import default as POLITICA
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, unquote, urlsplit
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CORREOS: list[dict] = []
PETICIONES: list[dict] = []
ESTADO = {"smtp": True, "glpi": True, "ajeno": False, "rechazo": False, "cerrado": False, "sp_lectura": False,
          "varios": False, "perder": False}   # varios: un número por ticket (8001…); perder: crea el ticket y responde error una vez
# sp_lectura: Graph sin rol write   # rechazo: GLPI no acepta pasar a Aprobación (10)
SP = "/sp"   # carpeta de SharePoint de prueba (la misma que se monta en la plataforma)


def _id(rel: str) -> str:
    return base64.urlsafe_b64encode(rel.encode()).decode().rstrip("=")


def _rel(i: str) -> str:
    return base64.urlsafe_b64decode(i + "=" * (-len(i) % 4)).decode()


def _item(rel: str) -> dict:
    f = os.path.join(SP, rel)
    st = os.stat(f)
    mod = datetime.fromtimestamp(st.st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    x = {"id": _id(rel), "name": os.path.basename(rel), "lastModifiedDateTime": mod, "size": st.st_size}
    x["folder" if os.path.isdir(f) else "file"] = {"childCount": len(os.listdir(f))} if os.path.isdir(f) else {"mimeType": "text/csv"}
    return x
# Entidades de GLPI (scripts/glpi_entidades.py): 0 = raíz; «Cliente Existente» ya está creada
ENTIDADES: dict[int, dict] = {0: {"id": 0, "name": "Root entity", "entities_id": None},
                              40: {"id": 40, "name": "Cliente Existente", "entities_id": 0},
                              41: {"id": 41, "name": "Otra madre", "entities_id": 0},
                              42: {"id": 42, "name": "Cliente Nieto", "entities_id": 41}}
# Tickets «del SIEM» en GLPI: /_ticket/<id>/<entidad>/<urgencia>/<estado>/<minutos atrás>/<título>
TICKETS: dict[int, dict] = {}
GRUPOS: dict[int, list] = {}      # grupos asignados a cada ticket
# Tickets que crea la plataforma (siempre el 7001), documentos subidos y vínculos
PROPIOS: dict[int, dict] = {}
DOCUMENTOS: dict[int, dict] = {}
# Envío a SharePoint por Graph: archivos subidos (ruta -> datos) y carpetas creadas (la carpeta /sp es de solo lectura)
SUBIDOS: dict[str, dict] = {}
CARPETAS_SP: set[str] = set()
RAIZ_GRAPH = "/v1.0/drives/drive1/root:/"


# Escalamientos a N2: seguimientos, soluciones y personas de cada ticket, y usuarios de GLPI (el 7 es el de servicio)
SEGUIMIENTOS: dict[int, list[dict]] = {}
SOLUCIONES: dict[int, list[dict]] = {}
PERSONAS: dict[int, list[dict]] = {}
GLPI_USUARIOS = {10: {"id": 10, "name": "ev.n3", "firstname": "", "realname": "Tres"}, 5: {"id": 5, "name": "es.n1", "firstname": "Eva", "realname": "Niño"}, 6: {"id": 6, "name": "es.n2", "firstname": "", "realname": "Dos"},
                 7: {"id": 7, "name": "soc.api", "firstname": None, "realname": None}, 9: {"id": 9, "name": "externo", "firstname": "Persona", "realname": "Externa"}}


def _ahora_glpi() -> str:
    return datetime.now(timezone(timedelta(hours=-5))).strftime("%Y-%m-%d %H:%M:%S")


def _agrega(donde: dict, tid: int, usuario: int, texto: str) -> int:
    i = 1 + sum(len(x) for x in donde.values())
    donde.setdefault(tid, []).append({"id": i, "users_id": usuario, "content": texto, "date": _ahora_glpi(), "itemtype": "Ticket", "items_id": tid})
    return i


def _existe_sp(ruta: str) -> bool:
    return ruta in CARPETAS_SP or os.path.isdir(os.path.join(SP, ruta))
CONTENIDO = ("&lt;p&gt;FortiSIEM: Fuerza bruta en VPN&lt;br&gt;IP origen: 203.0.113.7&lt;/p&gt;"
             "&lt;table&gt;&lt;tr&gt;&lt;td&gt;Usuario&lt;/td&gt;&lt;td&gt;jperez&lt;/td&gt;&lt;/tr&gt;&lt;/table&gt;"
             "&lt;script&gt;alert(1)&lt;/script&gt;&lt;p&gt;Acción: &amp;quot;Permitida&amp;quot;&lt;/p&gt;")


# ------------------------------------------------------------------ Zabbix (API JSON-RPC en /zabbix/api_jsonrpc.php)
# Grupo «Grupo Prueba NOC» (id 7). Token zbx-bueno. Versión cambiable con /_zabbix_version/<x.y.z> (antes de 6.4: «auth»).
ZBX = {"version": "7.0.5"}
_COL = timezone(timedelta(hours=-5))


def _ts(*a):
    return int(datetime(*a, tzinfo=_COL).timestamp())


ZBX_HOSTS = [
    {"hostid": "101", "host": "srv-linux-1", "name": "srv-linux-1", "status": "0", "parentTemplates": [{"name": "Linux by Zabbix agent"}],
     "inventory": {"os": "Ubuntu"}, "interfaces": [{"ip": "10.9.0.11", "dns": "", "type": "1", "main": "1", "available": "1", "error": ""}]},
    {"hostid": "102", "host": "srv-win-1", "name": "srv-win-1", "status": "0", "parentTemplates": [{"name": "Windows by Zabbix agent"}],
     "inventory": [], "interfaces": [{"ip": "10.9.0.12", "dns": "", "type": "1", "main": "1", "available": "2", "error": "Get value from agent failed: cannot connect"}]},
    {"hostid": "103", "host": "fw-1", "name": "fw-1", "status": "0", "parentTemplates": [{"name": "FortiGate by SNMP"}],
     "inventory": {"os": ""}, "interfaces": [{"ip": "10.9.0.1", "dns": "", "type": "2", "main": "1", "available": "1", "error": ""}]},
    {"hostid": "104", "host": "Portales_WEB", "name": "Portales WEB Prueba", "status": "0", "parentTemplates": [{"name": "Website by HTTP"}],
     "inventory": [], "interfaces": []},
]
_HOST = {h["hostid"]: {"host": h["host"], "name": h["name"]} for h in ZBX_HOSTS}
ZBX_TRIGGERS = [
    {"triggerid": "501", "description": 'MONITOREO EXTERNO - Indisponibilidad del servicio web - "Portal Clientes"', "priority": "4", "hostid": "104"},
    {"triggerid": "502", "description": 'MONITOREO INTERNO - Indisponibilidad del servicio web - "Portal Clientes"', "priority": "4", "hostid": "104"},
    {"triggerid": "503", "description": 'MONITOREO EXTERNO - Indisponibilidad del servicio web - "Intranet"', "priority": "4", "hostid": "104"},
    {"triggerid": "504", "description": "Uso de CPU alto", "priority": "3", "hostid": "101"},
]
# (id, momento, host, alerta, severidad, id del disparador, recuperación o None)
_EV = [
    # octubre de 2026 (periodo del informe de prueba): 7 eventos; el de las 23:30 del 31 cuenta en octubre (hora de Colombia)
    ("1001", _ts(2026, 10, 3, 8, 0), "101", "El host se reinició recientemente (uptime < 10 min).", "4", "601", _ts(2026, 10, 3, 8, 20)),
    ("1002", _ts(2026, 10, 9, 14, 0), "101", "El host se reinició recientemente (uptime < 10 min).", "4", "601", _ts(2026, 10, 9, 14, 15)),
    ("1003", _ts(2026, 10, 20, 2, 0), "101", "El host se reinició recientemente (uptime < 10 min).", "4", "601", None),
    ("1004", _ts(2026, 10, 12, 9, 0), "102", "(C:): Espacio en disco agotado (uso > 99.9%)", "3", "602", _ts(2026, 10, 12, 11, 0)),
    ("1005", _ts(2026, 10, 25, 9, 0), "102", "(C:): Espacio en disco agotado (uso > 99.9%)", "3", "602", _ts(2026, 10, 25, 9, 30)),
    ("1006", _ts(2026, 10, 31, 23, 30), "103", "Dispositivo no responde a ping", "5", "603", _ts(2026, 11, 1, 0, 5)),
    ("1007", _ts(2026, 10, 5, 10, 0), "104", 'MONITOREO EXTERNO - Indisponibilidad del servicio web - "Portal Clientes"', "4", "501", _ts(2026, 10, 5, 13, 0)),
    # problema de octubre que no se notificó: cuenta solo con «todos los problemas»
    ("1008", _ts(2026, 10, 15, 9, 0), "101", "Uso de CPU alto", "3", "504", _ts(2026, 10, 15, 9, 30)),
    # fuera de octubre: noviembre (no cuenta), septiembre (4) y agosto (2)
    ("1010", _ts(2026, 11, 1, 0, 10), "103", "Dispositivo no responde a ping", "5", "603", None),
    ("1011", _ts(2026, 9, 2, 10, 0), "102", "Uso elevado de memoria", "2", "605", _ts(2026, 9, 2, 10, 30)),
    ("1012", _ts(2026, 9, 12, 10, 0), "102", "Uso elevado de memoria", "2", "605", _ts(2026, 9, 12, 10, 30)),
    ("1013", _ts(2026, 9, 22, 10, 0), "102", "Uso elevado de memoria", "2", "605", _ts(2026, 9, 22, 10, 30)),
    ("1014", _ts(2026, 9, 30, 22, 0), "104", 'MONITOREO EXTERNO - Indisponibilidad del servicio web - "Intranet"', "4", "503", _ts(2026, 10, 1, 2, 0)),
    ("1015", _ts(2026, 8, 10, 10, 0), "101", "Uso de CPU alto", "3", "504", _ts(2026, 8, 10, 11, 0)),
    ("1016", _ts(2026, 8, 20, 10, 0), "101", "Uso de CPU alto", "3", "504", _ts(2026, 8, 20, 11, 0)),
]
ZBX_EVENTOS = [{"eventid": i, "clock": str(c), "name": a, "severity": s, "objectid": t, "r_eventid": f"r{i}" if r else "0",
                "hosts": [_HOST[h]]} for i, c, h, a, s, t, r in _EV]
ZBX_RECUP = {f"r{i}": r for i, _c, _h, _a, _s, _t, r in _EV if r}
# notificaciones (alert.get): una por problema (dos destinatarios en el 1001) y las de recuperación; el 1008 no se notificó
ZBX_ALERTAS = [{"alertid": f"a{i}", "eventid": i, "clock": str(c), "alerttype": "0"} for i, c, *_ in _EV if i != "1008"] + \
              [{"alertid": "a1001b", "eventid": "1001", "clock": str(_EV[0][1]), "alerttype": "0"}] + \
              [{"alertid": f"ar{i}", "eventid": f"r{i}", "clock": str(r), "alerttype": "0"} for i, _c, _h, _a, _s, _t, r in _EV if r]
_ESTE_MOMENTO = datetime.now(timezone.utc).timestamp()
# último dato de las métricas del agente: srv-linux-1 hace 10 min; srv-win-1 hace 3 días; fw-1 y el portal sin métricas
ZBX_ITEMS = [{"hostid": "101", "key_": "agent.ping", "lastclock": str(int(_ESTE_MOMENTO - 600))},
             {"hostid": "101", "key_": "system.uptime", "lastclock": str(int(_ESTE_MOMENTO - 900))},
             {"hostid": "102", "key_": "agent.ping", "lastclock": str(int(_ESTE_MOMENTO - 3 * 86400))}]


# Grupo «Grupo Prueba Vivo» (id 8): lo que ven las pantallas del SOC, con horas relativas a ahora.
_H = lambda horas: str(int(_ESTE_MOMENTO - horas * 3600))  # noqa: E731
_PV = lambda tipo, nombre: f'MONITOREO {tipo} - Indisponibilidad del servicio web - "{nombre}"'  # noqa: E731
_IF = lambda disp: [{"ip": "10.77.0.5", "dns": "", "type": "1", "main": "1", "available": disp, "error": ""}]  # noqa: E731
ZV_HOSTS = [
    {"hostid": "201", "host": "srv-vivo", "name": "srv-vivo", "status": "0", "parentTemplates": [{"name": "Linux by Zabbix agent"}], "inventory": [], "interfaces": _IF("1")},
    {"hostid": "202", "host": "10.77.0.5", "name": "10.77.0.5", "status": "0", "parentTemplates": [], "inventory": [], "interfaces": _IF("2")},
    {"hostid": "203", "host": "Portales_VIVO", "name": "Portales VIVO", "status": "0", "parentTemplates": [], "inventory": [], "interfaces": []}]
ZV_TRIGGERS = [
    {"triggerid": "801", "description": _PV("EXTERNO", "Vivo Uno"), "priority": "4", "h": "203", "value": "0", "lastchange": _H(216)},
    {"triggerid": "802", "description": _PV("EXTERNO", "Vivo Dos"), "priority": "4", "h": "203", "value": "1", "lastchange": _H(2)},
    {"triggerid": "803", "description": _PV("INTERNO", "Vivo Viejo"), "priority": "4", "h": "203", "value": "1", "lastchange": _H(2400)},   # Zabbix ya borró su evento
    {"triggerid": "804", "description": _PV("EXTERNO", "Vivo Largo"), "priority": "4", "h": "203", "value": "1", "lastchange": _H(2160)},
    {"triggerid": "901", "description": "CPU alta en 10.77.0.9", "priority": "4", "h": "201", "value": "1", "lastchange": _H(1)},
    {"triggerid": "902", "description": "Cambió la versión", "priority": "1", "h": "202", "value": "1", "lastchange": _H(3)},
    {"triggerid": "903", "description": "Reinicio reciente", "priority": "2", "h": "202", "value": "1", "lastchange": _H(5)},
    {"triggerid": "904", "description": "Ya resuelto", "priority": "5", "h": "201", "value": "0", "lastchange": _H(7)}]
ZV_EVENTOS = [{"eventid": i, "clock": c, "name": "", "severity": "4", "objectid": t, "r_eventid": r, "hosts": [{"name": "Portales VIVO"}]}
              for i, t, c, r in (("2001", "801", _H(240), "r2001"), ("2002", "802", _H(2), "0"), ("2004", "804", _H(2160), "0"))]
ZBX_RECUP["r2001"] = int(_H(216))       # estuvo caído 24 horas
ZBX_ITEMS += [{"hostid": "201", "key_": "agent.ping", "lastclock": _H(0.1)}, {"hostid": "202", "key_": "agent.ping", "lastclock": _H(80)}]


def zabbix_vivo(m: str, p: dict) -> list:
    if m == "host.get":
        return ZV_HOSTS
    nombre = {h["hostid"]: h["name"] for h in ZV_HOSTS}
    texto, valor = ((p.get("search") or {}).get("description") or "").lower(), (p.get("filter") or {}).get("value")
    return [{**{k: v for k, v in t.items() if k != "h"}, "hosts": [{"hostid": t["h"], "name": nombre[t["h"]]}]}
            for t in ZV_TRIGGERS if texto in t["description"].lower() and valor in (None, t["value"])]


def zabbix(cuerpo: bytes, cab) -> tuple[int, dict]:
    try:
        q = json.loads(cuerpo)
    except ValueError:
        return 200, {"jsonrpc": "2.0", "error": {"code": -32700, "message": "Parse error"}, "id": None}
    m, p, i = q.get("method"), q.get("params") or {}, q.get("id")
    err = lambda msg, data="": (200, {"jsonrpc": "2.0", "error": {"code": -32602, "message": msg, "data": data}, "id": i})  # noqa: E731
    ok = lambda r: (200, {"jsonrpc": "2.0", "result": r, "id": i})  # noqa: E731
    nueva = tuple(int(x) for x in ZBX["version"].split(".")[:2]) >= (6, 4)
    if m == "apiinfo.version":
        if "auth" in q:
            return err("Invalid params.", 'The "apiinfo.version" method must be called without the "auth" parameter.')
        return ok(ZBX["version"])
    token = (cab.get("Authorization") or "").removeprefix("Bearer ") if nueva else q.get("auth")
    if token != "zbx-bueno":
        return err("Invalid params.", "Not authorised.")
    if m == "hostgroup.get":
        if p.get("countOutput"):
            return ok("3")
        nombres = (p.get("filter") or {}).get("name") or []
        return ok([{"groupid": g, "name": n} for g, n in (("7", "Grupo Prueba NOC"), ("8", "Grupo Prueba Vivo")) if n in nombres])
    if m in ("host.get", "trigger.get") and p.get("groupids") == ["8"]:
        return ok(zabbix_vivo(m, p))
    if m == "host.get":
        if p.get("groupids") != ["7"]:
            return ok([])
        if not nueva and tuple(int(x) for x in ZBX["version"].split(".")[:2]) < (5, 4):
            return ok([{**{k: v for k, v in h.items() if k != "interfaces"}, "available": (h["interfaces"] or [{}])[0].get("available", "0"),
                        "error": (h["interfaces"] or [{}])[0].get("error", ""),
                        "interfaces": [{k: v for k, v in x.items() if k not in ("available", "error")} for x in h["interfaces"]]} for h in ZBX_HOSTS])
        return ok(ZBX_HOSTS)
    if m == "trigger.get":
        texto = ((p.get("search") or {}).get("description") or "").lower()
        return ok([{"triggerid": t["triggerid"], "description": t["description"], "priority": t["priority"], "hosts": [_HOST[t["hostid"]]]}
                   for t in ZBX_TRIGGERS if texto in t["description"].lower()] if p.get("groupids") == ["7"] else [])
    if m == "event.get":
        if p.get("eventids"):
            por_id = {e["eventid"]: {**e, "value": "1"} for e in ZBX_EVENTOS}
            por_id.update({k: {"eventid": k, "clock": str(v), "value": "0", "name": "", "severity": "0", "r_eventid": "0", "objectid": "0", "hosts": []}
                           for k, v in ZBX_RECUP.items()})
            if len(p["eventids"]) > 500:
                return 400, {}
            return ok([por_id[e] for e in p["eventids"] if e in por_id])
        desde, hasta = int(p.get("time_from", 0)), int(p.get("time_till", 2 ** 40))
        evs = [e for e in ZBX_EVENTOS + (ZV_EVENTOS if p.get("objectids") else []) if desde <= int(e["clock"]) <= hasta]
        if p.get("objectids") is not None:
            evs = [e for e in evs if e["objectid"] in p["objectids"]]
        elif p.get("groupids") != ["7"]:
            evs = []
        return ok(evs)
    if m == "alert.get":
        if p.get("groupids") != ["7"]:
            return ok([])
        desde, hasta = int(p.get("time_from", 0)), int(p.get("time_till", 2 ** 40))
        return ok([a for a in ZBX_ALERTAS if desde <= int(a["clock"]) <= hasta])
    if m == "item.get":
        claves = set((p.get("filter") or {}).get("key_") or [])
        return ok([x for x in ZBX_ITEMS if x["hostid"] in (p.get("hostids") or []) and (not claves or x["key_"] in claves)])
    return err("Method not found.", m)


SATURADO: dict[str, int] = {}


def gemini(ruta: str, cuerpo: bytes, cab) -> tuple[int, dict]:
    """Responde con el esquema pedido. Devuelve las marcas que encuentra ([IP_1], [USUARIO_1]) para probar que se restituyen.
    En el texto: FORZAR_429 = límite de cuota; FORZAR_SEGURIDAD = filtro de contenido; FORZAR_INVALIDO = valores fuera del esquema;
    FORZAR_503_<n>_<marca> = saturado las primeras n veces."""
    if cab.get("x-goog-api-key") != "gem-bueno":
        return 400, {"error": {"code": 400, "message": "API key not valid. Please pass a valid API key.", "status": "INVALID_ARGUMENT"}}
    if not re.search(r"/models/[a-z0-9._-]+:generateContent", ruta):
        return 400, {"error": {"code": 400, "message": "* GenerateContentRequest.model: unexpected model name format\n", "status": "INVALID_ARGUMENT"}}
    if "modelo-inexistente" in ruta:
        return 404, {"error": {"code": 404, "message": "models/modelo-inexistente is not found", "status": "NOT_FOUND"}}
    d = json.loads(cuerpo)
    texto = d["contents"][0]["parts"][0]["text"]
    props = d["generationConfig"]["responseSchema"]["properties"]
    for k, p in props.items():      # como Gemini real: un valor vacío en un enum es un error 400
        for i, v in enumerate(p.get("enum") or []):
            if v == "":
                return 400, {"error": {"code": 400, "status": "INVALID_ARGUMENT", "message":
                             f"* GenerateContentRequest.generation_config.response_schema.properties[{k}].enum[{i}]: cannot be empty\n"}}
    m = re.search(r"FORZAR_503_(\d+)_(\w+)", texto)      # saturado las primeras N veces que llega esa marca
    if m:
        SATURADO[m[2]] = SATURADO.get(m[2], 0) + 1
        if SATURADO[m[2]] <= int(m[1]):
            return 503, {"error": {"code": 503, "message": "This model is currently experiencing high demand.", "status": "UNAVAILABLE"}}
    if "FORZAR_429" in texto:
        return 429, {"error": {"code": 429, "message": "Resource has been exhausted", "status": "RESOURCE_EXHAUSTED"}}
    fin = "SAFETY" if "FORZAR_SEGURIDAD" in texto else "STOP"
    import re as _re
    ip = (_re.search(r"\[IP_\d+\]", texto) or [None])[0] or "N/A"
    us = (_re.search(r"\[USUARIO_\d+\]", texto) or [None])[0] or "N/A"
    if "textos" in props:
        claves = props["textos"]["required"]
        r = {"textos": {k: f"Texto mejorado de {k} para [CLIENTE]." + (" Se registraron 99999 eventos." if i == 0 else "") for i, k in enumerate(claves)}}
    elif "criticidad" in props:
        malo = "FORZAR_INVALIDO" in texto
        r = {"criticidad": "Urgente" if malo else "Alta", "tactica_id": "TA9999" if malo else ("NINGUNA" if "FORZAR_NINGUNA" in texto else "TA0006"), "tecnica": "Brute Force (T1110)",
             "analisis": f"DETALLES DEL EVENTO\n\nUSUARIO: {us}\nIP ORIGEN: {ip}\nIP DESTINO: N/A\nACCIÓN: N/A\n\nSe evidenció actividad sospechosa desde {ip} contra [CLIENTE].",
             "resumen_ejecutivo": f"Se detectaron intentos de acceso con la cuenta {us}.", "acciones_recomendadas": f"Bloquear {ip}\nRestablecer la contraseña de {us}",
             "justificacion": "Varios intentos fallidos seguidos.", "confianza": "Media", "datos_faltantes": "Confirmar si el usuario reconoce los accesos."}
    else:
        r = {"ok": "sí"}
    return 200, {"candidates": [{"content": {"role": "model", "parts": [{"text": json.dumps(r, ensure_ascii=False)}]}, "finishReason": fin}],
                 "usageMetadata": {"promptTokenCount": len(texto) // 4, "candidatesTokenCount": 150, "totalTokenCount": len(texto) // 4 + 150}}


class Web(BaseHTTPRequestHandler):
    def _r(self, codigo, cuerpo=b"{}", tipo="application/json", extra=()):
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(cuerpo)

    def log_message(self, *a):
        pass

    def do_POST(self):
        cuerpo = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        PETICIONES.append({"ruta": self.path, "metodo": "POST", "cuerpo": cuerpo.decode("utf-8", "replace")})
        if self.path == "/zabbix/api_jsonrpc.php":
            PETICIONES[-1]["auth"] = self.headers.get("Authorization")
            codigo, r = zabbix(cuerpo, self.headers)
            return self._r(codigo, json.dumps(r).encode(), "application/json-rpc")
        if self.path.endswith("/oauth2/v2.0/token"):   # inicio de sesión de Microsoft (Entra ID)
            f = parse_qs(cuerpo.decode())
            ok = f.get("client_id") == ["cid-bueno"] and f.get("client_secret") == ["secreto-bueno"] and f.get("grant_type") == ["client_credentials"]
            return self._r(200, b'{"access_token": "tok-sp", "expires_in": 3600}') if ok else self._r(401, b'{"error": "invalid_client"}')
        if self.path.startswith(RAIZ_GRAPH) and self.path.endswith(":/children"):   # crear carpeta en SharePoint
            if self.headers.get("Authorization") != "Bearer tok-sp":
                return self._r(401)
            if ESTADO["sp_lectura"]:
                return self._r(403, b'{"error": {"code": "accessDenied"}}')
            padre = unquote(self.path[len(RAIZ_GRAPH):-len(":/children")])
            nueva = f"{padre}/{json.loads(cuerpo)['name']}"
            if not _existe_sp(padre):
                return self._r(404)
            if _existe_sp(nueva):
                return self._r(409, b'{"error": {"code": "nameAlreadyExists"}}')
            CARPETAS_SP.add(nueva)
            return self._r(201, json.dumps({"name": nueva, "folder": {}}).encode())
        if ":generateContent" in self.path:     # Gemini (asistente de IA)
            PETICIONES[-1]["clave"] = self.headers.get("x-goog-api-key")
            codigo, r = gemini(self.path, cuerpo, self.headers)
            return self._r(codigo, json.dumps(r).encode())
        if self.path.endswith("/changeActiveEntities"):
            return self._r(200, b"true")
        if self.path.endswith("/Entity"):
            if self.headers.get("Session-Token") != "s":
                return self._r(401, b'["ERROR_SESSION_TOKEN_INVALID","sesion"]')
            e = json.loads(cuerpo)["input"]
            if any(x["name"] == e["name"] and x["entities_id"] == e["entities_id"] for x in ENTIDADES.values()):
                return self._r(400, b'["ERROR_GLPI_ADD","duplicada"]')
            i = max(ENTIDADES) + 1
            ENTIDADES[i] = {"id": i, "name": e["name"], "entities_id": e["entities_id"], "comment": e.get("comment")}
            return self._r(201, json.dumps({"id": i, "message": ""}).encode())
        if self.path.endswith("/Document"):
            if self.headers.get("Session-Token") != "s" or not ESTADO["glpi"]:
                return self._r(400, b'["ERROR","falla simulada"]')
            msg = BytesParser(policy=POLITICA).parsebytes(f"Content-Type: {self.headers['Content-Type']}\r\n\r\n".encode() + cuerpo)
            partes = {p.get_param("name", header="content-disposition"): p for p in msg.iter_parts()}
            man, arch = json.loads(partes["uploadManifest"].get_payload(decode=True))["input"], partes.get("filename[0]")
            if not arch or man.get("_filename") != [arch.get_filename()]:
                return self._r(400, b'["ERROR_UPLOAD_FILE_TOO_BIG_POST_MAX_SIZE","sin archivo"]')
            i = 301 + len(DOCUMENTOS)
            DOCUMENTOS[i] = {"id": i, **man, "archivo": arch.get_filename(), "tipo": arch.get_content_type(),
                             "tamano": len(arch.get_payload(decode=True))}
            return self._r(201, json.dumps({"id": i, "message": "Document move succeeded."}).encode())
        if self.path.endswith(("/ITILFollowup", "/ITILSolution")) and ESTADO["glpi"]:
            e = json.loads(cuerpo)["input"]
            sol = self.path.endswith("/ITILSolution")
            i = _agrega(SOLUCIONES if sol else SEGUIMIENTOS, int(e["items_id"]), 7, e["content"])
            t = PROPIOS.get(int(e["items_id"])) or TICKETS.get(int(e["items_id"]))
            if sol and t and int(e["items_id"]) != 7001:   # GLPI pasa el ticket a resuelto; el 7001 prueba el caso contrario
                t["status"] = 5
            return self._r(201, json.dumps({"id": i, "message": ""}).encode())
        if self.path.endswith("/Group_Ticket") and ESTADO["glpi"]:
            e = json.loads(cuerpo)["input"]
            i = 1 + max([0, *(x["id"] for l in GRUPOS.values() for x in l)])
            GRUPOS.setdefault(int(e["tickets_id"]), []).append({"id": i, "tickets_id": e["tickets_id"], "groups_id": e["groups_id"], "type": e["type"]})
            return self._r(201, json.dumps({"id": i, "message": ""}).encode())
        if self.path.endswith("/Ticket") and ESTADO["glpi"]:
            e = json.loads(cuerpo)["input"]
            if ESTADO["varios"]:
                i = max([8000, *PROPIOS]) + 1
                PROPIOS[i] = {"id": i, "users_id_recipient": 7, "date": _ahora_glpi(), "status": 2 if e.get("_groups_id_assign") else 1, **e}
                if e.get("_groups_id_assign"):
                    GRUPOS[i] = [{"id": 100000 + i, "tickets_id": i, "groups_id": e["_groups_id_assign"], "type": 2}]
                if ESTADO["perder"]:
                    ESTADO["perder"] = False
                    return self._r(504, b"<html>gateway timeout</html>")
                return self._r(201, json.dumps({"id": i, "message": ""}).encode())
            PROPIOS[7001] = {"id": 7001, "status": 1, "content": e["content"]}
        self._r(400 if not ESTADO["glpi"] else 201, b'["ERROR","falla simulada"]' if not ESTADO["glpi"] else b'{"id": 7001}')

    def do_DELETE(self):
        PETICIONES.append({"ruta": self.path, "metodo": "DELETE", "cuerpo": "", "auth": self.headers.get("Authorization")})
        if not ESTADO["glpi"] or "/Group_Ticket/" not in self.path:
            return self._r(400, b'["ERROR","falla simulada"]')
        i = int(self.path.rsplit("/", 1)[-1])
        for tid, l in GRUPOS.items():
            GRUPOS[tid] = [x for x in l if x["id"] != i]
        self._r(200, b'[{"ok": true}]')

    def do_PUT(self):
        cuerpo = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        PETICIONES.append({"ruta": self.path, "metodo": "PUT", "cuerpo": cuerpo.decode("utf-8", "replace")[:2000],
                           "auth": self.headers.get("Authorization")})
        if self.path.startswith(RAIZ_GRAPH) and self.path.endswith(":/content"):   # subir o reemplazar un archivo
            if self.headers.get("Authorization") != "Bearer tok-sp":
                return self._r(401)
            if ESTADO["sp_lectura"]:
                return self._r(403, b'{"error": {"code": "accessDenied"}}')
            ruta = unquote(self.path[len(RAIZ_GRAPH):-len(":/content")])
            if not _existe_sp(os.path.dirname(ruta)):
                return self._r(404, b'{"error": {"code": "itemNotFound"}}')
            nuevo = ruta not in SUBIDOS
            SUBIDOS[ruta] = {"tamano": len(cuerpo), "veces": SUBIDOS.get(ruta, {}).get("veces", 0) + 1,
                             "texto": cuerpo.decode("utf-8", "replace")[:500]}
            return self._r(201 if nuevo else 200, json.dumps({"name": os.path.basename(ruta)}).encode())
        tid, e = int(self.path.rsplit("/", 1)[-1]), json.loads(cuerpo)["input"]
        if not ESTADO["glpi"]:
            return self._r(400, b'["ERROR","falla simulada"]')
        t = PROPIOS.get(tid) or TICKETS.get(tid) or PROPIOS.setdefault(tid, {"id": tid, "status": 2})
        if ESTADO["cerrado"] and t["status"] == 6:    # no deja tocar un ticket cerrado
            e.pop("status", None)
        if "status" in e and not (ESTADO["rechazo"] and e["status"] == 10):   # GLPI ignora la transición sin error
            t["status"] = e["status"]
        if "content" in e:
            t["content"] = e["content"]
        self._r(200, json.dumps([{str(tid): True, "message": ""}]).encode())

    def do_GET(self):
        p, h = self.path, self.headers
        if p == "/_ver":
            return self._r(200, json.dumps({"correos": CORREOS, "peticiones": PETICIONES}).encode())
        if p.startswith("/_zabbix_version/"):
            ZBX["version"] = p.split("/")[-1]
            return self._r(200)
        if p.startswith("/_poner/"):
            _, _, k, v = p.split("/")
            ESTADO[k] = v == "si"
            return self._r(200)
        u = urlsplit(p)
        if u.path.startswith(("/v1.0/", "/_descarga/")):
            PETICIONES.append({"ruta": p, "auth": h.get("Authorization")})
        if u.path.startswith("/v1.0/"):   # Microsoft Graph (solo lectura)
            if h.get("Authorization") != "Bearer tok-sp":
                return self._r(401, b'{"error": {"code": "InvalidAuthenticationToken"}}')
            ruta = unquote(u.path[len("/v1.0"):])
            if ruta.startswith("/sites/") and ":" in ruta:
                return self._r(404) if ruta.endswith("/NOEXISTE") else self._r(200, b'{"id": "sitio1"}')
            if ruta == "/sites/sitio1/drive":
                return self._r(200, b'{"id": "drive1"}')
            if ruta == "/sites/sitio1/drives":
                return self._r(200, b'{"value": [{"id": "drive1", "name": "Documentos"}, {"id": "drive2", "name": "Otra"}]}')
            if ruta.startswith("/drives/drive1/root") and ruta.endswith("/children"):
                rel = ruta[len("/drives/drive1/root:/"):-len(":/children")] if ruta.startswith("/drives/drive1/root:/") else ""
                d = os.path.join(SP, rel)
                if ".." in rel.split("/") or not os.path.isdir(d):
                    return self._r(404, b'{"error": {"code": "itemNotFound"}}')
                todos = sorted(os.listdir(d))
                pag = int(parse_qs(u.query).get("pag", ["1"])[0])
                trozo = todos[(pag - 1) * 4:pag * 4]   # páginas de 4 para probar @odata.nextLink
                res = {"value": [_item(os.path.join(rel, n) if rel else n) for n in trozo]}
                if pag * 4 < len(todos):
                    host = "http://otro.example:9000" if ESTADO["ajeno"] else "http://sim:9000"
                    res["@odata.nextLink"] = f"{host}{u.path}?pag={pag + 1}"
                return self._r(200, json.dumps(res).encode())
            if ruta.startswith("/drives/drive1/items/") and ruta.endswith("/content"):
                i = ruta.split("/")[4]
                return self._r(302, b"", extra=[("Location", f"http://sim:9000/_descarga/{i}")])
            return self._r(404)
        if u.path.startswith("/_descarga/"):
            rel = _rel(u.path.split("/")[2])
            if ".." in rel.split("/"):
                return self._r(404)
            with open(os.path.join(SP, rel), "rb") as f:
                return self._r(200, f.read(), "application/octet-stream")
        if p.startswith("/_ticket/"):
            _, _, tid, ent, urg, est, atras, titulo = p.split("/", 7)
            fecha = (datetime.now(timezone(timedelta(hours=-5))) - timedelta(minutes=int(atras))).strftime("%Y-%m-%d %H:%M:%S")
            TICKETS[int(tid)] = {"id": int(tid), "name": unquote(titulo), "content": CONTENIDO, "entities_id": int(ent),
                                 "urgency": int(urg), "status": int(est), "date": fecha}
            return self._r(200)
        if p.startswith("/_estado/"):
            _, _, tid, est = p.split("/")
            (TICKETS.get(int(tid)) or PROPIOS[int(tid)])["status"] = int(est)
            return self._r(200)
        if p.startswith("/_glpi_"):   # lo que una persona haría en GLPI: /_glpi_<acción>/<ticket>/<usuario>/<texto>
            _, accion, tid, usuario, texto = p.split("/", 4)
            tid, usuario, texto = int(tid), int(usuario), unquote(texto)
            t = TICKETS.get(tid) or PROPIOS[tid]
            if accion == "_glpi_seguimiento":
                _agrega(SEGUIMIENTOS, tid, usuario, texto)
            elif accion == "_glpi_solucion":
                _agrega(SOLUCIONES, tid, usuario, texto)
                t["status"] = 5
            elif accion == "_glpi_tecnico":
                PERSONAS.setdefault(tid, []).append({"users_id": usuario, "type": 2})
                t["status"] = 2
            elif accion == "_glpi_crea":     # quien lo crea queda de solicitante y de técnico, como en el GLPI real
                t["users_id_recipient"] = usuario
                PERSONAS[tid] = [{"users_id": usuario, "type": 1}, {"users_id": usuario, "type": 2}]
                t["status"] = 2
            elif accion == "_glpi_titulo":
                t["name"] = texto
            elif accion == "_glpi_categoria":
                t["itilcategories_id"] = int(texto)
            return self._r(200)
        PETICIONES.append({"ruta": p, "auth": h.get("Authorization"), "apikey": h.get("x-apikey"), "app": h.get("App-Token")})
        if p.endswith("/initSession"):
            if h.get("App-Token") != "app-bueno" or h.get("Authorization") != "user_token user-bueno":
                return self._r(401, b'["ERROR_GLPI_LOGIN","token"]')
            return self._r(200, b'{"session_token": "s"}')
        if p.endswith("/getFullSession"):
            return self._r(200, b'{"session": {"glpiname": "soc.api", "glpiID": 7, "glpiactive_entity_name": "Raiz"}}')
        if urlsplit(p).path.endswith("/Entity"):
            return self._r(200, json.dumps(list(ENTIDADES.values())).encode())
        if p == "/_subidos":
            return self._r(200, json.dumps({"archivos": SUBIDOS, "carpetas": sorted(CARPETAS_SP)}).encode())
        if p == "/_glpi":
            return self._r(200, json.dumps({"propios": PROPIOS, "documentos": DOCUMENTOS, "tickets": TICKETS, "grupos": GRUPOS}).encode())
        if p == "/_entidades":
            return self._r(200, json.dumps(ENTIDADES).encode())
        partes = urlsplit(p).path.split("/")
        if len(partes) > 3 and partes[-3] == "Ticket" and partes[-1] in ("Ticket_User", "ITILFollowup", "ITILSolution", "Group_Ticket"):
            if not ESTADO["glpi"]:
                return self._r(400, b'["ERROR","falla simulada"]')
            return self._r(200, json.dumps({"Ticket_User": PERSONAS, "ITILFollowup": SEGUIMIENTOS, "ITILSolution": SOLUCIONES, "Group_Ticket": GRUPOS}[partes[-1]].get(int(partes[-2]), [])).encode())
        if len(partes) > 2 and partes[-2] == "User":
            u = GLPI_USUARIOS.get(int(partes[-1]))
            return self._r(200, json.dumps(u).encode()) if u else self._r(404, b'["ERROR_ITEM_NOT_FOUND",""]')
        if urlsplit(p).path.endswith("/search/Ticket"):
            q = parse_qs(urlsplit(p).query)
            campo, valor = q.get("criteria[2][field]", [""])[0], q.get("criteria[2][value]", [""])[0]
            if q.get("criteria[1][field]") == ["15"] and (campo == "7" or (campo == "1" and valor.startswith("Escalamiento"))) and "criteria[3][field]" not in q:
                todos = {**TICKETS, **PROPIOS}
                filas = [{"2": i} for i, t in todos.items() if t["status"] not in (5, 6)
                         and (valor.lower() in t.get("name", "").lower() if campo == "1" else str(t.get("itilcategories_id") or 0) == valor)]
                return self._r(200, json.dumps({"totalcount": len(filas), "count": len(filas), **({"data": filas} if filas else {})}).encode())
            if q.get("criteria[0][field]") == ["1"]:      # por el título: los que creó la plataforma
                filas = [{"1": t["name"], "2": i} for i, t in PROPIOS.items() if q["criteria[0][value]"][0] in t.get("name", "")]
                return self._r(200, json.dumps({"totalcount": len(filas), "count": len(filas), **({"data": filas} if filas else {})}).encode())
            abiertos = [t for t in sorted(TICKETS) if TICKETS[t]["status"] < 5] if q.get("criteria[0][value]") == ["notold"] else sorted(TICKETS)
            return self._r(200, json.dumps({"totalcount": len(abiertos), "count": len(abiertos), "data": [{"2": t} for t in abiertos]}).encode())
        if "/Ticket/" in p:
            tid = p.rsplit("/", 1)[-1]
            if tid.isdigit() and int(tid) in PROPIOS:   # los que crea la plataforma (e2e_alertas también simula uno del SIEM con el 7001)
                return self._r(200, json.dumps(PROPIOS[int(tid)]).encode())
            if tid.isdigit() and int(tid) in TICKETS:
                return self._r(200, json.dumps(TICKETS[int(tid)]).encode())
            return self._r(200, b'{"status": 2}')
        if p.startswith("/phoenix/rest/config/Domain"):
            return self._r(200 if h.get("Authorization") == "Basic " + base64.b64encode(b"super/lector:forti-buena").decode() else 401, b"<r/>", "text/xml")
        if p == "/redirige":
            return self._r(302, b"", extra=[("Location", "http://db:5432/")])
        if p == "/generica":
            return self._r(200 if h.get("x-apikey") == "clave-generica" else 403, b'{"secreto":"contenido-remoto"}')
        self._r(404)


class Smtp(socketserver.StreamRequestHandler):
    def di(self, s):
        self.wfile.write((s + "\r\n").encode())

    def handle(self):
        if not ESTADO["smtp"]:
            return self.di("421 no disponible")
        self.di("220 sim")
        para, datos = [], None
        while True:
            l = self.rfile.readline()
            if not l:
                return
            c = l.decode("utf-8", "replace").strip()
            u = c.upper()
            if u.startswith(("EHLO", "HELO")):
                self.di("250 sim")
            elif u.startswith("MAIL"):
                para = []
                self.di("250 ok")
            elif u.startswith("RCPT"):
                para.append(c[8:].strip("<>: "))
                self.di("250 ok")
            elif u == "DATA":
                self.di("354 va")
                datos = b""
                while (x := self.rfile.readline()) not in (b".\r\n", b""):
                    datos += x
                CORREOS.append({"para": para, "texto": datos.decode("utf-8", "replace")})
                self.di("250 ok")
            elif u == "QUIT":
                return self.di("221 chao")
            else:
                self.di("250 ok")


socketserver.ThreadingTCPServer.allow_reuse_address = True
threading.Thread(target=socketserver.ThreadingTCPServer(("0.0.0.0", 2525), Smtp).serve_forever, daemon=True).start()
ThreadingHTTPServer(("0.0.0.0", 9000), Web).serve_forever()
