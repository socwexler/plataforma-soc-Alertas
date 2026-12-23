"""Asistente de IA con Gemini (idea del jefe del SOC, 2026-12-14). Propone; nunca actúa ni guarda por su cuenta.

- Textos del informe: redacta sobre las cifras que calcula la plataforma (agregadas); las cifras no las cambia la IA.
- Análisis del N1: con la alerta, el ticket del SIEM, la base de conocimiento y casos anteriores del mismo cliente
  propone criticidad, táctica, análisis, resumen y acciones. El N1 decide qué usa.
- Medición: cada consulta queda en `ia_usos` (tiempo, tokens, qué se propuso y qué se usó).

Controles: solo clientes habilitados en su ficha (`Cliente.ia_activa`); todo lo que sale se anonimiza (IP, correos,
dominios, usuarios, equipos, MAC, URL y el nombre del cliente) y se restituye al volver; la clave va cifrada, la usa solo
el servidor y nunca se registra; límite de consultas por día. El texto del SIEM puede traer instrucciones de un atacante
(«prompt injection»): va marcado como datos y la respuesta solo se muestra como sugerencia.
"""
import difflib
import ipaddress
import json
import re
import time
from datetime import datetime
from urllib.parse import quote, urlsplit
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import settings
from .evento import reactivar
from .models import Cliente, IaUso, Usuario

CRITICIDADES = ["Crítica", "Alta", "Media", "Baja"]
MAX_TEXTO = 8000          # por campo enviado (ticket, log)


class ErrorIA(Exception):
    pass


def activo() -> bool:
    return bool(settings.ia_activa and settings.ia_url and settings.ia_modelo and settings.ia_clave)


def disponible(cliente: Cliente) -> None:
    if not activo():
        raise ErrorIA("El asistente de IA no está activado (Configuración → Asistente de IA)")
    if not cliente.ia_activa:
        raise ErrorIA(f"{cliente.codigo} no tiene habilitado el asistente de IA: lo habilita el Líder SOC en la ficha del cliente "
                      "(Conexiones), cuando esté aprobado enviar sus datos al servicio de IA")


