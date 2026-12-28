#!/usr/bin/env bash
# Prueba completa en un entorno Docker aparte (proyecto soc-prueba, puerto 8099). No toca la plataforma local.
#   bash pruebas/correr.sh            instala una copia limpia, corre todo y la elimina
#   bash pruebas/correr.sh --dejar    la deja encendida en http://127.0.0.1:8099 para verla
set -u
# Necesita los insumos reales fuera del repositorio: bitácora, CSV y control.json (carpeta superior o SOC_INSUMOS).
P=$(cd "$(dirname "$0")" && pwd); C=$(dirname "$P"); R=${SOC_INSUMOS:-$(dirname "$C")}; PUERTO=8099
XLSX=$(ls "$R"/BITACORA*.xlsx 2>/dev/null | head -1)
[ -n "$XLSX" ] && [ -f "$R/control.json" ] || { echo "Faltan la bitácora o control.json en $R (o defina SOC_INSUMOS)"; exit 1; }
if [ -n "$(docker ps -aq --filter name=soc-prueba-)" ]; then echo "Ya existe soc-prueba. Elimínelo con: docker compose -p soc-prueba down -v"; exit 1; fi
T=$(cygpath -u "${TEMP:-/tmp}" 2>/dev/null || echo "${TMPDIR:-/tmp}"); D=$(mktemp -d "$T/soc_prueba_XXXXXX")
limpiar() {
  if [ "${1:-}" = "--dejar" ]; then echo "Queda en http://127.0.0.1:$PUERTO (copia en $D)"; return; fi
  docker rm -f soc-prueba-sim >/dev/null 2>&1
  docker compose -p soc-prueba down -v >/dev/null 2>&1
  case "$D" in */soc_prueba_??????) rm -rf "$D";; esac
}
trap 'limpiar "${DEJAR:-}"' EXIT
DEJAR=${1:-}

mkdir "$D/plataforma-soc"; tar --exclude='./.env' --exclude='./.git' --exclude='./pruebas' --exclude='__pycache__' --exclude='node_modules' -C "$C" -cf - . | tar xf - -C "$D/plataforma-soc"
cp "$XLSX" "$D/b.xlsx"; mkdir -p "$D/sal" "$D/plataforma-soc/datos/sharepoint"; [ ! -f "$R/clientes.json" ] || cp "$R/clientes.json" "$D/plataforma-soc/datos/"
cd "$D/plataforma-soc" || exit 1
sed -i 's/^name: plataforma-soc/name: soc-prueba/' docker-compose.yml
sed -i 's/plataforma-soc_pgdata/soc-prueba_pgdata/; s/\^plataforma-soc-web/^soc-prueba-web/' instalar.sh
free() { printf 'Mem: 8000 1 1 1 1 5000\n'; }; ss() { :; }; hostname() { echo 127.0.0.1; }; export -f free ss hostname
echo "== Instalación limpia"
WEB_PORT=$PUERTO bash instalar.sh > "$D/instalar.log" 2>&1 || { grep -E '\[X\]|rror' "$D/instalar.log" | tail; echo "FALLÓ la instalación"; exit 1; }
grep -E 'Esquema|correcta' "$D/instalar.log"

