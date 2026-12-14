"""Informes mensuales por cliente: datos, anexos del SIEM, textos y descarga en PDF/PPTX."""
import hashlib
import re
from datetime import date, datetime, timezone
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, undefer
from sqlalchemy.orm.attributes import flag_modified

from .. import adjuntos, ia, imagenes, sharepoint, zabbix
from ..auditoria import registrar
from ..config import settings
from ..db import get_db
from ..informes import anexos as ax
from ..informes import metricas as mt
from ..informes import anexo_excel, presentacion_html, word
from ..informes.contenido import armar
from ..informes.convertidor import ErrorConversion
from ..informes.periodos import etiqueta, etiqueta_corta, nombre_informe, periodo, ultimos
from ..informes.textos import CLAVES, generar
from ..models import AnexoArchivo, Cliente, ImagenInforme, Informe, Usuario
from ..security import requiere

router = APIRouter(prefix="/api/informes", tags=["informes"])
TZ = ZoneInfo(settings.zona_horaria)
MAX_ANEXO = 60 * 1024 * 1024


def _obtener(db: Session, iid: int) -> Informe:
    inf = db.get(Informe, iid)
    if not inf:
        raise HTTPException(404, "Informe no encontrado")
    return inf


def _editable(inf: Informe):
    if inf.estado == "FINAL":
        raise HTTPException(409, "El informe está marcado como final; vuelva a borrador para modificarlo")


def _metricas(db: Session, inf: Informe) -> dict:
    return inf.metricas if inf.estado == "FINAL" and inf.metricas else mt.calcular(db, inf.cliente, inf.periodo_inicio)


def _resumen(inf: Informe) -> dict:
    return {"id": inf.id, "cliente": {"id": inf.cliente.id, "codigo": inf.cliente.codigo, "nombre": inf.cliente.nombre},
            "periodo_inicio": inf.periodo_inicio, "periodo_fin": inf.periodo_fin,
            "periodo": etiqueta(inf.periodo_inicio, inf.periodo_fin), "nombre": nombre_informe(inf.periodo_inicio),
            "estado": inf.estado, "creado_por": inf.creado_por, "actualizado_en": inf.actualizado_en,
            "anexos": sorted(k for k, v in (inf.anexos or {}).items() if v)}


def _detalle(db: Session, inf: Informe) -> dict:
    an = inf.anexos or {}
    return {
        **_resumen(inf),
        "sharepoint": sharepoint.activo(),
        "fuente_siem": {"codigo": inf.cliente.fuente_siem, "nombre": inf.cliente.nombre_siem},
        "ia": {"activo": ia.activo(), "cliente": inf.cliente.ia_activa},
        "zabbix": {"activo": zabbix.activo(), "grupo": inf.cliente.zabbix_grupo, **(an.get("zabbix") or {})},
        "eps_promedio": inf.eps_promedio, "fuentes_integradas": inf.fuentes_integradas,
        "boletines_enviados": inf.boletines_enviados, "boletines": inf.boletines or [], "actividades": inf.actividades or [],
        "textos": inf.textos or {}, "claves_textos": CLAVES, "archivos": inf.archivos or [],
        "anexos_resumen": {**{k: ax.resumen({"tipo": k, "datos": v}) for k, v in an.items()
                              if v and k in ("paises_entrantes", "paises_salientes", "puertos", "ips", "fuentes", "fuentes_noc", "vpn",
                                             "noc_zabbix", "portales_web", "agentes_noc")},
                           # el histórico se guarda como eps_historico (cargado o heredado del informe anterior)
                           **({"eps": ax.resumen({"tipo": "eps", "datos": an["eps_historico"]})} if an.get("eps_historico") else {})},
        "eps_historico": an.get("eps_historico") or [],
        "eps_contratados": inf.cliente.eps_contratados,
        "envio_sharepoint": (envios := _envios(db, inf)),
        "envio_sin_archivo": _sin_archivo(inf, {e["tipo"] for e in envios}),
        "metricas": _metricas(db, inf),
    }