# ------------------------------------------------------------------ anonimizado
# También al final de una frase («… desde 10.0.0.1.») y partida en dos líneas, como quedan algunos registros pegados
_IPV4 = r"(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\r?\n?\.\r?\n?){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)(?:/\d{1,2})?(?!\d|\.\d)"
_PATRONES = [
    ("CORREO", re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+")),
    ("URL", re.compile(r"\b(?:https?|ftp)://[^\s<>\"'\]\)]+", re.IGNORECASE)),
    # valores con etiqueta («Usuario: jperez»): se cambia solo el valor (grupo 2)
    ("USUARIO", re.compile(r"(?im)(\b(?:usuario|user|username|user name|account|accountname|account name|cuenta|src_?user|dst_?user|login)"
                           r"\s?[:=]\s?)((?!N/?A\b)[^\s,;|\"'\[]{2,80})")),
    ("EQUIPO", re.compile(r"(?im)(\b(?:host|hostname|host name|equipo|computer|computername|dispositivo|devname|workstation|device)"
                          r"\s?[:=]\s?)((?!N/?A\b)[^\s,;|\"'\[]{2,80})")),
    ("USUARIO", re.compile(r"\b[A-Za-z][\w.-]{0,30}\\[\w.$-]{2,60}")),           # DOMINIO\usuario
    ("MAC", re.compile(r"\b(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}\b")),
    ("IP", re.compile(_IPV4)),
    ("IP", re.compile(r"(?<![\w:.])(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}(?![\w:])")),   # IPv6: se valida abajo
    ("DOMINIO", re.compile(r"\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b")),
]
_DESACTIVADO = re.compile(r"\bh[x*]{2}ps?[\[:][^\s<>\"',;|]{3,300}|[\w.\-@:/+]{1,120}(?:\s?[\[({]\s?(?:\.|dot|punto|@|at|arroba|:|://)\s?[\])}]\s?[\w.\-@:/+]{1,120})+|(?:\d{1,3}[\\.\[\](){}]{1,6}){3}\d{1,3}", re.IGNORECASE)
_TOKEN = re.compile(r"\[(CLIENTE)\]|\[?\b(IP|CORREO|URL|USUARIO|EQUIPO|MAC|DOMINIO)_(\d{1,4})\b\]?")


def _es_ipv6(v: str) -> bool:
    try:
        ipaddress.IPv6Address(v)
    except ValueError:
        return False
    return "::" in v or any(c.isalpha() for c in v) or v.count(":") >= 5    # una hora (10:30:00) no lo es


class Anonimizador:
    """Cambia los datos reservados por marcas ([IP_1], [USUARIO_2], [CLIENTE]) y los devuelve al restaurar."""

    def __init__(self, cliente: Cliente):
        self.cliente = cliente
        self.marcas: dict[str, str] = {}       # valor (minúsculas) -> marca
        self.valores: dict[str, str] = {"[CLIENTE]": cliente.nombre}
        self.cuenta: dict[str, int] = {}
        self.escrito: dict[str, str] = {}      # valor reactivado -> como lo escribió el analista (203.0.113[.]8), para devolverlo igual
        nombres = [cliente.nombre, cliente.codigo, cliente.sharepoint_carpeta, cliente.zabbix_grupo]
        nombres = sorted({x.strip() for x in nombres if x and len(x.strip()) >= 3}, key=len, reverse=True)
        self._cliente = re.compile("|".join(rf"(?<!\w){re.escape(x)}(?!\w)" for x in nombres), re.IGNORECASE) if nombres else None

    def _marca(self, tipo: str, valor: str) -> str:
        k = valor.lower()
        if k not in self.marcas:
            n = sum(1 for m in self.marcas.values() if m.startswith(f"[{tipo}_")) + 1
            self.marcas[k] = f"[{tipo}_{n}]"
            self.valores[self.marcas[k]] = self.escrito.get(k, valor)
            self.cuenta[tipo] = self.cuenta.get(tipo, 0) + 1
        return self.marcas[k]

    def texto(self, t: str | None) -> str | None:
        if not t:
            return t
        # Primero se reactivan las IP, dominios y correos escritos con corchetes: así ninguno pasa sin ocultar
        for x in _DESACTIVADO.findall(t):
            x = x.rstrip(").,")
            self.escrito.setdefault(reactivar(x).lower(), x)
        t = reactivar(t)
        for tipo, rx in _PATRONES:
            def cambiar(m, tipo=tipo):
                antes, v = (m.group(1), m.group(2)) if m.re.groups == 2 else ("", m.group(0))
                if v.startswith("[") or (tipo == "IP" and ":" in v and not _es_ipv6(v)):
                    return m.group(0)
                return antes + self._marca(tipo, v)
            t = rx.sub(cambiar, t)
        if self._cliente:       # al final: el código del cliente dentro de un dominio o un correo ya quedó en su marca
            t, n = self._cliente.subn("[CLIENTE]", t)
            if n:
                self.cuenta["CLIENTE"] = self.cuenta.get("CLIENTE", 0) + n
        return t

    def _recorrer(self, d, fn):
        if isinstance(d, str):
            return fn(d)
        if isinstance(d, list):
            return [self._recorrer(x, fn) for x in d]
        if isinstance(d, dict):
            return {k: self._recorrer(v, fn) for k, v in d.items()}
        return d

    def _conocidos(self, t: str) -> str:
        """Un usuario o equipo que se reconoció por su etiqueta en un texto se oculta también donde aparece sin ella."""
        vals = {v: m for v, m in self.marcas.items() if m.startswith(("[USUARIO_", "[EQUIPO_"))}
        for v, m in list(vals.items()):
            if "\\" in v:
                vals.setdefault(v.rsplit("\\", 1)[1], m)     # DOMINIO\usuario: también el usuario solo
        vals = {v: m for v, m in vals.items() if len(v) >= 3}
        if not vals:
            return t
        rx = re.compile("|".join(rf"(?<![\w.\\-]){re.escape(v)}(?![\w-])" for v in sorted(vals, key=len, reverse=True)), re.IGNORECASE)
        bajo = {v.lower(): m for v, m in vals.items()}
        return rx.sub(lambda x: bajo.get(x.group(0).lower(), x.group(0)), t)

    def datos(self, d):
        """Dos pasadas: la primera reconoce y oculta; la segunda oculta lo ya reconocido en cualquier parte."""
        return self._recorrer(self._recorrer(d, self.texto), self._conocidos)

    def restaurar(self, d):
        if isinstance(d, str):
            def volver(m):
                marca = "[CLIENTE]" if m.group(1) else f"[{m.group(2)}_{m.group(3)}]"
                return self.valores.get(marca, m.group(0))
            return _TOKEN.sub(volver, d)
        if isinstance(d, list):
            return [self.restaurar(x) for x in d]
        if isinstance(d, dict):
            return {k: self.restaurar(v) for k, v in d.items()}
        return d


# ------------------------------------------------------------------ llamada a Gemini
ESPERAS = (2, 6)          # segundos antes de reintentar cuando Google está saturado (503)


def nombre_modelo(v: str | None) -> str:
    """Identificador de la API a partir de lo escrito: «Gemini 3.6 Flash» o «models/gemini-3.6-flash» → gemini-3.6-flash."""
    return re.sub(r"\s+", "-", (v or "").strip().lower().removeprefix("models/"))


def _url() -> str:
    from .configuracion import ErrorConfig, validar_host
    base = settings.ia_url.rstrip("/")
    try:
        validar_host(urlsplit(base).hostname or "")
    except ErrorConfig as e:
        raise ErrorIA(str(e)) from e
    return f"{base}/models/{quote(nombre_modelo(settings.ia_modelo), safe='.-_')}:generateContent"


def llamar(sistema: str, texto: str, esquema: dict, temperatura: float = 0.2) -> tuple[dict, dict]:
    """(respuesta JSON, {ms, tokens_entrada, tokens_salida}). La clave va en la cabecera y nunca se registra."""
    cuerpo = {"systemInstruction": {"parts": [{"text": sistema}]},
              "contents": [{"role": "user", "parts": [{"text": texto}]}],
              "generationConfig": {"temperature": temperatura, "responseMimeType": "application/json",
                                   "responseSchema": esquema, "maxOutputTokens": 8192}}
    t = time.monotonic()
    try:
        for espera in (*ESPERAS, None):
            r = httpx.post(_url(), json=cuerpo, headers={"x-goog-api-key": settings.ia_clave or ""}, timeout=120, follow_redirects=False)
            if r.status_code != 503 or espera is None or time.monotonic() - t > 60:
                break
            time.sleep(espera)
    except httpx.TimeoutException as e:
        raise ErrorIA("El servicio de IA no respondió a tiempo; intente de nuevo") from e
    except httpx.HTTPError as e:
        raise ErrorIA(f"No se pudo conectar con el servicio de IA: {type(e).__name__}") from e
    medida = {"ms": round((time.monotonic() - t) * 1000)}
    try:
        j = r.json()
    except ValueError:
        j = {}
    if r.status_code != 200:
        msg = str((j.get("error") or {}).get("message") or "")[:200] if isinstance(j, dict) else ""
        if r.status_code == 429:
            raise ErrorIA("El servicio de IA rechazó la consulta por límite de uso o de cuota; intente más tarde")
        if r.status_code in (401, 403) or "api key" in msg.lower():
            raise ErrorIA("El servicio de IA rechazó la clave o el permiso: revise Configuración → Asistente de IA")
        if r.status_code == 503:
            raise ErrorIA(f"Google está saturado en este momento para el modelo «{nombre_modelo(settings.ia_modelo)}» (503); "
                          "no es un error de la configuración: intente en unos minutos o use otro modelo en Configuración → Asistente de IA")
        if r.status_code == 404:
            raise ErrorIA(f"El servicio de IA no encontró el modelo «{nombre_modelo(settings.ia_modelo)}»: revise el nombre en la configuración" + (f". Google dice: {msg}" if msg else ""))
        raise ErrorIA(f"El servicio de IA respondió {r.status_code}" + (f": {msg}" if msg else ""))
    uso = j.get("usageMetadata") or {}
    medida["tokens_entrada"] = uso.get("promptTokenCount")
    medida["tokens_salida"] = (uso.get("candidatesTokenCount") or 0) + (uso.get("thoughtsTokenCount") or 0) or None
    bloqueo = (j.get("promptFeedback") or {}).get("blockReason")
    cand = (j.get("candidates") or [{}])[0]
    fin = cand.get("finishReason")
    if bloqueo or fin in ("SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"):
        raise ErrorIA(f"El servicio de IA no respondió por sus filtros de contenido ({bloqueo or fin})")
    if fin == "MAX_TOKENS":
        raise ErrorIA("La respuesta de la IA quedó incompleta; pida menos textos a la vez")
    salida = "".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts") or [] if not p.get("thought"))
    try:
        datos = json.loads(salida)
    except ValueError as e:
        raise ErrorIA("La respuesta de la IA no tiene el formato esperado; intente de nuevo") from e
    if not isinstance(datos, dict):
        raise ErrorIA("La respuesta de la IA no tiene el formato esperado; intente de nuevo")
    medida["_salida"] = datos
    return datos, medida


def _hoy_bogota_inicio() -> datetime:
    z = ZoneInfo(settings.zona_horaria)
    return datetime.now(z).replace(hour=0, minute=0, second=0, microsecond=0)


def consultar(db: Session, yo: Usuario, tipo: str, cliente: Cliente, anon: Anonimizador, sistema: str, texto: str, esquema: dict,
              informe_id: int | None = None) -> tuple[IaUso, dict]:
    """Llama, restituye los datos y deja la consulta registrada (también si falla)."""
    disponible(cliente)
    hoy = db.scalar(select(func.count()).select_from(IaUso).where(IaUso.creado_en >= _hoy_bogota_inicio()))
    if hoy >= settings.ia_max_diarias:
        raise ErrorIA(f"Se alcanzó el máximo de {settings.ia_max_diarias} consultas de IA por día (Configuración → Asistente de IA)")
    uso = IaUso(usuario_id=yo.id, usuario=yo.nombre, tipo=tipo, cliente_id=cliente.id, informe_id=informe_id,
                modelo=nombre_modelo(settings.ia_modelo)[:80], ok=False, ms=0, ocultos=dict(anon.cuenta))
    db.add(uso)
    try:
        datos, medida = llamar(sistema, texto, esquema)
    except ErrorIA as e:
        uso.error = str(e)[:500]
        db.commit()
        raise
    uso.ok, uso.ms = True, medida["ms"]
    uso.tokens_entrada, uso.tokens_salida = medida.get("tokens_entrada"), medida.get("tokens_salida")
    datos = anon.restaurar(datos)
    uso.sugerencia = datos
    db.commit()
    return uso, datos


def probar() -> dict:
    datos, medida = llamar("Responde solo con JSON.", 'Devuelve {"ok": "sí"}.',
                           {"type": "OBJECT", "properties": {"ok": {"type": "STRING"}}, "required": ["ok"]})
    return {"modelo": nombre_modelo(settings.ia_modelo), "ms": medida["ms"], "respuesta": str(datos.get("ok"))[:20]}


# ------------------------------------------------------------------ comprobaciones de lo que propone
_CIFRA = re.compile(r"(?<![\w.,\[_])\d[\d.,]*\d(?!\s?%)(?![\w\]])|(?<![\w.,\[_])\d(?!\s?%)(?![\w.,\]])")


def _numero(s: str) -> float | None:
    s = s.rstrip(".,")
    if re.fullmatch(r"\d{1,3}(\.\d{3})+", s):
        s = s.replace(".", "")
    elif re.fullmatch(r"\d{1,3}(,\d{3})+", s):
        s = s.replace(",", "")
    else:
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def cifras(texto: str) -> set[float]:
    return {x for x in (_numero(m.group(0)) for m in _CIFRA.finditer(texto or "")) if x is not None}


def cifras_dudosas(propuesto: str, conocidas: set[float]) -> list[str]:
    """Cifras del texto propuesto que no están en los datos (más de 12, para no marcar «3 periodos» o «Top 10»)."""
    salida = []
    for m in _CIFRA.finditer(propuesto or ""):
        v = _numero(m.group(0))
        if v is not None and v > 12 and not (2000 <= v <= 2100) and all(abs(v - c) > 0.011 for c in conocidas):
            salida.append(m.group(0).rstrip(".,"))
    return list(dict.fromkeys(salida))


def similitud(a: str | None, b: str | None) -> float | None:
    a, b = " ".join((a or "").split()), " ".join((b or "").split())
    if not b:
        return None
    return round(difflib.SequenceMatcher(None, a.lower(), b.lower(), autojunk=False).ratio(), 2)
