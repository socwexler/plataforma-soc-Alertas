# Plataforma SOC/NOC de Wexler: guía de desarrollo

Reemplaza la bitácora Excel del SOC/NOC: casos de los N1, base de conocimiento, correo al cliente, tablero e informes mensuales. Uso y operación: `README.md`. Todo en **español** (interfaz, código, comentarios, mensajes).

## Stack
Docker Compose: `db` (PostgreSQL 16), `api` (FastAPI, SQLAlchemy 2, Alembic, Python 3.12), `web` (React 18 + Vite + nginx), `convertidor` (Gotenberg 8: Word→PDF y HTML→PDF). Sin más dependencias si se puede evitar.

## Dónde está cada cosa
- `backend/app/models.py`, `schemas.py`, `security.py` (permisos por rol: `PERMISOS`, `tiene`, `requiere`), `config.py` (variables del `.env`).
- `routers/`: `casos`, `casos_uso` (base de conocimiento), `clientes`, `usuarios`, `informes`, `tablero`, `importaciones`, `glpi_api`, `auth`.
- `importacion.py` (bitácora Excel; `Cronologia` deduce fechas que cruzan la medianoche), `correo.py` + `notificacion.py` (borrador `.eml` y plantilla de alerta), `adjuntos.py` e `imagenes.py` (validación de archivos), `auditoria.py` (registro de cambios), `glpi.py` (y `scripts/glpi_entidades.py`: crea una entidad de GLPI por cliente, a mano), `configuracion.py` (parámetros de pantalla sobre `settings`, cifrado y destinos permitidos), `avisos.py` (cola y envío SMTP interno), `sharepoint.py` (anexos del informe desde SharePoint, solo lectura: carpeta montada en `/sharepoint` o Microsoft Graph; `GET/POST /informes/{id}/sharepoint`; guía de pasos `components/PasosSharePoint.jsx` con `GET /config/sharepoint/estado`), contrato del cliente en `routers/clientes.py` (`/clientes/{id}/contrato`, tabla `documentos_contrato`, pantalla `components/Contrato.jsx`), `alertas.py` + `routers/alertas.py` (Alertas por tratar: tickets que el SIEM crea en GLPI; búsqueda periódica, tomar/liberar y `casos.crear(alerta_id)`). `routers/externo.py`: consulta de solo lectura con clave.
- `sla.py`: SLA de notificación por criticidad (`settings.sla_objetivos`; `dentro()` y `fuera()` para las consultas). Toda cifra de SLA sale de ahí. Un caso sin criticidad usa el de Media. `GET /tablero/sla` + `pages/Sla.jsx`: detalle por analista.
- `informes/`: `anexos` (CSV/Excel de FortiSIEM; el tipo sale de los encabezados: `_detectar`. `eps_actual` = exporte de una columna con el promedio del periodo, va a `eps_promedio` y no al histórico; fuentes también en el formato de disponibilidad del SIEM), `metricas`, `textos`, `contenido`, `word` (python-docx sobre la plantilla corporativa), `presentacion_html` + `plantillas/presentacion.{html,css,js}`, `mapa` (coordenadas de países), `convertidor`.
- `frontend/src`: `pages/`, `components/` (`Ui`, `Adjuntos`, `Imagen`, `Layout`, `Isotipo`, `Avatar`: avatar de Wexler; cada pose tiene un solo uso, listado en el archivo; imágenes WebP en `assets/avatar`), `auth.jsx` (`puede("permiso")`), `util.js`, `tema.js` (modo día/noche: `data-tema` en `<html>`, guardado en el navegador; `index.html` lo aplica antes de pintar), `styles.css` (diseño de CYWEX: todos los colores son variables de `:root` y `[data-tema="oscuro"]`; no escribir colores fijos en las páginas), `login.css` (ingreso, mismo diseño de CYWEX; «Recordar mi usuario» guarda solo el nombre en el navegador).
- Esquema: `backend/migraciones/versions` (última **0017**). La API aplica sola las migraciones al iniciar. Al crear una, subir también el número que espera `instalar.sh`.