# ------------------------------------------------------------------ envío de los anexos a SharePoint
def _tipo_envio(leidos: list[dict]) -> str | None:
    """Carpeta de SharePoint de un archivo cargado; None si trae varios anexos (el Excel del informe) o ninguno de ellos."""
    tipos = set()
    for t in leidos:
        k = t["tipo"]
        if k == "eps_actual":
            k = "eps"
        elif k == "fuentes" and "noc" in t["origen"].lower():
            k = "fuentes_noc"
        elif k == "puertos" and t.get("lado"):      # Wazuh: un archivo por sentido
            k = f"puertos_{t['lado']}"
        if k in sharepoint.TIPOS or k in sharepoint.CARPETA_DE or k == "vpn":
            tipos.add(k)
    return tipos.pop() if len(tipos) == 1 else None


# anexos que tienen carpeta en SharePoint (la VPN no: su original solo va al anexo Excel)
ENVIABLES = (*sharepoint.TIPOS, *sharepoint.CARPETA_DE)
NOMBRES_ENVIO = {**{t: n for t, (n, _) in sharepoint.TIPOS.items()}, "fuentes_noc": "Fuentes integradas (NOC)",
                 "puertos_entrantes": "Puertos entrantes", "puertos_salientes": "Puertos salientes"}


def _mismos(tipo: str) -> list[str]:
    """Originales que deja sin efecto uno nuevo: el archivo único de puertos y los dos de Wazuh se reemplazan entre sí."""
    if tipo == "puertos":
        return ["puertos", "puertos_entrantes", "puertos_salientes"]
    return [tipo, "puertos"] if tipo.startswith("puertos_") else [tipo]


def _guardar_original(db: Session, inf: Informe, archivo: str, contenido: bytes, leidos: list[dict], yo: Usuario,
                      origen: str = "manual", ruta: str | None = None) -> str | None:
    """Guarda el archivo tal como llegó (uno por anexo): se envía a SharePoint si es manual y alimenta el anexo Excel."""
    tipo = _tipo_envio(leidos)
    if not tipo:
        return None
    db.execute(delete(AnexoArchivo).where(AnexoArchivo.informe_id == inf.id, AnexoArchivo.tipo.in_(_mismos(tipo))))
    db.add(AnexoArchivo(informe_id=inf.id, tipo=tipo, nombre=(archivo or "anexo.csv")[:260], tamano=len(contenido),
                        sha256=hashlib.sha256(contenido).hexdigest(), contenido=contenido, subido_por=yo.nombre,
                        origen=origen, ruta=ruta))
    return tipo


def _envios(db: Session, inf: Informe) -> list[dict]:
    filas = db.scalars(select(AnexoArchivo).where(AnexoArchivo.informe_id == inf.id, AnexoArchivo.origen == "manual",
                                                 AnexoArchivo.tipo.in_(ENVIABLES)).order_by(AnexoArchivo.tipo)).all()
    return [{"tipo": a.tipo, "nombre_tipo": NOMBRES_ENVIO.get(a.tipo, a.tipo), "archivo": a.nombre, "tamano": a.tamano,
             "subido_por": a.subido_por, "creado_en": a.creado_en,
             "destino": sharepoint.nombre_envio(inf.cliente, inf.periodo_inicio, a.tipo, a.nombre),
             "enviado_en": a.enviado_en, "enviado_por": a.enviado_por, "ruta": a.ruta, "error": a.error} for a in filas]


def _sin_archivo(inf: Informe, guardados: set[str]) -> list[dict]:
    """Anexos cargados que no tienen archivo para enviar, con el motivo: se trajeron de SharePoint (ya están allá),
    vinieron en el Excel del informe o se cargaron antes de poder enviar (versión 0018): hay que volver a cargarlos."""
    ultimo: dict[str, str] = {}
    for a in inf.archivos or []:
        tablas = a.get("tablas") or []
        unico = _tipo_envio(tablas)
        for t in tablas:
            tipo = _tipo_envio([t])
            if tipo:
                if tipo.startswith("puertos"):
                    for x in _mismos(tipo):
                        ultimo.pop(x, None)
                ultimo[tipo] = ("sharepoint" if a.get("origen") == "SharePoint"
                                else "antes" if unico else "excel")
    an = inf.anexos or {}
    cargado = {"eps": inf.eps_promedio is not None or bool(an.get("eps_historico")),
               **{k: bool(an.get(k)) for k in ("fuentes", "fuentes_noc", "paises_entrantes", "paises_salientes", "puertos", "ips")},
               **{f"puertos_{k}": bool((an.get("puertos") or {}).get(k)) for k in ("entrantes", "salientes")}}
    return [{"tipo": t, "nombre_tipo": NOMBRES_ENVIO[t], "motivo": ultimo[t]}
            for t in sorted(ultimo) if cargado.get(t) and t not in guardados]


