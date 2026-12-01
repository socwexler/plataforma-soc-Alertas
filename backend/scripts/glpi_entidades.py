"""Crea en GLPI una entidad por cliente de la plataforma y anota su ID en el cliente.

Se ejecuta a mano, en la máquina donde corre la plataforma:
    docker compose exec api python -m scripts.glpi_entidades             (solo muestra qué haría)
    docker compose exec api python -m scripts.glpi_entidades --aplicar   (crea y asigna)

Opciones: --codigos ACIVIL,ANSV (solo esos), --padre ID (entidad madre en GLPI; 0 = raíz),
--url (si no, la de Configuración → GLPI), --sin-verificar (certificado propio de GLPI).

Las claves se escriben en la terminal y no se guardan. Crear entidades exige el token de API de un
usuario con ese permiso en GLPI (Super-Admin), no el del usuario de servicio de la plataforma.
No modifica ni borra entidades existentes: si ya hay una con el nombre del cliente bajo la misma
madre, usa esa. No cambia un ID que el cliente ya tenga asignado. Cada asignación queda en la auditoría.
"""
import argparse
import getpass
import sys

import httpx
from sqlalchemy import select

from app import configuracion
from app.config import settings
from app.db import SessionLocal
from app.models import Auditoria, Cliente

QUIEN = "script glpi_entidades"


class Falla(Exception):
    pass


def pedir(texto: str, defecto: str | None = None, secreto: bool = False) -> str:
    aviso = f"{texto}{' [Enter = el de Configuración]' if defecto else ''}: "
    v = (getpass.getpass(aviso) if secreto else input(aviso)).strip()
    return v or (defecto or "")


class Glpi:
    def __init__(self, url: str, app_token: str, user_token: str, verificar: bool):
        cab = {"Content-Type": "application/json"} | ({"App-Token": app_token} if app_token else {})
        self.h = httpx.Client(base_url=url.rstrip("/"), verify=verificar, timeout=30, headers=cab)
        r = self.req("GET", "/initSession", headers={"Authorization": f"user_token {user_token}"})
        self.h.headers["Session-Token"] = r["session_token"]

    def req(self, metodo: str, ruta: str, **kw):
        try:
            r = self.h.request(metodo, ruta, **kw)
        except httpx.HTTPError as e:
            raise Falla(f"No se pudo conectar con GLPI: {e}") from e
        if r.status_code >= 400:
            try:
                c = r.json()
                detalle = " - ".join(map(str, c)) if isinstance(c, list) else str(c)
            except ValueError:
                detalle = r.text[:300]
            raise Falla(f"GLPI respondió {r.status_code}: {detalle}")
        return r.json() if r.content else None

    def cerrar(self):
        try:
            self.h.get("/killSession")
        except httpx.HTTPError:
            pass
        self.h.close()