## Reglas que no se deben romper
- **Toda cifra de casos filtra por `VIGENTE`** (`models.py`): los anulados no cuentan en inicio, tablero ni informes.
- **Todo se cuenta por `fecha_bitacora`** (columna «Fecha» de la bitácora o día del reporte), no por `fecha_evento`.
- **Totales de control** con la bitácora real: `control.json` (local). Informe, lista de casos y tablero deben coincidir.
- El día de corte varía por cliente (`dia_corte`; 1 = mes calendario).
- **Los casos no se eliminan: se anulan** (N2 o superior, con motivo, restaurables) y el número WX no se reutiliza. Usuarios, clientes y casos de uso solo se eliminan si no tienen historial; si lo tienen, se deshabilitan.
- **Los informes FINAL están congelados** (`metricas`): nada los debe cambiar.
- **El correo de alerta nunca se envía**: se descarga un `.eml` (`X-Unsent: 1`). El envío del informe por correo (Fase 4) sería una excepción que el usuario aún no ha definido: preguntar antes de implementarlo. Los destinatarios salen solo del cliente y de sus dominios; es el control para no equivocarse de cliente.
- **Evidencias del cambio de estado** (`Adjunto.tipo = GESTION`, `POST /casos/{id}/estado`): internas, nunca van en el correo (lo impide también la base). Cualquier rol menos CISO, en cualquier caso vigente (decisión del usuario); lo demás de un caso ajeno sigue vedado al N1.
- **La hora de reporte la pone el servidor al crear** (`casos.crear` ignora la que llegue); al editar solo la corrige un revisor y queda en el seguimiento. En pantalla todo va en hora de Colombia (`util.js`: `ZONA`, `aInputLocal`/`deInputLocal` con −05:00, `isoCol` para fechas de filtros).
- **Alertas por tratar** (decisión del usuario, 2026-11-26): toda alerta que el SIEM manda a GLPI se reporta al cliente, sin descarte. Al reportarla el caso lleva **el mismo ticket** (nunca se crea otro) y su ticket no se cambia. Los tickets que ya tienen caso no se traen. El flujo manual (N1 crea caso y ticket) se mantiene para clientes sin afinar. El contenido del ticket se guarda como texto, sin HTML.
- **SharePoint es solo lectura**: nunca escribir ni borrar allí. Solo se descargan archivos que estén en la carpeta del cliente (por nombre exacto del listado) y cada uno debe tener las columnas de su carpeta. La descarga de Graph va sin el token y solo sigue páginas del mismo servidor.
- **Contrato y datos del cliente** (decisiones del usuario, 2026-11-30 y 2026-12-01): el contrato lo ven N2, N3, Líder, Admin y CISO (`contratos.ver`). N2, N3, Líder y Admin (`clientes.editar`) editan el cliente, sus correos, el logo y el contrato; crear, habilitar/deshabilitar, eliminar y cambiar `codigo`, `activo`, `glpi_entidad_id` y `sharepoint_carpeta` siguen en `clientes.admin` (`_SOLO_ADMIN` en `routers/clientes.py`: si el N2 no los envía se conservan; si envía otro valor, 403). La lista de clientes solo trae el resumen a quien tiene `contratos.ver`. Aviso solo en pantalla (`contrato_aviso_dias`), sin correos.
- **GLPI y el estado del caso** (decisión del usuario, 2026-12-01): SIN_RETRO → «En curso (asignado)» (2) y CON_RETRO → «Aprobación» (10), configurables (`glpi_estado_sin_retro`, `glpi_estado_con_retro`; 0 = no cambiar); `glpi.llevar_estado` comprueba el estado con que quedó y nunca reabre un ticket resuelto o cerrado. **10 es mayor que 5 pero sigue abierto**: para «resuelto o cerrado» usar `glpi.RESUELTOS` (5, 6), nunca `< 5`. Las evidencias (`EVIDENCIA` e `incluir`) van como documentos del ticket (`Adjunto.glpi_documento_id`) y en su plantilla con `src_documento` (ruta relativa, como las pega GLPI); los adjuntos y las de gestión no van. La descripción de la evidencia (`Adjunto.descripcion`) sale bajo la imagen en la plantilla, el correo y GLPI. El formulario crea el ticket después de subir los archivos.
- La importación «Reemplazar» se bloquea si hay casos importados con archivos o anulados.
- Los permisos se validan en el servidor; el menú solo los refleja. Siempre queda un administrador; el del `.env` solo se crea si no existe ninguno.
- Los archivos se validan por contenido, no por extensión. Sin HTML, SVG, macros ni ejecutables. No hay antivirus.
- Nunca escribir claves en el código, los registros ni la auditoría. Las de la pantalla van cifradas y la API nunca las devuelve; al cambiar el servidor de una conexión se exige escribirlas otra vez.
- **Los avisos internos (`avisos.py`) solo van al dominio propio** y sin el detalle del caso; nunca a clientes.
- `PUBLICOS` en `correo.py` prohíbe dominios generales (`gov.co`, `com.co`…): no quitarlos, es parte del control para no equivocarse de cliente (confirmado por el usuario el 2026-11-24).
- Leer siempre `settings.x` al usarlo, no guardarlo en variables de módulo: puede cambiar desde la pantalla.