# rutas en formato de Windows para node
w() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
E=$(w "$D/plataforma-soc/.env"); FALLOS=0; export SOC_CONTROL; SOC_CONTROL=$(w "$R/control.json")
prueba() { # nombre, argumentos…
  echo "== $1"; local s; s=$(node "$(w "$P")/$1.mjs" "$PUERTO" "$E" "${@:2}" 2>&1); echo "$s" | grep -E '\[X\]|FALLOS|TODO BIEN|totales|rror' | cut -c1-300
  echo "$s" | grep -q 'TODO BIEN' || FALLOS=$((FALLOS + 1))
}
prueba e2e "$(w "$D/b.xlsx")" "$(w "$R")"          # importación e informes: va primero, exige base vacía
prueba e2e_pres "$(w "$P")" "$(w "$D/sal")"        # logos, boletines y presentación
prueba e2e_anular "$(w "$D/b.xlsx")"
prueba e2e_baja
prueba e2e_adj "$(w "$P")" "$(w "$D/sal")"
prueba e2e_estado "$(w "$P")"
prueba e2e_roles
prueba e2e_calidad "$(w "$D/b.xlsx")"            # evaluación de los casos del N1: quién la ve y resultados por analista
prueba e2e_contratos                             # contrato del cliente: fechas, PMO y documentos
prueba e2e_correo "$(w "$D/sal")"
prueba e2e_gerencial "$(w "$D/plataforma-soc/frontend/src/gerencial/calculo.js")"   # presentación para la jefatura: permisos y cifras iguales al tablero
# simuladores de GLPI, FortiSIEM y correo en la red de la copia; no salen a Internet
docker run -d --rm --name soc-prueba-sim --network soc-prueba_default --network-alias sim -v "$(w "$P/simuladores.py"):/s.py:ro" -v "$(w "$D/plataforma-soc/datos/sharepoint"):/sp:ro" soc-prueba-api python -u //s.py >/dev/null && sleep 3
MSYS_NO_PATHCONV=1 prueba e2e_config
MSYS_NO_PATHCONV=1 prueba e2e_alertas            # bandeja de alertas de GLPI: después de e2e_config
MSYS_NO_PATHCONV=1 prueba e2e_glpi_evidencias "$(w "$P")"   # evidencias con descripción y estado del ticket: después de e2e_alertas
MSYS_NO_PATHCONV=1 prueba e2e_escalamientos      # escalamientos: enlace con la alerta e ida y vuelta con GLPI: después de e2e_alertas
MSYS_NO_PATHCONV=1 prueba e2e_escal_respuesta    # archivos, reapertura y respuesta al cliente del escalamiento
MSYS_NO_PATHCONV=1 prueba e2e_escal_novedades    # avisos a quien escaló: lo que hizo el N2 y no ha leído
MSYS_NO_PATHCONV=1 prueba e2e_escal_niveles      # matriz de niveles: N1, N2, N3, Especialistas y Fábrica
MSYS_NO_PATHCONV=1 prueba e2e_escal_solicitudes  # lo que se escala sin una alerta reportada
MSYS_NO_PATHCONV=1 prueba e2e_sharepoint "$(w "$D/plataforma-soc/datos/sharepoint")" "$(w "$R")"   # anexos desde SharePoint (carpeta y Graph)
MSYS_NO_PATHCONV=1 prueba e2e_sp_envio "$(w "$D/plataforma-soc/datos/sharepoint")"   # envío de los anexos a SharePoint: después de e2e_sharepoint
MSYS_NO_PATHCONV=1 prueba e2e_bitacora "$(w "$D/plataforma-soc/datos/sharepoint")"   # bitácora Excel de respaldo: formato, importación y envío
MSYS_NO_PATHCONV=1 prueba e2e_pantallas          # pantallas del SOC: enlace, modo visitas y cifras; después de e2e_alertas
prueba e2e_zabbix                                # Zabbix por API (simulador), VPN y anexo Excel del informe
prueba e2e_pantallas_zabbix                      # portales web y equipos NOC en las pantallas: después de e2e_zabbix
prueba e2e_anexos_fsm                            # disponibilidad del SIEM (fuentes) y EPS del periodo en una columna
prueba e2e_wazuh                                 # fuente de los anexos por cliente y tablas de Wazuh
prueba e2e_ia                                    # asistente de IA con el simulador de Gemini
MSYS_NO_PATHCONV=1 prueba e2e_glpi_entidades     # script que crea en GLPI una entidad por cliente
prueba e2e_glpi_masivo                           # enviar a GLPI todos los casos sin ticket (solo el administrador)
prueba e2e_seguridad                             # límite de ingreso, cabeceras y API sin root: va al final (bloquea la IP)
docker restart soc-prueba-api-1 >/dev/null        # borra los bloqueos de ingreso en memoria
echo; if [ "$FALLOS" = 0 ]; then echo "PRUEBAS CORRECTAS"; else echo "PRUEBAS CON FALLOS: $FALLOS"; exit 1; fi