def main() -> int:
    a = argparse.ArgumentParser(description="Crea en GLPI una entidad por cliente y anota su ID en la plataforma.")
    a.add_argument("--aplicar", action="store_true", help="crear y asignar (sin esto solo muestra qué haría)")
    a.add_argument("--codigos", help="solo estos clientes, separados por coma")
    a.add_argument("--padre", type=int, default=0, help="ID de la entidad madre en GLPI (0 = raíz)")
    a.add_argument("--url", help="URL de la API (termina en /apirest.php); por defecto la de Configuración → GLPI")
    a.add_argument("--sin-verificar", action="store_true", help="no verificar el certificado de GLPI")
    o = a.parse_args()

    db = SessionLocal()
    try:
        configuracion.cargar(db)          # valores de la pantalla Configuración → GLPI
    except Exception:                      # noqa: BLE001 - sin configuración de pantalla se usan los del .env
        db.rollback()
    q = select(Cliente).where(Cliente.activo).order_by(Cliente.codigo)
    if o.codigos:
        codigos = {c.strip().upper() for c in o.codigos.split(",") if c.strip()}
        q = q.where(Cliente.codigo.in_(codigos))
    clientes = list(db.scalars(q))
    if not clientes:
        print("No hay clientes activos que coincidan.")
        return 1

    url = o.url or pedir("URL de la API de GLPI (termina en /apirest.php)", settings.glpi_url)
    try:
        url = configuracion.validar_url(url)
    except configuracion.ErrorConfig as e:
        print(f"URL no válida: {e}")
        return 1
    app_token = pedir("App-Token del cliente de API", settings.glpi_app_token, secreto=True)
    user_token = pedir("Token de API de un usuario que pueda crear entidades (Super-Admin)", secreto=True)
    if not user_token:
        print("Falta el token del usuario.")
        return 1

    try:
        g = Glpi(url, app_token, user_token, verificar=not o.sin_verificar)
    except Falla as e:
        print(f"No se pudo iniciar sesión en GLPI. {e}")
        return 1
    try:
        g.req("POST", "/changeActiveEntities", json={"entities_id": o.padre, "is_recursive": True})
        entidades = g.req("GET", "/Entity", params={"range": "0-9999", "is_deleted": 0}) or []
        por_id = {e["id"]: e for e in entidades}
        if o.padre not in por_id and o.padre != 0:
            print(f"La entidad madre {o.padre} no existe o el usuario no la ve.")
            return 1
        hijas = {(e.get("name") or "").strip().casefold(): e for e in entidades if e.get("entities_id") == o.padre and e["id"] != o.padre}
        usados = {c.glpi_entidad_id: c.codigo for c in db.scalars(select(Cliente).where(Cliente.glpi_entidad_id.is_not(None)))}

        print(f"\n{'Código':<8} {'Cliente':<45} Resultado")
        creadas = asignadas = 0
        for c in clientes:
            if c.glpi_entidad_id is not None:
                e = por_id.get(c.glpi_entidad_id)
                res = f"ya tiene la entidad {c.glpi_entidad_id} ({e['name']})" if e else \
                    f"tiene la entidad {c.glpi_entidad_id}, que no existe en GLPI o no se ve: revísela a mano"
                print(f"{c.codigo:<8} {c.nombre[:45]:<45} {res}")
                continue
            e = hijas.get(c.nombre.strip().casefold())
            if e and e["id"] in usados:
                print(f"{c.codigo:<8} {c.nombre[:45]:<45} la entidad «{e['name']}» ({e['id']}) ya es de {usados[e['id']]}: revísela a mano")
                continue
            if e:
                accion, eid = f"usa la entidad existente {e['id']}", e["id"]
            elif not o.aplicar:
                print(f"{c.codigo:<8} {c.nombre[:45]:<45} se crearía la entidad «{c.nombre}»")
                continue
            else:
                r = g.req("POST", "/Entity", json={"input": {"name": c.nombre, "entities_id": o.padre,
                                                             "comment": f"Cliente {c.codigo} de la plataforma SOC"}})
                eid = int(r["id"])
                accion = f"entidad creada: {eid}"
                creadas += 1
            if o.aplicar:
                c.glpi_entidad_id = eid
                usados[eid] = c.codigo
                db.add(Auditoria(usuario=QUIEN, accion="editar", objeto=f"el cliente {c.etiqueta}",
                                 detalle=f"entidad de GLPI: vacío → {eid}"))
                db.commit()               # una por una: si algo falla después, lo creado queda anotado
                asignadas += 1
            else:
                accion += " (se asignaría)"
            print(f"{c.codigo:<8} {c.nombre[:45]:<45} {accion}")
        print()
        if o.aplicar:
            print(f"Listo: {creadas} entidades creadas y {asignadas} clientes con su entidad asignada.")
        else:
            print("No se cambió nada. Para crear y asignar, repita con --aplicar.")
        return 0
    except Falla as e:
        print(f"\nSe detuvo: {e}")
        return 1
    finally:
        g.cerrar()
        db.close()


if __name__ == "__main__":
    sys.exit(main())