class Envio(BaseModel):
    tipos: list[Literal["eps", "fuentes", "fuentes_noc", "paises_entrantes", "paises_salientes", "puertos", "puertos_entrantes", "puertos_salientes", "ips"]] | None = None


@router.post("/{iid}/sharepoint/enviar")
def sharepoint_enviar(iid: int, datos: Envio, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("informes.editar"))):
    """Envía a SharePoint los anexos cargados a mano (todos los pendientes o los pedidos). Si ya existe el archivo del mes,
    SharePoint lo reemplaza y guarda la versión anterior. También con el informe final: no cambia el informe."""
    inf = _obtener(db, iid)
    if not sharepoint.activo():
        raise HTTPException(400, "La integración con SharePoint no está activada (Configuración → SharePoint)")
    q = select(AnexoArchivo).where(AnexoArchivo.informe_id == inf.id, AnexoArchivo.origen == "manual", AnexoArchivo.tipo.in_(ENVIABLES))
    q = q.where(AnexoArchivo.tipo.in_(datos.tipos)) if datos.tipos else q.where(AnexoArchivo.enviado_en.is_(None))
    lista = db.scalars(q.order_by(AnexoArchivo.tipo)).all()
    if not lista:
        raise HTTPException(422, "No hay anexos por enviar: cargue los archivos en el informe")
    try:
        res = sharepoint.enviar(inf.cliente, inf.periodo_inicio, [(a.tipo, a.nombre, a.contenido) for a in lista])
    except sharepoint.ErrorSP as e:
        raise HTTPException(502, str(e))
    ahora = datetime.now(timezone.utc)
    for a, r in zip(lista, res):
        if r["error"]:
            a.error = r["error"]
        else:
            a.enviado_en, a.enviado_por, a.ruta, a.error = ahora, yo.nombre, r["ruta"], None
    enviados = [r["ruta"] for r in res if not r["error"]]
    if enviados:
        registrar(db, yo, "enviar", f"anexos del informe {inf.cliente.codigo} {nombre_informe(inf.periodo_inicio)} a SharePoint",
                  "; ".join(enviados))
    db.commit()
    return {"enviados": len(enviados), "errores": [f"{a.nombre}: {r['error']}" for a, r in zip(lista, res) if r["error"]],
            "informe": _detalle(db, inf)}


def _nombre_archivo(inf: Informe, ext: str) -> str:
    base = f"Informe {inf.cliente.codigo} {nombre_informe(inf.periodo_inicio)}"
    return re.sub(r"[^\w\- ]", "", base).replace(" ", "_") + f".{ext}"


