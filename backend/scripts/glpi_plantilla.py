"""Vuelve a escribir en GLPI la plantilla de casos que ya tienen ticket (por si se enviaron con un formato anterior).

Se ejecuta a mano, en la máquina donde corre la plataforma:
    docker compose exec api python -m scripts.glpi_plantilla WXNOC1 WXNOC2             (solo muestra qué haría)
    docker compose exec api python -m scripts.glpi_plantilla WXNOC1 WXNOC2 --aplicar   (la reescribe)

Usa la conexión de Configuración → GLPI. Cambia solo la descripción del ticket, sin correos de GLPI: si alguien la corrigió
en GLPI, esa corrección se pierde. Solo toca los tickets que creó la plataforma (título «[número del caso] …»), nunca los
del SIEM ni los digitados a mano. Cada cambio queda en la auditoría.
"""
import argparse
import sys

from sqlalchemy import select

from app import configuracion
from app.db import SessionLocal
from app.glpi import ClienteGLPI, ErrorGLPI, escribir_plantilla
from app.models import VIGENTE, Auditoria, Caso


def main() -> int:
    a = argparse.ArgumentParser(description="Reescribe en GLPI la plantilla de los casos indicados.")
    a.add_argument("casos", nargs="+", help="números de caso, separados por espacio")
    a.add_argument("--aplicar", action="store_true", help="reescribir (sin esto solo muestra qué haría)")
    o = a.parse_args()
    db = SessionLocal()
    fallas = 0
    try:
        configuracion.cargar(db)
        with ClienteGLPI(silencioso=True) as g:
            for numero in dict.fromkeys(n.strip().upper() for n in o.casos):
                c = db.scalar(select(Caso).where(Caso.numero == numero, VIGENTE))
                if not c or not c.glpi_ticket_id:
                    print(f"{numero:<10} {'no tiene ticket' if c else 'no existe o está anulado'}")
                    fallas += 1
                    continue
                try:
                    if not g.titulo_ticket(c.glpi_ticket_id).startswith(f"[{numero}]"):
                        print(f"{numero:<10} el ticket {c.glpi_ticket_id} no lo creó la plataforma: no se toca")
                        fallas += 1
                        continue
                    if o.aplicar:
                        escribir_plantilla(g, c)
                        db.add(Auditoria(usuario="script glpi_plantilla", accion="editar", objeto=f"el ticket GLPI {c.glpi_ticket_id}",
                                         detalle=f"plantilla del caso {numero} reescrita"))
                        db.commit()
                    print(f"{numero:<10} ticket {c.glpi_ticket_id}: plantilla {'reescrita' if o.aplicar else 'se reescribiría'}")
                except ErrorGLPI as e:
                    print(f"{numero:<10} {e}")
                    fallas += 1
    except ErrorGLPI as e:
        print(f"No se pudo conectar con GLPI. {e}")
        return 1
    finally:
        db.close()
    if not o.aplicar:
        print("No se cambió nada. Para reescribir, repita con --aplicar.")
    return 1 if fallas else 0


if __name__ == "__main__":
    sys.exit(main())
