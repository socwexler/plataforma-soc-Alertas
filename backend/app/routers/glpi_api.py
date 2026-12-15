from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import glpi, glpi_masivo
from ..db import get_db
from ..models import Usuario
from ..security import requiere, usuario_actual

router = APIRouter(prefix="/api/glpi", tags=["glpi"])


@router.get("/estado")
def estado(_=Depends(usuario_actual)):
    return glpi.estado_integracion()


@router.post("/probar")
def probar(_=Depends(requiere("config.admin"))):
    """Abre una sesión en GLPI con las credenciales configuradas y devuelve el usuario y la entidad."""
    try:
        with glpi.ClienteGLPI() as g:
            return {"ok": True, **g.sesion()}
    except glpi.ErrorGLPI as e:
        raise HTTPException(502, str(e))


@router.post("/sincronizar")
def sincronizar(_=Depends(requiere("clientes.admin"))):
    if not glpi.settings.glpi_activo:
        raise HTTPException(400, "La integración con GLPI no está configurada")
    r = glpi.ejecutar_sincronizacion()
    if r["error"]:
        raise HTTPException(502, r["error"])
    return r


# ------------------------------------------------------------------ envío de todos los casos (solo el administrador)
class EnvioMasivo(BaseModel):
    cliente_id: int | None = None
    desde: date | None = None
    hasta: date | None = None
    limite: int | None = Field(default=None, ge=1, le=100000)
    notificar: bool = False      # dejar que GLPI mande sus correos por cada ticket


@router.get("/masivo")
def masivo(cliente_id: int | None = None, desde: date | None = None, hasta: date | None = None,
           db: Session = Depends(get_db), _=Depends(requiere("sistema.admin"))):
    """Cuántos casos no tienen ticket con ese alcance y cómo va el envío."""
    return glpi_masivo.resumen(db, cliente_id, desde, hasta)


@router.post("/masivo")
def enviar_masivo(d: EnvioMasivo, db: Session = Depends(get_db), yo: Usuario = Depends(requiere("sistema.admin"))):
    try:
        return glpi_masivo.iniciar(db, yo, d.cliente_id, d.desde, d.hasta, d.limite, d.notificar)
    except glpi.ErrorGLPI as e:
        raise HTTPException(409, str(e))


@router.get("/masivo/estado")
def estado_masivo(_=Depends(requiere("sistema.admin"))):
    return glpi_masivo.estado()


@router.post("/masivo/detener")
def detener_masivo(_=Depends(requiere("sistema.admin"))):
    glpi_masivo.detener()
    return glpi_masivo.estado()