# ------------------------------------------------------------------ listado y creación
@router.get("")
def listar(cliente_id: int | None = None, db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    q = select(Informe).order_by(Informe.periodo_inicio.desc(), Informe.id.desc()).limit(300)
    if cliente_id:
        q = q.where(Informe.cliente_id == cliente_id)
    return [_resumen(i) for i in db.scalars(q).unique()]


@router.get("/periodos")
def periodos_disponibles(cliente_id: int, db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    """Últimos 12 periodos del cliente según su día de corte (el más reciente primero)."""
    cl = db.get(Cliente, cliente_id)
    if not cl:
        raise HTTPException(404, "Cliente no encontrado")
    hoy = datetime.now(TZ).date()
    existentes = {i.periodo_inicio: i.id for i in db.scalars(select(Informe).where(Informe.cliente_id == cliente_id))}
    salida, anio, mes = [], hoy.year, hoy.month
    while len(salida) < 12:
        ini, fin = periodo(anio, mes, cl.dia_corte)
        if ini <= hoy:
            salida.append({"anio": anio, "mes": mes, "inicio": ini, "fin": fin, "etiqueta": etiqueta(ini, fin),
                           "nombre": nombre_informe(ini), "en_curso": fin >= hoy, "informe_id": existentes.get(ini)})
        anio, mes = (anio - 1, 12) if mes == 1 else (anio, mes - 1)
    return salida


class NuevoInforme(BaseModel):
    cliente_id: int
    anio: int = Field(ge=2020, le=2100)
    mes: int = Field(ge=1, le=12)


@router.post("", status_code=201)
def crear(datos: NuevoInforme, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("informes.editar"))):
    cl = db.get(Cliente, datos.cliente_id)
    if not cl:
        raise HTTPException(404, "Cliente no encontrado")
    if not cl.activo:
        raise HTTPException(422, f"{cl.codigo} está deshabilitado; habilítelo para crear informes")
    ini, fin = periodo(datos.anio, datos.mes, cl.dia_corte)
    if db.scalar(select(Informe).where(Informe.cliente_id == cl.id, Informe.periodo_inicio == ini)):
        raise HTTPException(409, "Ya existe un informe para ese cliente y periodo")
    # Se heredan del informe anterior los datos que suelen repetirse (fuentes, histórico de EPS)
    anterior = db.scalar(select(Informe).where(Informe.cliente_id == cl.id, Informe.periodo_inicio < ini)
                         .order_by(Informe.periodo_inicio.desc()).limit(1))
    anexos = {}
    if anterior:
        an = anterior.anexos or {}
        anexos = {k: an[k] for k in ("fuentes", "fuentes_noc") if an.get(k)}
        hist = list(an.get("eps_historico") or [])
        if anterior.eps_promedio:
            hist.append({"periodo": nombre_informe(anterior.periodo_inicio).split()[0], "valor": anterior.eps_promedio})
        if hist:
            anexos["eps_historico"] = hist[-3:]
    inf = Informe(cliente_id=cl.id, periodo_inicio=ini, periodo_fin=fin, anexos=anexos, archivos=[], boletines=[],
                  textos={}, creado_por=yo.nombre,
                  # las actividades sin terminar pasan al informe siguiente
                  actividades=[a for a in (anterior.actividades or []) if a.get("avance", 0) < 100] if anterior else [],
                  fuentes_integradas=anterior.fuentes_integradas if anterior else None)
    db.add(inf)
    db.flush()
    db.refresh(inf)
    inf.textos = generar(cl, inf, mt.calcular(db, cl, ini))
    db.commit()
    return _detalle(db, inf)


# ------------------------------------------------------------------ edición
@router.get("/{iid}")
def obtener(iid: int, db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    return _detalle(db, _obtener(db, iid))


class Boletin(BaseModel):
    nombre: str = Field(min_length=3)
    tipo: str | None = None
    fecha: str | None = None
    resumen: str | None = None
    imagen_id: int | None = None


class Actividad(BaseModel):
    frente: str = Field(min_length=2, max_length=80)
    actividad: str = Field(min_length=3, max_length=300)
    responsable: Literal["WX", "CLIENTE", "AMBOS"] = "WX"
    avance: int = Field(default=0, ge=0, le=100)
    compromiso: str | None = Field(default=None, max_length=10)


class EdicionInforme(BaseModel):
    eps_promedio: float | None = Field(default=None, ge=0)
    fuentes_integradas: int | None = Field(default=None, ge=0)
    boletines_enviados: int | None = Field(default=None, ge=0)
    boletines: list[Boletin] = []
    actividades: list[Actividad] | None = Field(default=None, max_length=80)  # None = no cambiar
    textos: dict[str, str] = {}


@router.put("/{iid}")
def editar(iid: int, datos: EdicionInforme, db: Session = Depends(get_db), _=Depends(requiere("informes.editar"))):
    inf = _obtener(db, iid)
    _editable(inf)
    inf.eps_promedio = datos.eps_promedio
    inf.fuentes_integradas = datos.fuentes_integradas
    inf.boletines_enviados = datos.boletines_enviados
    propias = {x.id for x in inf.imagenes}
    usadas = {b.imagen_id for b in datos.boletines if b.imagen_id}
    if usadas - propias:
        raise HTTPException(422, "La imagen de un boletín ya no existe; cárguela de nuevo")
    inf.boletines = [b.model_dump() for b in datos.boletines]
    if datos.actividades is not None:
        inf.actividades = [a.model_dump() for a in datos.actividades]
    inf.imagenes = [x for x in inf.imagenes if x.id in usadas]  # se borran las que ya no usa ningún boletín
    inf.textos = {**(inf.textos or {}), **{k: v for k, v in datos.textos.items() if k in CLAVES}}
    db.commit()
    return _detalle(db, inf)


@router.post("/{iid}/imagenes", status_code=201)
def cargar_imagen(iid: int, archivo: UploadFile, db: Session = Depends(get_db), _=Depends(requiere("informes.editar"))):
    """Imagen de un boletín. Queda asociada al guardar el informe con su imagen_id."""
    inf = _obtener(db, iid)
    _editable(inf)
    if len(inf.imagenes) >= 60:
        raise HTTPException(422, "El informe ya tiene demasiadas imágenes; guarde los cambios para descartar las que no se usan")
    try:
        d = imagenes.preparar(archivo.filename, archivo.file.read(settings.adjunto_max_mb * adjuntos.MB + 1))
    except adjuntos.ErrorAdjunto as e:
        raise HTTPException(422, str(e))
    d.pop("claro")
    x = ImagenInforme(informe_id=iid, **d)
    db.add(x)
    db.commit()
    return {"id": x.id}


@router.get("/{iid}/imagenes/{img}")
def ver_imagen(iid: int, img: int, db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    x = db.get(ImagenInforme, img)
    if not x or x.informe_id != iid:
        raise HTTPException(404, "Imagen no encontrada")
    return Response(x.contenido, media_type=x.mime, headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300",
                                                             "Content-Security-Policy": "default-src 'none'; sandbox"})


@router.post("/{iid}/anexos")
async def cargar_anexos(iid: int, archivos: list[UploadFile], db: Session = Depends(get_db),
                        yo: Usuario = Depends(requiere("informes.editar"))):
    inf = _obtener(db, iid)
    _editable(inf)
    resultados, errores = [], []
    for a in archivos:
        contenido = await a.read()
        if len(contenido) > MAX_ANEXO:
            errores.append(f"{a.filename}: supera 60 MB")
            continue
        try:
            leidos = ax.leer_anexo(a.filename or "anexo.csv", contenido, inf.cliente.fuente_siem)
        except ax.ErrorAnexo as e:
            errores.append(str(e))
            continue
        tipo_sp = _guardar_original(db, inf, a.filename, contenido, leidos, yo)
        nota = None if tipo_sp in ENVIABLES else "no se envía: no tiene carpeta en SharePoint" if tipo_sp \
            else "no se envía: trae varios anexos o ninguno de las carpetas"
        resultados.append(_aplicar_anexo(inf, a.filename, leidos, yo, **({"sharepoint": nota} if nota else {})))
    db.commit()
    return {"resultados": resultados, "errores": errores, "informe": _detalle(db, inf)}


def _aplicar_anexo(inf: Informe, archivo: str, leidos: list[dict], yo: Usuario, **extra) -> dict:
    """Combina lo leído con los anexos del informe y deja el archivo en el historial."""
    previo = ((inf.anexos or {}).get("fuentes") or {}).get("total")
    anexos, eps, boletines = ax.aplicar(dict(inf.anexos or {}), leidos)
    actual = next((t["datos"]["valor"] for t in leidos if t["tipo"] == "eps_actual"), None)
    if actual is not None:      # exporte con el promedio del periodo: es el dato del informe
        inf.eps_promedio = actual
    elif eps and inf.eps_promedio is None:
        inf.eps_promedio = eps[-1]["valor"]
    if boletines and not inf.boletines:
        inf.boletines = boletines
        inf.boletines_enviados = inf.boletines_enviados or len(boletines)
    # el total se actualiza con el archivo nuevo, salvo que alguien lo haya cambiado a mano (o heredado de otro dato)
    if anexos.get("fuentes") and (not inf.fuentes_integradas or inf.fuentes_integradas == previo):
        inf.fuentes_integradas = anexos["fuentes"]["total"]
    detalle = [{"tipo": t["tipo"], "nombre": ax.NOMBRES.get(t["tipo"], t["tipo"]), "origen": t["origen"],
                "filas": t["filas"], "resumen": ax.resumen(t), **{k: t[k] for k in ("lado", "avisos") if t.get(k)}} for t in leidos]
    inf.archivos = [*(inf.archivos or []), {"archivo": archivo, "tablas": detalle, "por": yo.nombre,
                                            "fecha": datetime.now(TZ).isoformat(timespec="minutes"), **extra}]
    inf.anexos = anexos
    flag_modified(inf, "anexos")
    return {"archivo": archivo, "tablas": detalle, **extra}


@router.get("/{iid}/sharepoint")
def sharepoint_buscar(iid: int, db: Session = Depends(get_db), _=Depends(requiere("informes.editar"))):
    """Archivos del cliente en las carpetas de los anexos; propone los del periodo (CODIGO_AAAA-MM)."""
    inf = _obtener(db, iid)
    _editable(inf)
    try:
        tipos = sharepoint.buscar(inf.cliente, inf.periodo_inicio)
    except sharepoint.ErrorSP as e:
        raise HTTPException(400 if "no está activada" in str(e) else 502, str(e))
    return {"modo": settings.sharepoint_modo, "cliente": inf.cliente.codigo,
            "patron": f"{inf.cliente.codigo}_{inf.periodo_inicio.year}-{inf.periodo_inicio.month:02d}", "tipos": tipos}


class PedidoSP(BaseModel):
    tipo: str = Field(max_length=30)
    nombre: str = Field(min_length=1, max_length=260)


class TraerSP(BaseModel):
    archivos: list[PedidoSP] = Field(min_length=1, max_length=12)


@router.post("/{iid}/sharepoint")
def sharepoint_traer(iid: int, datos: TraerSP, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("informes.editar"))):
    """Carga los archivos elegidos como si se hubieran subido a mano. Cada uno debe tener las columnas de su carpeta."""
    inf = _obtener(db, iid)
    _editable(inf)
    try:
        bajados = sharepoint.traer(inf.cliente, [(x.tipo, x.nombre) for x in datos.archivos])
    except sharepoint.ErrorSP as e:
        raise HTTPException(400 if "no está activada" in str(e) else 502, str(e))
    resultados, errores = [], []
    for b in bajados:
        nombre_tipo = sharepoint.TIPOS.get(b["tipo"], (b["tipo"], set()))[0]
        if b["error"]:
            errores.append(f"{nombre_tipo}: {b['error']}")
            continue
        try:
            leidos = ax.leer_anexo(b["archivo"], b["contenido"], inf.cliente.fuente_siem)   # sin la carpeta: un archivo de entrantes en salientes se rechaza
        except ax.ErrorAnexo as e:
            errores.append(f"{nombre_tipo}: {e}")
            continue
        esperados = sharepoint.TIPOS[b["tipo"]][1]
        otros = [t for t in leidos if t["tipo"] not in esperados]
        if otros:
            hallado = ax.NOMBRES.get(otros[0]["tipo"], otros[0]["tipo"])
            nota = " (la columna del país debe decir «destino» en los salientes)" if b["tipo"].startswith("paises") and otros[0]["tipo"].startswith("paises") else ""
            errores.append(f"{nombre_tipo}: {b['archivo']} se reconoció como {hallado}, no como {nombre_tipo}{nota}; no se cargó")
            continue
        mod = b["modificado"].astimezone(TZ).isoformat(timespec="minutes") if b["modificado"] else None
        _guardar_original(db, inf, b["archivo"], b["contenido"], leidos, yo, origen="sharepoint", ruta=b["ruta"])
        resultados.append(_aplicar_anexo(inf, b["archivo"], leidos, yo, origen="SharePoint", ruta=b["ruta"], modificado=mod))
    db.commit()
    return {"resultados": resultados, "errores": errores, "informe": _detalle(db, inf)}


@router.post("/{iid}/zabbix")
def zabbix_traer(iid: int, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("informes.editar"))):
    """Trae de Zabbix los eventos NOC de los tres periodos, la disponibilidad de los portales web y los agentes del grupo
    del cliente (eventos y agentes solo si tiene servicio NOC). Reemplaza lo traído antes; queda congelado con el final."""
    inf = _obtener(db, iid)
    _editable(inf)
    cl = inf.cliente
    if not cl.zabbix_grupo:
        raise HTTPException(400, f"El cliente {cl.codigo} no tiene grupo de Zabbix (menú Clientes)")
    periodos = [(i, f, etiqueta_corta(i, f)) for i, f in ultimos(inf.periodo_inicio, cl.dia_corte, 3)]
    try:
        datos = zabbix.traer(cl.zabbix_grupo, periodos, noc=cl.servicio_noc, portales_elegidos=cl.zabbix_portales)
    except zabbix.ErrorZabbix as e:
        raise HTTPException(400 if "no está configurada" in str(e) else 502, str(e))
    anexos = dict(inf.anexos or {})
    for k in ("noc_zabbix", "portales_web", "agentes_noc"):
        if datos.get(k):
            anexos[k] = datos[k]
        else:
            anexos.pop(k, None)
    anexos["zabbix"] = datos["zabbix"]
    inf.anexos = anexos
    flag_modified(inf, "anexos")
    resumen = [f"{ax.NOMBRES_ZABBIX[k]}: {ax.resumen({'tipo': k, 'datos': datos[k]})}" for k in ("noc_zabbix", "portales_web", "agentes_noc") if datos.get(k)]
    inf.archivos = [*(inf.archivos or []), {"archivo": f"Zabbix · grupo {cl.zabbix_grupo}", "origen": "Zabbix", "por": yo.nombre,
                                            "fecha": datetime.now(TZ).isoformat(timespec="minutes"),
                                            "tablas": [{"tipo": k, "nombre": ax.NOMBRES_ZABBIX[k], "origen": "Zabbix", "filas": 0,
                                                        "resumen": ax.resumen({"tipo": k, "datos": datos[k]})}
                                                       for k in ("noc_zabbix", "portales_web", "agentes_noc") if datos.get(k)]}]
    registrar(db, yo, "traer", f"datos de Zabbix del informe {cl.codigo} {nombre_informe(inf.periodo_inicio)}", "; ".join(resumen))
    db.commit()
    return {"resumen": resumen, "informe": _detalle(db, inf)}


