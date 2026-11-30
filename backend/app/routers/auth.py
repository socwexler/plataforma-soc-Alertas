import math
import threading
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Usuario
from ..schemas import CambioClave, UsuarioOut
from ..security import PERMISOS, crear_token, hash_password, usuario_actual, verificar_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


# Intentos fallidos recientes (en memoria; la API corre en un solo proceso). Se reinician al reiniciar la API.
_fallos: dict[tuple, list[float]] = {}
_candado = threading.Lock()
# Hash de referencia: un usuario inexistente tarda lo mismo que una clave incorrecta
_HASH_FALSO = hash_password("usuario-inexistente")


def _ip(request: Request) -> str:
    # nginx pone X-Real-IP; la API no se publica fuera de la red de Docker
    return (request.headers.get("x-real-ip") or (request.client.host if request.client else "") or "?")[:64]


def _recientes(clave: tuple, ahora: float, ventana: float) -> list[float]:
    lista = [t for t in _fallos.get(clave, ()) if ahora - t < ventana]
    if lista:
        _fallos[clave] = lista
    else:
        _fallos.pop(clave, None)
    return lista


@router.post("/login")
def login(request: Request, form: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    nombre = form.username.strip().lower()
    maximo, ventana, ahora = settings.login_fallos_max, settings.login_bloqueo_minutos * 60, time.monotonic()
    ip = _ip(request)
    claves = ((("usuario", ip, nombre[:150]), maximo), (("ip", ip), maximo * 10))
    if maximo > 0:
        with _candado:
            if len(_fallos) > 10000:  # limpieza de claves vencidas
                for k in list(_fallos):
                    _recientes(k, ahora, ventana)
            for clave, tope in claves:
                lista = _recientes(clave, ahora, ventana)
                if len(lista) >= tope:
                    espera = max(1, math.ceil((ventana - (ahora - lista[0])) / 60))
                    raise HTTPException(429, f"Demasiados intentos fallidos. Espere {espera} min e intente de nuevo.")
    u = db.scalar(select(Usuario).where(func.lower(Usuario.usuario) == nombre))
    correcta = verificar_password(form.password, u.password_hash if u and u.password_hash else _HASH_FALSO)
    if not u or not u.activo or not correcta:
        if maximo > 0:
            with _candado:
                for clave, _ in claves:
                    _fallos.setdefault(clave, []).append(ahora)
        raise HTTPException(401, "Usuario o contraseña incorrectos")
    with _candado:
        _fallos.pop(claves[0][0], None)
    return {"access_token": crear_token(u), "token_type": "bearer"}


@router.get("/yo", response_model=UsuarioOut)
def yo(u: Usuario = Depends(usuario_actual)):
    return UsuarioOut.model_validate(u).model_copy(update={"puede_ingresar": True, "permisos": sorted(PERMISOS[u.rol])})


@router.post("/cambiar-clave", status_code=204)
def cambiar_clave(datos: CambioClave, u: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    if not verificar_password(datos.actual, u.password_hash):
        raise HTTPException(400, "La contraseña actual no es correcta")
    u.password_hash = hash_password(datos.nueva)
    db.merge(u)
    db.commit()
