"""Anexo Excel del informe (decisión del usuario, 2026-12-07): el libro que acompaña al informe mensual, con el encabezado
de Wexler y una hoja por cada anexo que tenga el informe. Las secciones que el cliente no tiene no generan hoja.

- Eventos (SOC y NOC): los casos del periodo, de las métricas (congeladas con el informe final).
- Eventos NOC de Zabbix, disponibilidad e indisponibilidad de portales y dispositivos NOC: lo traído de Zabbix.
- Países, puertos, ataques IPS, fuentes y VPN: las filas del archivo original tal como llegó (cargado o traído de
  SharePoint); si no está guardado (cargas anteriores), el resumen que tiene el informe.
"""
import csv
import io
import re

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from . import anexos as ax
from . import wazuh

MAX_FILAS = 300_000
MAX_CELDA = 32767
ESTADOS = {"SIN_RETRO": "SIN RETROALIMENTACIÓN", "CON_RETRO": "CON RETROALIMENTACIÓN", "CERRADO": "CERRADO"}
_NUM = re.compile(r"^-?\d{1,14}(\.\d+)?$")


def _valor(v):
    if isinstance(v, str):
        v = ILLEGAL_CHARACTERS_RE.sub("", v).strip()
        if _NUM.match(v):
            return float(v) if "." in v else int(v)
        return v if len(v) <= MAX_CELDA else v[:MAX_CELDA - 20] + " …[recortado]"
    return v


class Libro:
    def __init__(self, cliente, periodo: str):
        self.wb = Workbook(write_only=True)
        self.titulo = f"ANEXO INFORME MENSUAL - Gestión de Monitoreo de Eventos de Seguridad 7x24 · {cliente.codigo} - {cliente.nombre} · {periodo}"
        self.enc = Font(bold=True, color="FFFFFF")
        self.relleno = PatternFill("solid", fgColor="1F2937")
        self.hojas = []

    def _celda(self, ws, v, negrita=False, encabezado=False):
        c = WriteOnlyCell(ws, value=_valor(v))
        if isinstance(c.value, str):
            c.data_type = "s"       # nunca fórmula, aunque el texto empiece por = + - @
        if encabezado:
            c.font, c.fill, c.alignment = self.enc, self.relleno, Alignment(wrap_text=True, vertical="center")
        elif negrita:
            c.font = Font(bold=True, size=12)
        return c

    def hoja(self, nombre: str, subtitulo: str, tablas: list[tuple[str | None, list, list]], anchos: list[int] | None = None):
        """tablas: [(título o None, encabezados, filas)]; si hay varias, van lado a lado con una columna de separación."""
        ws = self.wb.create_sheet(nombre[:31])
        self.hojas.append(nombre[:31])
        ancho_total = sum(len(e) for _, e, _ in tablas) + len(tablas) - 1
        for i, a in enumerate((anchos or [])[:ancho_total]):
            ws.column_dimensions[get_column_letter(i + 1)].width = a
        ws.freeze_panes = "A9"
        for texto, negrita in (("WEXLER S.A.S", True), ("PROCESO DE GESTIÓN DE INGENIERÍA", False), (self.titulo, False), (None, False),
                               (subtitulo, True), (None, False)):
            ws.append([self._celda(ws, texto, negrita)] if texto else [])
        ws.append([self._celda(ws, t, True) if t else None for t_, e, _ in tablas for t in ([t_] + [None] * len(e))][:ancho_total])
        ws.append([c for k, (_, e, _) in enumerate(tablas) for c in
                   [*(self._celda(ws, x, encabezado=True) for x in e), *([None] if k < len(tablas) - 1 else [])]])
        largo = max((len(f) for _, _, f in tablas), default=0)
        for i in range(min(largo, MAX_FILAS)):
            fila = []
            for k, (_, e, filas) in enumerate(tablas):
                r = list(filas[i]) if i < len(filas) else []
                fila += [self._celda(ws, v) if v not in (None, "") else None for v in (r + [None] * len(e))[:len(e)]]
                if k < len(tablas) - 1:
                    fila.append(None)
            ws.append(fila)
        if largo > MAX_FILAS:
            ws.append([self._celda(ws, f"… {largo - MAX_FILAS} filas más no caben en el anexo")])

    def guardar(self) -> bytes:
        if not self.hojas:
            self.hoja("Informe", "Sin anexos", [(None, ["Este informe no tiene anexos cargados"], [])])
        b = io.BytesIO()
        self.wb.save(b)
        return b.getvalue()