@router.delete("/{iid}/anexos/{tipo}")
def quitar_anexo(iid: int, tipo: str, db: Session = Depends(get_db), _=Depends(requiere("informes.editar"))):
    inf = _obtener(db, iid)
    _editable(inf)
    anexos = dict(inf.anexos or {})
    anexos.pop(tipo, None)
    if not any(anexos.get(k) for k in ("noc_zabbix", "portales_web", "agentes_noc")):
        anexos.pop("zabbix", None)
    inf.anexos = anexos
    db.execute(delete(AnexoArchivo).where(AnexoArchivo.informe_id == inf.id, AnexoArchivo.tipo.in_(_mismos(tipo))))   # en SharePoint no se borra
    db.commit()
    return _detalle(db, inf)


class Regenerar(BaseModel):
    claves: list[str] | None = None  # None = todos


@router.post("/{iid}/textos/regenerar")
def regenerar(iid: int, datos: Regenerar, db: Session = Depends(get_db), _=Depends(requiere("informes.editar"))):
    inf = _obtener(db, iid)
    _editable(inf)
    nuevos = generar(inf.cliente, inf, mt.calcular(db, inf.cliente, inf.periodo_inicio))
    claves = datos.claves or list(CLAVES)
    inf.textos = {**(inf.textos or {}), **{k: nuevos.get(k, "") for k in claves}}
    db.commit()
    return _detalle(db, inf)