## Roles
N1 crea y ve todos los casos (edita los suyos). N2 y N3 revisan después (no bloquea ni cambia el SLA), hoy con permisos idénticos por decisión del usuario. Líder SOC administra, sin tocar administradores. N2 y N3 también editan clientes y su contrato. CISO solo consulta (sin base de conocimiento; ve el contrato de los clientes). Admin todo.

## Presentaciones
Dos estilos con el mismo motor (`presentacion.js`): **interactiva** (`presentacion.html/css`, oscura) y **ejecutiva** (`ejecutiva.html/css` sobre la anterior, clara, para enviar en PDF; contenido extra en `ejecutivo.py` y `metricas._detalle`, que se congela con el informe final). Las dos tienen botón de modo día/noche (tecla T): `body.claro` en `presentacion.css` y `body.oscuro` en `ejecutiva.css`; el PDF sale en el modo que se ve en pantalla (`tema` en `presentacion.pdf`). La plantilla del correo (`.vista-correo`) se ve siempre sobre blanco. La ejecutiva no lleva panel lateral oscuro (decisión del usuario, 2026-11-24). Los tiempos y el SLA van ocultos en la ejecutiva, el Word y su PDF por decisión del usuario (`mostrar_tiempos`, que se congela en `metricas` con el informe final). En el PDF no usar degradados en el texto (dejan líneas). HTML único de 1920×1080 con fuentes, fotos e imágenes incrustadas, mismo estilo que la presentación de vulnerabilidades de Wexler. `pdf=True` pone la clase `pdf` (todo en estado final) y `window.__listo` avisa que se puede imprimir. El fondo del mapa se carga de Internet (NASA GIBS); **debe funcionar sin conexión**, también el PDF. El logo y las imágenes de boletines no salen en el Word. El avatar de Wexler no va en las presentaciones ni en el Word (decisión del usuario, 2026-12-02).

## Detalles que ya costaron tiempo
- **CSP** (`frontend/nginx.conf`, `cabeceras.conf`): la aplicación solo admite scripts propios; nada de `<script>` en línea en `index.html` ni `eval`. La presentación va en un iframe `srcdoc`, que **hereda la CSP de la página**: por eso su ruta tiene una CSP mínima y siempre se abre en pestaña nueva (y «Volver» recarga). En nginx, una `location` con `add_header` no hereda los del `server`: incluir `cabeceras.conf` en cada una.
- Ingreso: límite de intentos fallidos en `routers/auth.py` (memoria del proceso; la API corre con un solo proceso). `e2e_seguridad` bloquea la IP de las pruebas: va al final y `correr.sh` reinicia la API después.
- La API corre como usuario 10001 sin root: solo puede escribir en `/tmp`.
- `deferred` en columnas: usar `mapped_column(..., deferred=True)`; si no, se pierde el NOT NULL. Comprobar siempre `alembic check`.
- Al limpiar un `<input type=file>` la lista de archivos queda vacía: copiarla antes.
- Las rutas fijas de un router van antes de `/{id}` si comparten método.
- `.env` con un valor vacío se ignora: para desactivar el mapa es `MAPA_BASE=no`.
- Medir textos con las animaciones desactivadas (`#stage.midiendo`), porque el desplazamiento altera el alto.

## Repositorio
- Nada de datos de clientes, cifras reales, direcciones internas ni claves en el código, la documentación o las pruebas: van en archivos locales (`control.json`, `clientes.json` en `/datos`, el `CLAUDE.md` de la carpeta superior).
- Pruebas: `bash pruebas/correr.sh` antes de cada commit con cambios de código. FortiSIEM, SMTP y GLPI solo se han probado con simuladores (`pruebas/simuladores.py`).
- El estado, los pendientes y los entornos están en el `CLAUDE.md` local de la carpeta superior.
