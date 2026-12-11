"""Anexos de los clientes cuya fuente es Wazuh: tablas de OpenSearch Dashboards exportadas en CSV.

Las columnas llegan como «data.srccountry: Descending» … «Count» y son campos del FortiGate (srccountry, dstport, action…).
A diferencia de FortiSIEM, ni el nombre de la columna dice si el tráfico es entrante o saliente ni la consulta garantiza
que haya sido permitido: se deduce por fila (países, rol de la interfaz y acción) y lo que no corresponde no se cuenta.
"""
import re
from collections import Counter

from ..normalizacion import clave
from . import anexos as ax
from .paises import es_colombia, pais_es

_ORDEN = re.compile(r"\s*:\s*(ascending|descending)\s*$", re.IGNORECASE)
_TOTAL = ("count", "total", "recuento", "conteo")
# el FortiGate llama «Reserved» a las direcciones privadas
SIN_PAIS = ("", "reserved", "n a", "unknown")
# clear_session: el sensor de DoS cierra la sesión del ataque
BLOQUEO = (*ax.ACCIONES_BLOQUEO, "clear")
# no son conexiones aceptadas: sin respuesta, consulta DNS fallida e inicio de sesión (se registra otra vez al cerrarse)
SIN_CONEXION = ("ip conn", "dns", "start")
# tamaños de tabla usuales de un panel: si hay justo esa cantidad de valores, es probable que haya más sin exportar
TAMANOS = (5, 10, 15, 20, 25, 30, 50, 100, 200, 250, 500, 1000)
TITULOS = {"devname": "Dispositivo", "srcip": "IP de origen", "dstip": "IP de destino", "srccountry": "País de origen",
           "dstcountry": "País de destino", "srcport": "Puerto de origen", "dstport": "Puerto de destino", "service": "Servicio",
           "action": "Acción", "attack": "Ataque", "severity": "Severidad", "direction": "Dirección",
           "srcintfrole": "Interfaz de origen", "dstintfrole": "Interfaz de destino"}


def es_wazuh(enc: list) -> bool:
    return any(isinstance(c, str) and (c.strip().lower().startswith("data.") or _ORDEN.search(c)) for c in enc)


def _campo(c) -> str:
    c = _ORDEN.sub("", str(c or "").strip()).lower()
    return c.removeprefix("data.").removesuffix(".keyword")


def _cuenta(v) -> int:
    s = (ax._txt(v) or "").replace(" ", "")
    if re.fullmatch(r"\d{1,3}(\.\d{3})+", s):      # 5.274 con separador de miles en español: es una cuenta, no un decimal
        s = s.replace(".", "")
    return int(ax._num(s))


def _filas(enc: list, filas) -> tuple[list[str], list[dict]]:
    campos = [_campo(c) for c in enc]
    it = next((i for i in range(len(campos) - 1, -1, -1) if campos[i] in _TOTAL or campos[i].startswith("count")), None)
    if it is None:
        return campos, []
    salida = []
    for r in filas:
        if len(r) < len(campos):
            continue
        f = {k: (ax._txt(v) or "") for k, v in zip(campos, r)}
        f["total"] = _cuenta(r[it])
        f["crudo"] = r
        if f["total"] > 0:
            salida.append(f)
    return campos, salida


# ------------------------------------------------------------------ qué cuenta
def _publico(pais: str | None) -> bool | None:
    return None if pais is None else clave(pais) not in SIN_PAIS


def _pista(nombre: str) -> str | None:
    n = clave(nombre)
    e, s = "entrant" in n, "salient" in n
    return None if e == s else "entrantes" if e else "salientes"


def sentido(f: dict, pista: str | None = None) -> str | None:
    """entrantes, salientes, interno (los dos extremos privados) o None si el archivo no permite saberlo."""
    origen, destino = _publico(f.get("srccountry")), _publico(f.get("dstcountry"))
    if origen is False and destino is False:
        return "interno"
    if origen and not destino:
        return "entrantes"
    if destino and not origen:
        return "salientes"
    rol_o, rol_d = f.get("srcintfrole", "").lower(), f.get("dstintfrole", "").lower()
    if rol_o == "wan" or (rol_d == "lan" and rol_o != "lan"):
        return "entrantes"
    if rol_d == "wan" or rol_o == "lan":
        return "salientes"
    d = f.get("direction", "").lower()
    return "entrantes" if d.startswith("in") else "salientes" if d.startswith("out") else pista


def _bloqueado(f: dict) -> bool:
    a = clave(f.get("action"))
    return any(x in a for x in BLOQUEO)


def _permitido(f: dict) -> bool:
    return not _bloqueado(f) and clave(f.get("action")) not in SIN_CONEXION


def tipo_de(campos: list[str]) -> str | None:
    if "attack" in campos:
        return "ips"
    if "dstport" in campos:
        return "puertos"
    if "srccountry" in campos or "dstcountry" in campos:
        return "paises"
    return None


# ------------------------------------------------------------------ lectura
def _miles(v: int) -> str:
    return f"{v:,}".replace(",", ".")


def _recortes(campos: list[str], filas: list[dict]) -> list[str]:
    for k in (x for x in campos if x in ("srcip", "dstip", "srccountry", "dstcountry", "dstport", "attack")):
        n = len({f[k] for f in filas})
        if n in TAMANOS:
            return [f"trae justo {n} valores en «{TITULOS[k]}»: puede estar recortado por el tamaño de la tabla en Wazuh"]
    return []