class CambioEstado(BaseModel):
    estado: str


@router.post("/{iid}/estado")
def cambiar_estado(iid: int, datos: CambioEstado, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("informes.cerrar"))):
    inf = _obtener(db, iid)
    if datos.estado not in ("BORRADOR", "FINAL"):
        raise HTTPException(422, "Estado no válido")
    if datos.estado == "FINAL":
        # Se congela la foto de las métricas: el informe enviado no cambia si luego se editan casos
        inf.metricas = mt.calcular(db, inf.cliente, inf.periodo_inicio)
    else:
        inf.metricas = None
    if inf.estado != datos.estado:
        registrar(db, yo, "editar", f"el informe de {inf.cliente.codigo} del {inf.periodo_inicio} al {inf.periodo_fin}",
                  f"estado: {inf.estado.lower()} → {datos.estado.lower()}")
    inf.estado = datos.estado
    db.commit()
    return _detalle(db, inf)


@router.delete("/{iid}", status_code=204)
def eliminar(iid: int, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("informes.cerrar"))):
    inf = _obtener(db, iid)
    _editable(inf)
    registrar(db, yo, "eliminar", f"el informe de {inf.cliente.codigo} del {inf.periodo_inicio} al {inf.periodo_fin}")
    db.delete(inf)
    db.commit()


