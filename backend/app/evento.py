"""Datos del evento que el analista escribe en el análisis (IP, puerto, acción y firma), con las variantes de nombre que usa el equipo.

También «reactiva» lo que se escribe desactivado para que no sea un enlace (203.0.113[.]8, hxxp://…): sin eso no se
reconocen como IP, dominio ni correo, ni aquí ni al ocultar los datos para la IA.
"""
import ipaddress
import re
from functools import lru_cache
from typing import NamedTuple

from .normalizacion import clave

_A, _C = r"\s?[\[({]\s?", r"\s?[\])}]\s?"
_PUNTO = re.compile(rf"(?<=[\w-]){_A}(?:\.|dot|punto){_C}(?=[\w-])", re.I)
# Entre números se aceptan también los errores al escribirlo: .[.]  [.].  [.]]  \\[.]  [.
_PUNTO_N = re.compile(r"(?<=\d)(?=[^\d\s]{0,5}\.)(?=[^\d\s]{0,5}[\[\](){}])[\\.\[\](){}]{2,6}(?=\d)")
_ARROBA = re.compile(rf"(?<=[\w.+-]){_A}(?:@|at|arroba){_C}(?=\w)", re.I)
_DOS_PUNTOS = re.compile(r"(?<=[\w:])[\[({](:|://)[\])}](?=[\w:/])")
_ESQUEMA = re.compile(r"\b(?:h[x*]{2}p|f[x*]p)(s?)(?=:|\[)", re.I)
IPV4 = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d]|\.\d)")


def reactivar(t: str) -> str:
    """203.0.113[.]8 → 203.0.113.8; ana[@]ejemplo[.]com → ana@ejemplo.com; hxxps[:]//malo[.]com → https://malo.com."""
    if not any(x in t for x in "[({") and "xx" not in t.lower() and "**" not in t:
        return t
    t = _ESQUEMA.sub(lambda m: ("ftp" if m[0][0] in "fF" else "http") + m[1].lower(), t)
    return _DOS_PUNTOS.sub(r"\1", _ARROBA.sub("@", _PUNTO.sub(".", _PUNTO_N.sub(".", t))))


def ips(t: str | None) -> list[ipaddress.IPv4Address]:
    salida = []
    for x in IPV4.findall(reactivar(t or "")):
        try:
            ip = ipaddress.IPv4Address(x)
        except ValueError:
            continue
        if ip not in salida:
            salida.append(ip)
    return salida


class Evento(NamedTuple):
    origen: tuple          # IPv4Address, en el orden en que se escribieron
    puertos: tuple         # puertos de destino
    accion: str | None     # permitido | detectado | bloqueado (lo demás no dice si pasó o no)
    firma: str | None      # nombre del ataque o firma del IPS


_LINEA = re.compile(r"^[ \t•*\-]*([^\n:=]{2,60}?)[ \t]*[:=][ \t]*(.*)$", re.M)
_CAMPOS = (
    ("origen", re.compile(r"\b(source ips?|src ?ip|ips? (de )?origen)\b")),
    ("puerto", re.compile(r"\b(destination( \w+)* ports?|dst ?port|puertos?( de)? destino)\b|^(puertos?|ports?)$")),
    ("accion", re.compile(r"\b(action|accion)\b")),
    ("firma", re.compile(r"\b(attack (name|signature)|nombre del ataque|firma|signature)\b(?!.* id$)")),
)
_BLOQUEO = re.compile(r"\b(no permitid\w+|not allowed|disallow\w*|den(y|ied|egad\w+)|drop\w*|block\w*|bloque\w+|reset|reject\w*|rechaz\w+|prevent\w*|quarantin\w*)\b")
_PASO = re.compile(r"\b(no bloquead\w+|not blocked|unblocked|allow\w*|accept\w*|acept\w+|permit\w*|pass(ed|through)?)\b")
_DETECTO = re.compile(r"\b(detect\w*|monitor\w*|alert\w*)\b")


def _accion(v: str) -> str | None:
    v = clave(v)
    if re.search(r"\b(no bloquead|not blocked)", v):
        return "permitido"
    if re.search(r"\b(no permitid|not allowed)", v):
        return "bloqueado"
    # Si el caso junta eventos que pasaron y bloqueados, manda lo que pasó
    return "permitido" if _PASO.search(v) else "bloqueado" if _BLOQUEO.search(v) else "detectado" if _DETECTO.search(v) else None


def _firma(v: str) -> str | None:
    v = re.split(r"\s*(?:\n|;|\s[/|–-]\s|,\s)", v)[0]
    v = " ".join(re.sub(r"\([^)]*\)?", " ", v).split()).strip(" .\"'")
    if not v or len(v) > 90 or clave(v) in ("n a", "na", "no aplica", ""):
        return None
    return v if re.search(r"[A-Za-z]{2}", v) else f"Firma {v}"


@lru_cache(maxsize=8000)
def leer(analisis: str | None) -> Evento:
    t = analisis or ""
    v: dict[str, str] = {}
    lineas = list(_LINEA.finditer(t))
    for i, m in enumerate(lineas):
        k = clave(m[1])
        campo = next((c for c, rx in _CAMPOS if rx.search(k)), None)
        if not campo or campo in v:
            continue
        valor = m[2].strip()
        if not valor:       # la lista va debajo del título, hasta el siguiente campo o una línea en blanco
            fin = lineas[i + 1].start() if i + 1 < len(lineas) else len(t)
            valor = re.split(r"\n\s*\n", t[m.end():fin].strip("\r\n"))[0][:400].strip()
        if valor and clave(valor) not in ("n a", "na"):
            v[campo] = valor
    puertos: list[int] = []
    for x in re.findall(r"(?<![\w.-])\d{1,5}(?![\w.-]*\d|\.\d|\s*(?:evento|vez|veces|puerto|intento|conexion))", re.sub(r"\([^)]*\)", " ", reactivar(v.get("puerto", "")))):
        if 0 < int(x) < 65536 and int(x) not in puertos:
            puertos.append(int(x))
    return Evento(tuple(ips(v.get("origen"))), tuple(puertos[:12]), _accion(v["accion"]) if "accion" in v else None, _firma(v["firma"]) if "firma" in v else None)
