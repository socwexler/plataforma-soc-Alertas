"""Bitácora Excel de respaldo: estado del envío a SharePoint, envío inmediato y descarga de un mes (Líder y Admin)."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from .. import bitacora
from ..auditoria import registrar
from ..db import get_db
from ..models import Usuario
from ..security import requiere

router = APIRouter(prefix="/api/bitacora", tags=["bitacora"])
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("")
def estado(db: Session = Depends(get_db), _=Depends(requiere("config.admin"))):
    return bitacora.estado(db)


@router.post("/respaldar")
def respaldar(db: Session = Depends(get_db), yo: Usuario = Depends(requiere("config.admin"))):
    """Envía ya todos los meses (los reemplaza aunque no hayan cambiado)."""
    if not bitacora.activo():
        raise HTTPException(400, "El respaldo no está activo: active SharePoint y ponga los minutos de la bitácora en Configuración → SharePoint")
    r = bitacora.respaldar(forzar=True)
    if r.get("en_curso"):
        raise HTTPException(409, "Ya hay un envío de la bitácora en curso: espere un momento")
    registrar(db, yo, "enviar", "bitácora de respaldo a SharePoint", f"{len(r['enviados'])} archivo(s)" + (f"; errores: {len(r['errores'])}" if r["errores"] else ""))
    db.commit()
    return {**r, "estado": bitacora.estado(db)}


@router.get("/{mes}.xlsx")
def descargar(mes: str, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("config.admin"))):
    try:
        m = bitacora._mes(mes)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    datos, n = bitacora.generar(db, m)
    registrar(db, yo, "descargar", f"bitácora {mes}", f"{n} caso(s)")
    db.commit()
    return Response(datos, media_type=XLSX,
                    headers={"Content-Disposition": f'attachment; filename="{bitacora.nombre_archivo(m)}"', "Cache-Control": "no-store"})