# ------------------------------------------------------------------ salidas
def _archivo(contenido: bytes, tipo: str, nombre: str) -> Response:
    return Response(contenido, media_type=tipo, headers={"Content-Disposition": f'attachment; filename="{nombre}"'})


DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@router.get("/{iid}/docx")
def descargar_word(iid: int, db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    """Informe ejecutivo en Word sobre la plantilla corporativa (tabla de contenido con páginas)."""
    inf = _obtener(db, iid)
    docx, _pdf = word.generar(armar(inf, _metricas(db, inf)))
    return _archivo(docx, DOCX, _nombre_archivo(inf, "docx"))


XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/{iid}/anexo.xlsx")
def descargar_anexo(iid: int, db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    """Anexo Excel del informe: encabezado de Wexler y una hoja por cada anexo (eventos, fuentes, países, puertos, IPS,
    VPN, NOC de Zabbix, portales web), con las filas de los archivos originales cuando están guardados."""
    inf = _obtener(db, iid)
    originales = {a.tipo: a for a in db.scalars(select(AnexoArchivo).where(AnexoArchivo.informe_id == inf.id)
                                                .options(undefer(AnexoArchivo.contenido)))}
    datos = anexo_excel.generar(inf, _metricas(db, inf), etiqueta(inf.periodo_inicio, inf.periodo_fin), originales)
    return _archivo(datos, XLSX, "Anexo_" + _nombre_archivo(inf, "xlsx"))


@router.get("/{iid}/pdf")
def descargar_pdf(iid: int, db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    """El mismo Word convertido a PDF (LibreOffice), con las fuentes de la plantilla."""
    inf = _obtener(db, iid)
    _docx, pdf = word.generar(armar(inf, _metricas(db, inf)))
    if pdf is None:
        raise HTTPException(503, "El servicio de conversión a PDF no está disponible; intente de nuevo o descargue el Word")
    return _archivo(pdf, "application/pdf", _nombre_archivo(inf, "pdf"))


@router.get("/{iid}/presentacion", response_class=HTMLResponse)
def ver_presentacion(iid: int, descargar: bool = False, estilo: Literal["interactiva", "ejecutiva"] = "interactiva", db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    """Con descargar=true entrega un único archivo .html que se abre con doble clic."""
    inf = _obtener(db, iid)
    h = presentacion_html.html(inf, _metricas(db, inf), informe_id=None if descargar else inf.id, estilo=estilo)
    nombre = _nombre_archivo(inf, "html").replace("Informe_", "Informe_ejecutivo_" if estilo == "ejecutiva" else "Presentacion_")
    return HTMLResponse(h, headers={"Content-Disposition": f'attachment; filename="{nombre}"'} if descargar else None)


@router.get("/{iid}/presentacion.pdf")
def presentacion_pdf(iid: int, estilo: Literal["interactiva", "ejecutiva"] = "interactiva", tema: Literal["claro", "oscuro"] | None = None, db: Session = Depends(get_db), _=Depends(requiere("informes.ver"))):
    inf = _obtener(db, iid)
    try:
        pdf = presentacion_html.pdf(inf, _metricas(db, inf), estilo, tema)
    except ErrorConversion as e:
        raise HTTPException(503, str(e))
    nombre = _nombre_archivo(inf, "pdf").replace("Informe_", "Informe_ejecutivo_" if estilo == "ejecutiva" else "Presentacion_")
    return _archivo(pdf, "application/pdf", nombre)