def _clasificar(filas: list[dict], pista: str | None) -> tuple[dict[str, list[dict]], Counter]:
    """({sentido: filas que cuentan}, eventos que no se cuentan por motivo)."""
    cuentan: dict[str, list[dict]] = {"entrantes": [], "salientes": []}
    fuera: Counter = Counter()
    for f in filas:
        s = sentido(f, pista)
        if s == "interno":
            fuera["entre direcciones privadas"] += f["total"]
        elif s is None:
            fuera["sin saber si entran o salen"] += f["total"]
        elif not _permitido(f):
            fuera["bloqueados" if _bloqueado(f) else "de conexiones fallidas"] += f["total"]
        else:
            cuentan[s].append(f)
    return cuentan, fuera


def leer(enc: list, filas, nombre: str) -> list[dict]:
    campos, datos = _filas(enc, filas)
    tipo = tipo_de(campos)
    if not tipo:
        raise ax.ErrorAnexo(f"{nombre}: no se reconocieron las columnas de Wazuh. Se esperan data.srccountry o data.dstcountry "
                            "(países), data.dstport (puertos) o data.attack (IPS), con su Count.")
    if not datos:
        raise ax.ErrorAnexo(f"{nombre}: el archivo no trae eventos")
    avisos = _recortes(campos, datos)
    base = {"origen": nombre, "filas": len(datos)}

    if tipo == "ips":
        bloq, perm, sev = Counter(), Counter(), {}
        for f in datos:
            if not f["attack"]:
                continue
            (bloq if _bloqueado(f) else perm)[f["attack"]] += f["total"]
            if f.get("severity"):
                sev[f["attack"]] = f["severity"]
        fmt = lambda c: [{"ataque": a, "total": v, "severidad": sev.get(a)} for a, v in c.most_common(ax.TOP)]  # noqa: E731
        return [{**base, "tipo": "ips", "datos": {"bloqueados": fmt(bloq), "permitidos": fmt(perm)}, "avisos": avisos}]

    cuentan, fuera = _clasificar(datos, _pista(nombre))
    if not cuentan["entrantes"] and not cuentan["salientes"]:
        motivo = fuera.most_common(1)[0][0]
        if motivo.startswith("entre"):
            raise ax.ErrorAnexo(f"{nombre}: todo el tráfico es entre direcciones privadas, así que no sirve para el informe. En Wazuh "
                                "exporte los entrantes con el filtro data.srcintfrole: wan y los salientes con data.dstintfrole: wan.")
        if motivo.startswith("sin saber"):
            raise ax.ErrorAnexo(f"{nombre}: no se puede saber si el tráfico es entrante o saliente. Agregue la columna data.srcintfrole "
                                "o ponga «entrantes» o «salientes» en el nombre del archivo.")
        raise ax.ErrorAnexo(f"{nombre}: no trae tráfico permitido (todos los eventos son {motivo})")
    if fuera:
        avisos.append("no se contaron " + ", ".join(f"{_miles(v)} eventos {m}" for m, v in fuera.most_common()))
    if "action" not in campos:
        avisos.append("no trae data.action: no se puede comprobar que el tráfico haya sido permitido")

    if tipo == "puertos":
        lados = {}
        for lado, fs in cuentan.items():
            c: Counter = Counter()
            for f in fs:
                p = int(ax._num(f["dstport"]))
                if p and p not in ax.PUERTOS_COMUNES:
                    c[(p, f.get("service") or str(p))] += f["total"]
            lados[lado] = [{"puerto": p, "servicio": s, "total": v} for (p, s), v in c.most_common(ax.TOP)]
        con = [lado for lado, fs in cuentan.items() if fs]
        return [{**base, "tipo": "puertos", "datos": lados, "avisos": avisos, **({"lado": con[0]} if len(con) == 1 else {})}]

    salida = []
    for lado, columna in (("entrantes", "srccountry"), ("salientes", "dstcountry")):
        c = Counter()
        for f in cuentan[lado]:
            if _publico(f.get(columna)) and not es_colombia(f[columna]):
                c[pais_es(f[columna])] += f["total"]
        if c:
            salida.append({**base, "tipo": f"paises_{lado}", "avisos": avisos,
                           "datos": [{"pais": p, "total": v} for p, v in c.most_common(ax.TOP)]})
    if not salida:
        raise ax.ErrorAnexo(f"{nombre}: no trae tráfico con países diferentes a Colombia")
    return salida


def para_anexo(enc: list, filas, tipo: str, nombre: str) -> tuple[list, list]:
    """(encabezados en español, filas) para el anexo Excel: solo lo que cuenta en el informe."""
    campos, datos = _filas(enc, filas)
    if tipo != "ips":
        cuentan, _ = _clasificar(datos, _pista(nombre))
        lados = [x for x in cuentan if tipo.endswith(x)] or list(cuentan)
        datos = [f for x in lados for f in cuentan[x]]
    columnas = [k for k in campos if k not in _TOTAL and not k.startswith("count")]

    def celda(f, k):
        if k in ("srccountry", "dstcountry"):
            return pais_es(f[k]) if _publico(f[k]) else "Red privada"
        return f[k]
    return [*(TITULOS.get(k, k) for k in columnas), "Total"], [[*(celda(f, k) for k in columnas), f["total"]] for f in datos]
