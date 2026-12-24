from datetime import date, datetime, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Form, HTTPException, Response, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import adjuntos, correo, imagenes, zabbix
from ..auditoria import aplicar, eliminar, registrar
from ..db import get_db
from ..config import settings
from ..models import Caso, Cliente, DocumentoContrato, Escalamiento, Informe, Usuario
from ..schemas import (ClienteIn, ClienteOut, ContratoIn, ContratoOut, CorreosIn, DocumentoContratoOut, EstadoIn, PortalesZabbixIn,
                       TipoDocContrato)
from ..security import requiere, tiene, usuario_actual

router = APIRouter(prefix="/api/clientes", tags=["clientes"])


@router.get("", response_model=list[ClienteOut])
def listar(solo_activos: bool = False, db: Session = Depends(get_db), yo: Usuario = Depends(usuario_actual)):
    q = select(Cliente).order_by(Cliente.codigo)
    if solo_activos:
        q = q.where(Cliente.activo)
    usos = _usos(db)
    docs = dict(db.execute(select(DocumentoContrato.cliente_id, func.count()).group_by(DocumentoContrato.cliente_id)).all()) \
        if tiene(yo, "contratos.ver") else None
    return [ClienteOut.model_validate(c).model_copy(update={
        "uso": usos.get(c.id), "contrato": None if docs is None else {**_vigencia(c), "numero": c.contrato_numero, "inicio": c.contrato_inicio,
                                                                       "fin": c.contrato_fin, "pmo_nombre": c.pmo_nombre, "documentos": docs.get(c.id, 0)}})
        for c in db.scalars(q)]


def _usos(db: Session, cid: int | None = None) -> dict[int, str]:
    partes: dict[int, list[str]] = {}
    for col, uno, varios in ((Caso.cliente_id, "caso", "casos"), (Informe.cliente_id, "informe", "informes"),
                             (DocumentoContrato.cliente_id, "documento de contrato", "documentos de contrato"),
                             (Escalamiento.cliente_id, "escalamiento", "escalamientos")):
        q = select(col, func.count()).where(col.is_not(None)).group_by(col)
        for i, n in db.execute(q.where(col == cid) if cid else q):
            partes.setdefault(i, []).append(f"{n} {uno if n == 1 else varios}")
    return {i: ", ".join(p) for i, p in partes.items()}


