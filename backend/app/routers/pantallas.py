"""Pantallas del SOC: administración (config.admin) y consulta de solo lectura con el enlace de cada televisor.

El enlace es /pantalla#pan_…: lo que va después de # no llega al servidor ni a sus registros; la página lo envía en la
cabecera X-Pantalla. Solo sirve para estos datos, nunca para el resto de la API.
"""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import pantallas
from ..auditoria import aplicar, registrar
from ..db import get_db
from ..models import VISTAS_PANTALLA, Cliente, Pantalla, Usuario
from ..security import requiere

router = APIRouter(prefix="/api", tags=["pantallas"])
ADMIN = requiere("config.admin")


class PantallaIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=80)
    vistas: list[Literal[*VISTAS_PANTALLA]] = Field(min_length=1, max_length=len(VISTAS_PANTALLA))
    segundos: int = Field(default=25, ge=10, le=600)
    visitas: bool = False
    alerta_critica: bool = True
    cliente_id: int | None = None
    activa: bool = True

    @field_validator("nombre")
    @classmethod
    def _nombre(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 2:
            raise ValueError("escriba un nombre")
        return v

    @field_validator("vistas")
    @classmethod
    def _vistas(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(v))     # en el orden que eligió el administrador


def _p(p: Pantalla) -> dict:
    return {"id": p.id, "nombre": p.nombre, "vistas": p.vistas, "segundos": p.segundos, "visitas": p.visitas, "alerta_critica": p.alerta_critica,
            "cliente_id": p.cliente_id, "cliente": p.cliente.codigo if p.cliente else None, "activa": p.activa, "ultimo_uso": p.ultimo_uso,
            "creada_por": p.creada_por, "creado_en": p.creado_en}


def _enlace() -> tuple[str, str]:
    t = "pan_" + secrets.token_urlsafe(32)
    return t, hashlib.sha256(t.encode()).hexdigest()


def _buscar(db: Session, i: int) -> Pantalla:
    p = db.get(Pantalla, i)
    if not p:
        raise HTTPException(404, "Pantalla no encontrada")
    return p


def _cliente(db: Session, i: int | None):
    if i and not db.get(Cliente, i):
        raise HTTPException(422, "Cliente no válido")


# ------------------------------------------------------------------ administración
@router.get("/pantallas")
def listar(db: Session = Depends(get_db), _=Depends(ADMIN)):
    return [_p(p) for p in db.scalars(select(Pantalla).order_by(Pantalla.nombre, Pantalla.id))]


@router.post("/pantallas", status_code=201)
def crear(d: PantallaIn, db: Session = Depends(get_db), yo: Usuario = Depends(ADMIN)):
    """El enlace completo se entrega solo aquí y en «Nuevo enlace»; se guarda su huella."""
    _cliente(db, d.cliente_id)
    enlace, huella = _enlace()
    p = Pantalla(**d.model_dump(), huella=huella, creada_por=yo.nombre)
    db.add(p)
    registrar(db, yo, "crear", f"la pantalla {p.nombre}", f"vistas: {', '.join(p.vistas)}; modo visitas: {'sí' if p.visitas else 'no'}")
    db.commit()
    return {**_p(p), "enlace": enlace}


@router.put("/pantallas/{i}")
def editar(i: int, d: PantallaIn, db: Session = Depends(get_db), yo: Usuario = Depends(ADMIN)):
    p = _buscar(db, i)
    _cliente(db, d.cliente_id)
    cambios = aplicar(p, d.model_dump())
    if cambios:
        registrar(db, yo, "editar", f"la pantalla {p.nombre}", cambios)
        db.commit()
        db.refresh(p)
    return _p(p)


@router.post("/pantallas/{i}/enlace")
def nuevo_enlace(i: int, db: Session = Depends(get_db), yo: Usuario = Depends(ADMIN)):
    """Reemplaza el enlace: el anterior deja de servir de inmediato."""
    p = _buscar(db, i)
    enlace, p.huella = _enlace()
    p.ultimo_uso = None
    registrar(db, yo, "editar", f"la pantalla {p.nombre}", "enlace nuevo; el anterior dejó de servir")
    db.commit()
    return {**_p(p), "enlace": enlace}


@router.delete("/pantallas/{i}", status_code=204)
def eliminar(i: int, db: Session = Depends(get_db), yo: Usuario = Depends(ADMIN)):
    p = _buscar(db, i)
    registrar(db, yo, "eliminar", f"la pantalla {p.nombre}")
    db.delete(p)
    db.commit()


# ------------------------------------------------------------------ lo que ve el televisor
def _datos(db: Session, p: Pantalla, visitas: bool, cliente_id: int | None) -> dict:
    # Desde la pantalla se puede entrar en modo visitas, pero no salir del que fijó el administrador; igual con el cliente
    cliente = p.cliente_id or cliente_id
    if cliente and not p.cliente_id and not db.scalar(select(Cliente.id).where(Cliente.id == cliente, Cliente.activo)):
        raise HTTPException(422, "Cliente no válido")
    d = pantallas.datos(db, p.visitas or visitas, cliente, p.vistas)
    if p.cliente_id:
        d["clientes"] = [c for c in d["clientes"] if c["id"] == p.cliente_id]
    return {"pantalla": {"vistas": p.vistas, "segundos": p.segundos, "visitas": p.visitas, "alerta_critica": p.alerta_critica,
                         "cliente_fijo": p.cliente_id is not None}, **d}


@router.get("/pantallas/{i}/datos")
def vista_previa(i: int, visitas: bool = False, cliente: int | None = None, db: Session = Depends(get_db), _=Depends(ADMIN)):
    return _datos(db, _buscar(db, i), visitas, cliente)


@router.get("/pantalla/datos")
def datos(visitas: bool = False, cliente: int | None = None, x_pantalla: str = Header(""), db: Session = Depends(get_db)):
    p = db.scalar(select(Pantalla).where(Pantalla.huella == hashlib.sha256(x_pantalla.encode()).hexdigest())) if x_pantalla.startswith("pan_") else None
    if not p or not p.activa:
        raise HTTPException(401, "Este enlace no es válido o la pantalla está deshabilitada")
    r = _datos(db, p, visitas, cliente)
    ahora = datetime.now(timezone.utc)
    if not p.ultimo_uso or p.ultimo_uso < ahora - timedelta(minutes=1):
        p.ultimo_uso = ahora
        db.commit()
    return r