# ------------------------------------------------------------------ filas de cada anexo
def _original(archivo) -> tuple[list, list] | None:
    """(encabezados, filas) del archivo original: la primera tabla reconocida."""
    try:
        if archivo.nombre.lower().endswith((".xlsx", ".xlsm")):
            for _origen, enc, filas in ax._tablas_xlsx(archivo.contenido):
                return [x for x in enc], [list(r) for r in filas if any(c not in (None, "") for c in r)]
        else:
            for _origen, enc, filas in ax._tablas_csv(archivo.contenido):
                if wazuh.es_wazuh(enc):
                    return wazuh.para_anexo(enc, filas, archivo.tipo, archivo.nombre)
                return enc, [r for r in filas if any(c.strip() for c in r)]
    except (ValueError, csv.Error, OSError):
        return None
    return None


def _casos(det: dict | None) -> list:
    return [[c["numero"], c["fecha"], c["alerta"], c["criticidad"], c.get("tactica") or "", ESTADOS.get(c["estado"], c["estado"]),
             c.get("glpi") or ""] for c in (det or {}).get("casos") or []]


ENC_CASOS = ["Numero de caso", "Fecha", "Alerta detectada", "Criticidad", "Táctica", "Estado", "Ticket GLPI"]


def generar(informe, metricas: dict, periodo: str, originales: dict) -> bytes:
    """originales: {tipo: AnexoArchivo} (con el contenido cargado)."""
    an = informe.anexos or {}
    lib = Libro(informe.cliente, periodo)
    serv = metricas.get("servicios") or {}

    soc = serv.get("SOC")
    if soc:
        det = soc.get("detalle") or {}
        filas = _casos(det)
        nota = f" (se muestran {len(filas)} de {det.get('casos_total')})" if det.get("casos_total", 0) > len(filas) else ""
        lib.hoja("Eventos_SOC" if "NOC" in serv or an.get("noc_zabbix") else "Eventos", f"Eventos reportados{nota}",
                 [(None, ENC_CASOS, filas)], [14, 12, 60, 11, 22, 24, 12])

    noc, nz = serv.get("NOC"), an.get("noc_zabbix")
    if noc or nz:
        casos_noc = _casos((noc or {}).get("detalle"))
        con_casos = bool(noc) and bool(casos_noc or not nz)     # con Zabbix, la tabla de casos va solo si hay casos
        tablas = [("Casos NOC reportados", ENC_CASOS, casos_noc)] if con_casos else []
        if nz:
            tablas.append((f"Eventos reportados Zabbix ({nz['total']})", ["Fecha", "Host", "Alerta", "Severidad", "Estado", "Recuperación"],
                           [[e["fecha"], e["host"], e["alerta"], e["severidad"], e["estado"], e.get("recuperado")] for e in nz["eventos"]]))
        lib.hoja("Eventos_NOC", "Eventos reportados", tablas,
                 [14, 12, 50, 11, 18, 22, 12, 3, 20, 26, 70, 12, 14, 20] if con_casos else [20, 26, 70, 12, 14, 20])

    def desde_original(tipo, hoja, subtitulo, respaldo, anchos=None):
        o = originales.get(tipo)
        leido = _original(o) if o else None
        if leido:
            lib.hoja(hoja, subtitulo, [(None, leido[0], leido[1])], anchos)
        elif respaldo:
            lib.hoja(hoja, f"{subtitulo} (resumen: el archivo original no está guardado en la plataforma)", respaldo, anchos)

    f = an.get("fuentes")
    desde_original("fuentes", "Fuentes", "Fuentes integradas al SIEM",
                   [(None, ["Nombre", "IP", "Tipo", "Modelo", "Estado"], [[x["nombre"], x["ip"], x["tipo"], x.get("modelo"), x.get("estado")]
                                                                          for x in f["lista"]])] if f else None, [34, 16, 18, 22, 20])
    ag = an.get("agentes_noc")
    if ag:
        lib.hoja("Dispositivos_NOC", "Fuentes integradas en la herramienta de monitoreo NOC (Zabbix)",
                 [(None, ["Host", "Dirección IP", "Estado actual", "Novedad agente (SI/NO)", "Detalle novedad agente", "Plataforma",
                          "Fecha/Hora último dato", "Horas sin comunicación"],
                   [[x["host"], x["ip"], x["estado"], x["novedad"], x["detalle"], x["tipo"], x.get("ultimo_dato"), x.get("horas")]
                    for x in ag["lista"]])], [34, 16, 20, 12, 40, 16, 20, 12])
    elif an.get("fuentes_noc"):
        fn = an["fuentes_noc"]
        desde_original("fuentes_noc", "Dispositivos_NOC", "Fuentes integradas NOC",
                       [(None, ["Nombre", "IP", "Tipo", "Modelo", "Estado"], [[x["nombre"], x["ip"], x["tipo"], x.get("modelo"), x.get("estado")]
                                                                              for x in fn["lista"]])], [34, 16, 18, 22, 20])
    for tipo, hoja, sub in (("paises_entrantes", "Paises entrantes", "Eventos de países diferentes a Colombia entrantes permitidos"),
                            ("paises_salientes", "Paises salientes", "Eventos de países diferentes a Colombia salientes permitidos")):
        if an.get(tipo):
            desde_original(tipo, hoja, sub, [(None, ["País", "Total eventos"], [[x["pais"], x["total"]] for x in an[tipo]])], [26, 18, 18, 18, 22, 18, 14])
    v = an.get("vpn")
    if v:
        desde_original("vpn", "Inicio de sesion VPN", "Inicios de sesión VPN exitosos",
                       [("Por usuario", ["Usuario", "País", "Inicios"], [[x["usuario"], x["pais"], x["total"]] for x in v["por_usuario"]])],
                       [20, 32, 18, 16, 18, 10, 12, 8])
    p = an.get("puertos")
    lados = [(t, _original(originales[k])) for k, t in (("puertos_entrantes", "Entrantes"), ("puertos_salientes", "Salientes")) if k in originales]
    lados = [(t, *x) for t, x in lados if x]
    if p and lados:     # Wazuh: un archivo por sentido
        lib.hoja("Puertos", "Puertos con conexión aceptada entrantes/salientes permitidos", lados)
    elif p and (p.get("entrantes") or p.get("salientes")):
        desde_original("puertos", "Puertos", "Puertos no comunes con conexión aceptada entrantes/salientes permitidos",
                       [("Entrante", ["Puerto", "Servicio", "Total"], [[x["puerto"], x["servicio"], x["total"]] for x in p.get("entrantes") or []]),
                        ("Saliente", ["Puerto", "Servicio", "Total"], [[x["puerto"], x["servicio"], x["total"]] for x in p.get("salientes") or []])])
    i = an.get("ips")
    if i and (i.get("bloqueados") or i.get("permitidos")):
        desde_original("ips", "Tipos de ataques", "Ataques entrantes bloqueados y permitidos por el IPS",
                       [("Bloqueados", ["Ataque", "Severidad", "Total"], [[x["ataque"], x.get("severidad"), x["total"]] for x in i.get("bloqueados") or []]),
                        ("Permitidos o detectados", ["Ataque", "Severidad", "Total"], [[x["ataque"], x.get("severidad"), x["total"]] for x in i.get("permitidos") or []])],
                       [50, 12, 12, 3, 50, 12, 12])
    pw = an.get("portales_web")
    if pw and pw.get("portales"):
        lib.hoja("Disponibilidad", f"% de disponibilidad de portales web (promedio {pw['promedio']} %)",
                 [(None, ["Portal", "Host", "Disparador", "Disponible %", "Problema %", "Caídas", "Tiempo sin servicio"],
                   [[x["nombre"], x["host"], x["disparador"], x["disponibilidad"], x["problemas"], x["caidas"], x["tiempo_caido"]] for x in pw["portales"]])],
                 [36, 28, 70, 13, 13, 9, 18])
        if pw.get("indisponibilidad"):
            lib.hoja("Indisponibilidad", "Detalle de la indisponibilidad de los portales web",
                     [(None, ["Severidad", "Inicio", "Recuperación", "Estado", "Host", "Problema", "Duración"],
                       [[x["severidad"], x["inicio"], x["recuperado"], x["estado"], x["host"], x["problema"], x["duracion"]] for x in pw["indisponibilidad"]])],
                     [12, 20, 20, 12, 28, 70, 14])
    return lib.guardar()