@router.post("", response_model=ClienteOut, status_code=201)
def crear(datos: ClienteIn, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.admin"))):
    if db.scalar(select(Cliente).where(func.lower(Cliente.codigo) == datos.codigo.lower())):
        raise HTTPException(409, "Ya existe un cliente con ese código")
    c = Cliente(**datos.model_dump())
    db.add(c)
    registrar(db, yo, "crear", f"el cliente {c.etiqueta}")
    db.commit()
    return c


# Campos que solo cambia quien tiene clientes.admin (Líder y Admin): identifican al cliente o lo conectan con otros sistemas
_SOLO_ADMIN = {"codigo": "el código", "activo": "el estado", "glpi_entidad_id": "la entidad de GLPI", "sharepoint_carpeta": "la carpeta de SharePoint", "zabbix_grupo": "el grupo de Zabbix",
               "fuente_siem": "la fuente de los anexos", "ia_activa": "el uso del asistente de IA"}


@router.put("/{cid}", response_model=ClienteOut)
def editar(cid: int, datos: ClienteIn, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.editar"))):
    c = db.get(Cliente, cid)
    if not c:
        raise HTTPException(404, "Cliente no encontrado")
    if not tiene(yo, "clientes.admin"):
        # N2/N3: lo que no envían se conserva; si envían otro valor, se rechaza
        distintos = [t for k, t in _SOLO_ADMIN.items() if k in datos.model_fields_set and getattr(datos, k) != getattr(c, k)]
        if distintos:
            raise HTTPException(403, f"Solo el Líder SOC o el Administrador cambian {', '.join(distintos)}")
        datos = datos.model_copy(update={k: getattr(c, k) for k in _SOLO_ADMIN})
    # una página abierta antes de la 0022 o la 0023 no los envía: se conservan
    datos = datos.model_copy(update={k: getattr(c, k) for k in ("fuente_siem", "ia_activa") if k not in datos.model_fields_set})
    if db.scalar(select(Cliente).where(func.lower(Cliente.codigo) == datos.codigo.lower(), Cliente.id != cid)):
        raise HTTPException(409, "Ya existe un cliente con ese código")
    grupo_antes = c.zabbix_grupo
    cambios = aplicar(c, datos.model_dump(), {"activo": "activo", "dia_corte": "día de corte", "codigo": "código", "fuente_siem": "fuente de los anexos", "ia_activa": "asistente de IA"})
    if c.zabbix_grupo != grupo_antes and c.zabbix_portales is not None:
        # los portales elegidos eran de otro grupo
        cambios += f"; portales de Zabbix: {len(c.zabbix_portales)} elegidos → todos los del grupo"
        c.zabbix_portales = None
    if cambios:
        registrar(db, yo, "editar", f"el cliente {c.etiqueta}", cambios)
    db.commit()
    return c


@router.patch("/{cid}/estado", response_model=ClienteOut)
def cambiar_estado(cid: int, datos: EstadoIn, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.admin"))):
    """Deshabilitado no recibe casos, informes ni correos nuevos; lo que ya tiene se conserva."""
    c = db.get(Cliente, cid)
    if not c:
        raise HTTPException(404, "Cliente no encontrado")
    if c.activo != datos.activo:
        c.activo = datos.activo
        registrar(db, yo, "habilitar" if c.activo else "deshabilitar", f"el cliente {c.etiqueta}")
        db.commit()
    return c


@router.delete("/{cid}", status_code=204)
def borrar(cid: int, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.admin"))):
    c = db.get(Cliente, cid)
    if not c:
        raise HTTPException(404, "Cliente no encontrado")
    eliminar(db, yo, c, f"el cliente {c.etiqueta}", _usos(db, cid).get(cid))


# ------------------------------------------------------------------ logo
# ---------------------------------------------------------------- portales de Zabbix que van en el informe
def _texto_portales(v: list | None) -> str:
    return "todos los del grupo" if v is None else f"{len(v)} elegidos"


@router.get("/{cid}/zabbix")
def ver_zabbix(cid: int, db: Session = Depends(get_db), _=Depends(requiere("clientes.editar"))):
    """Portales del grupo en Zabbix y cuáles van en el informe. Si Zabbix no responde, se muestra lo guardado y el error."""
    c = _cliente(db, cid)
    elegidos = {str(p["id"]): p for p in c.zabbix_portales or []}
    portales, error = [], None
    if not c.zabbix_grupo:
        error = "El cliente no tiene grupo de Zabbix: lo pone el Líder SOC o el Administrador al editar el cliente"
    else:
        try:
            portales = zabbix.portales_del_grupo(c.zabbix_grupo)
        except zabbix.ErrorZabbix as e:
            error = str(e)
    textos = {p["disparador"]: p for p in portales}
    vistos = set()
    for p in portales:
        e = elegidos.get(p["id"]) or next((x for x in elegidos.values() if x.get("disparador") == p["disparador"]), None)
        p["elegido"] = c.zabbix_portales is None or e is not None
        p["nombre"] = (e or {}).get("nombre") or ""
        p["en_zabbix"] = True
        if e:
            vistos.add(str(e["id"]))
    # elegidos que hoy no aparecen en Zabbix (o Zabbix no respondió): se muestran para poder quitarlos
    for i, e in elegidos.items():
        if i not in vistos and e.get("disparador") not in textos:
            portales.append({"id": i, "disparador": e.get("disparador") or "", "host": "", "sugerido": zabbix._portal(e.get("disparador") or ""),
                             "elegido": True, "nombre": e.get("nombre") or "", "en_zabbix": False})
    return {"grupo": c.zabbix_grupo, "todos": c.zabbix_portales is None, "portales": portales, "error": error}


@router.put("/{cid}/zabbix/portales", response_model=ClienteOut)
def guardar_portales(cid: int, datos: PortalesZabbixIn, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.editar"))):
    c = _cliente(db, cid)
    if not c.zabbix_grupo:
        raise HTTPException(400, f"El cliente {c.codigo} no tiene grupo de Zabbix")
    nuevo = None
    if datos.portales is not None:
        nuevo, ids = [], set()
        for p in datos.portales:
            if p.id not in ids:
                ids.add(p.id)
                nuevo.append({"id": p.id, "disparador": p.disparador, **({"nombre": p.nombre} if p.nombre else {})})
        if not nuevo:
            raise HTTPException(400, "Elija al menos un portal, o «Todos los portales del grupo»")
    if nuevo != c.zabbix_portales:
        antes = c.zabbix_portales
        detalle = f"portales de Zabbix: {_texto_portales(antes)} → {_texto_portales(nuevo)}"
        if antes is not None and nuevo is not None:
            viejos = {p["id"]: p for p in antes}
            nuevos = {p["id"]: p for p in nuevo}
            partes = [f"{len(nuevos.keys() - viejos.keys())} agregados", f"{len(viejos.keys() - nuevos.keys())} quitados",
                      f"{sum(1 for i in nuevos.keys() & viejos.keys() if nuevos[i].get('nombre') != viejos[i].get('nombre'))} con otro nombre"]
            detalle += f" ({', '.join(partes)})"
        c.zabbix_portales = nuevo
        registrar(db, yo, "editar", f"el cliente {c.etiqueta}", detalle)
        db.commit()
    return c


def _cliente(db: Session, cid: int) -> Cliente:
    c = db.get(Cliente, cid)
    if not c:
        raise HTTPException(404, "Cliente no encontrado")
    return c


@router.get("/{cid}/logo")
def ver_logo(cid: int, db: Session = Depends(get_db), _=Depends(usuario_actual)):
    c = _cliente(db, cid)
    if not c.tiene_logo:
        raise HTTPException(404, "El cliente no tiene logo")
    return Response(c.logo, media_type=c.logo_mime, headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
                                                             "Content-Security-Policy": "default-src 'none'; sandbox"})


@router.put("/{cid}/logo", response_model=ClienteOut)
def guardar_logo(cid: int, archivo: UploadFile, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.editar"))):
    c = _cliente(db, cid)
    try:
        d = imagenes.preparar(archivo.filename, archivo.file.read(5 * adjuntos.MB + 1), logo=True)
    except adjuntos.ErrorAdjunto as e:
        raise HTTPException(422, str(e))
    registrar(db, yo, "editar", f"el logo del cliente {c.etiqueta}", "logo reemplazado" if c.tiene_logo else "logo cargado")
    c.logo, c.logo_mime, c.logo_claro = d["contenido"], d["mime"], d["claro"]
    db.commit()
    return c


@router.delete("/{cid}/logo", response_model=ClienteOut)
def quitar_logo(cid: int, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.editar"))):
    c = _cliente(db, cid)
    if c.tiene_logo:
        c.logo = c.logo_mime = c.logo_claro = None
        registrar(db, yo, "editar", f"el logo del cliente {c.etiqueta}", "logo eliminado")
        db.commit()
    return c


def _correos(c: Cliente) -> dict:
    return {"para": c.correos_para or [], "cc": c.correos_cc or [], "dominios": c.correos_dominios or [],
            "por": c.correos_por, "en": c.correos_en, "cc_fijo": correo.settings.correo_cc, "cco_fijo": correo.settings.correo_cco}


@router.get("/{cid}/correos")
def ver_correos(cid: int, db: Session = Depends(get_db), _=Depends(requiere("clientes.editar"))):
    c = db.get(Cliente, cid)
    if not c:
        raise HTTPException(404, "Cliente no encontrado")
    return _correos(c)


@router.put("/{cid}/correos")
def guardar_correos(cid: int, datos: CorreosIn, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.editar"))):
    """Destinatarios del correo de alerta. Solo direcciones de los dominios del cliente (o propios)."""
    c = db.get(Cliente, cid)
    if not c:
        raise HTTPException(404, "Cliente no encontrado")
    try:
        para, cc, dominios = correo.leer_correos(datos.para), correo.leer_correos(datos.cc), correo.leer_dominios(datos.dominios)
        cc = [x for x in cc if x not in para]
        correo.validar_cliente(db, c, para, cc, dominios)
    except correo.ErrorCorreo as e:
        raise HTTPException(422, str(e))
    antes = (c.correos_para or [], c.correos_cc or [], c.correos_dominios or [])
    if antes != (para, cc, dominios):
        detalle = []
        for nombre, a, b in zip(("Para", "CC", "dominios"), antes, (para, cc, dominios)):
            mas, menos = [x for x in b if x not in a], [x for x in a if x not in b]
            detalle += [f"{nombre} agrega {', '.join(mas)}"] * bool(mas) + [f"{nombre} quita {', '.join(menos)}"] * bool(menos)
        registrar(db, yo, "editar", f"los correos del cliente {c.etiqueta}", "; ".join(detalle) or "cambio de orden")
    c.correos_para, c.correos_cc, c.correos_dominios = para, cc, dominios
    c.correos_por, c.correos_en = yo.nombre, datetime.now(timezone.utc)
    db.commit()
    return _correos(c)


# ------------------------------------------------------------------ contrato y PMO
CONTRATO_MB = 30
CONTRATO_EXT = ("pdf", "docx", "xlsx", "png", "jpg", "jpeg")
TIPOS_DOC = {"CONTRATO": "contrato", "OTROSI": "otrosí", "PRORROGA": "prórroga", "ACTA": "acta", "OTRO": "documento"}
_CAMPOS = {"numero": "contrato_numero", "inicio": "contrato_inicio", "fin": "contrato_fin",
           "pmo_nombre": "pmo_nombre", "pmo_correo": "pmo_correo", "pmo_telefono": "pmo_telefono"}
_ETIQUETAS = {"contrato_numero": "número de contrato", "contrato_inicio": "inicio del contrato", "contrato_fin": "fin del contrato",
              "pmo_nombre": "PMO", "pmo_correo": "correo del PMO", "pmo_telefono": "teléfono del PMO"}


def _vigencia(c: Cliente) -> dict:
    """Estado del contrato según la fecha de hoy en Colombia."""
    hoy = datetime.now(ZoneInfo(settings.zona_horaria)).date()
    if c.contrato_inicio and c.contrato_inicio > hoy:
        estado = "por_iniciar"
    elif not c.contrato_fin:
        estado = None
    elif c.contrato_fin < hoy:
        estado = "vencido"
    elif (c.contrato_fin - hoy).days <= settings.contrato_aviso_dias:
        estado = "por_vencer"
    else:
        estado = "vigente"
    return {"estado": estado, "dias": (c.contrato_fin - hoy).days if c.contrato_fin else None, "aviso_dias": settings.contrato_aviso_dias}


def _contrato(db: Session, c: Cliente) -> ContratoOut:
    docs = db.scalars(select(DocumentoContrato).where(DocumentoContrato.cliente_id == c.id)
                      .order_by(DocumentoContrato.fecha.desc().nulls_last(), DocumentoContrato.id.desc())).all()
    return ContratoOut.model_construct(**{k: getattr(c, col) for k, col in _CAMPOS.items()}, **_vigencia(c),
                                       documentos=[DocumentoContratoOut.model_validate(d) for d in docs])


@router.get("/{cid}/contrato", response_model=ContratoOut)
def ver_contrato(cid: int, db: Session = Depends(get_db), _=Depends(requiere("contratos.ver"))):
    return _contrato(db, _cliente(db, cid))


@router.put("/{cid}/contrato", response_model=ContratoOut)
def guardar_contrato(cid: int, datos: ContratoIn, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.editar"))):
    c = _cliente(db, cid)
    cambios = aplicar(c, {_CAMPOS[k]: v for k, v in datos.model_dump().items()}, _ETIQUETAS)
    if cambios:
        registrar(db, yo, "editar", f"el contrato del cliente {c.etiqueta}", cambios)
        db.commit()
    return _contrato(db, c)


@router.post("/{cid}/contrato/documentos", response_model=ContratoOut, status_code=201)
def subir_documento(cid: int, archivo: UploadFile, tipo: TipoDocContrato = Form(...), fecha: date | None = Form(None),
                    descripcion: str = Form("", max_length=300), db: Session = Depends(get_db),
                    yo: Usuario = Depends(requiere("clientes.editar"))):
    c = _cliente(db, cid)
    nombre = adjuntos.limpiar_nombre(archivo.filename)
    if nombre.rpartition(".")[2].lower() not in CONTRATO_EXT:
        raise HTTPException(422, f"{nombre or 'Archivo sin nombre'}: tipo no permitido. Se aceptan: {', '.join(CONTRATO_EXT)}")
    try:
        d = adjuntos.validar(archivo.filename, archivo.file.read(CONTRATO_MB * adjuntos.MB + 1), "CONTRATO", max_mb=CONTRATO_MB)
    except adjuntos.ErrorAdjunto as e:
        raise HTTPException(422, str(e))
    desc = " ".join(descripcion.split()) or None
    doc = DocumentoContrato(cliente_id=c.id, tipo=tipo, nombre=d["nombre"], descripcion=desc, fecha=fecha, mime=d["mime"],
                            tamano=d["tamano"], sha256=d["sha256"], contenido=d["contenido"], subido_por=yo.nombre)
    db.add(doc)
    registrar(db, yo, "crear", f"un documento del contrato del cliente {c.etiqueta}",
              f"{TIPOS_DOC[tipo]}: {d['nombre']}" + (f" ({fecha.isoformat()})" if fecha else ""))
    db.commit()
    return _contrato(db, c)


def _documento(db: Session, cid: int, did: int) -> DocumentoContrato:
    d = db.get(DocumentoContrato, did)
    if not d or d.cliente_id != cid:
        raise HTTPException(404, "Documento no encontrado")
    return d


@router.get("/{cid}/contrato/documentos/{did}")
def descargar_documento(cid: int, did: int, db: Session = Depends(get_db), _=Depends(requiere("contratos.ver"))):
    d = _documento(db, cid, did)
    return Response(d.contenido, media_type=d.mime, headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(d.nombre)}",
        "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store"})


@router.delete("/{cid}/contrato/documentos/{did}", response_model=ContratoOut)
def quitar_documento(cid: int, did: int, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("clientes.editar"))):
    c, d = _cliente(db, cid), _documento(db, cid, did)
    registrar(db, yo, "eliminar", f"un documento del contrato del cliente {c.etiqueta}", f"{TIPOS_DOC[d.tipo]}: {d.nombre} (sha256 {d.sha256[:16]})")
    db.delete(d)
    db.commit()
    return _contrato(db, c)
