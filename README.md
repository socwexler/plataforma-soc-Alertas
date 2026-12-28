# Plataforma SOC/NOC – Wexler

Reemplaza la bitácora en Excel por una aplicación web con base de datos.

**Fase 1:**
- Registro de casos por los analistas N1, con numeración automática WX/WXNOC.
- Base de conocimiento de casos de uso.
- Notificación al cliente lista para copiar en el correo.
- Seguimiento de cada caso con historial.
- Administración de clientes y usuarios.
- Importación de la bitácora Excel desde la aplicación.

**Fase 2:**
- Tickets en GLPI 10 u 11: se crean al registrar el caso con sus evidencias, con reintento, seguimientos, estado según la retroalimentación, solución al cerrar y sincronización del estado.
- **Alertas por tratar:** los tickets que el SIEM crea en GLPI por correo llegan a una bandeja; al reportarlos se crea el caso con el mismo ticket.
- **Escalamientos por niveles:** N1, N2, N3, Especialistas y Fábrica se pasan una alerta reportada, ligada a su número y a su cliente, u otra solicitud, desde la plataforma o desde GLPI.
- Tablero: casos por analista, criticidad por día, estados, tiempos de reporte y SLA, carga por hora, alertas y clientes.
- **Pantallas del SOC:** vistas en movimiento para los televisores, con un enlace de solo lectura por pantalla y modo visitas.
- Migraciones de esquema con Alembic: las actualizaciones no borran datos.

**Fase 3 (esta versión):**
- Informe mensual por cliente, calculado desde la bitácora y los anexos de su SIEM (FortiSIEM o Wazuh).
- **Informe ejecutivo en Word** sobre la plantilla corporativa *Plantilla Informes Técnicos y Ejecutivo 2026 - SOC para cliente*.
- **El mismo informe en PDF**, con idéntico formato.
- **Presentación en HTML/CSS** con la identidad Wexler: modo presentación y exportación a PDF.

| Fase | Contenido |
|------|-----------|
| 4 | API de FortiSIEM (anexos automáticos), Directorio Activo (LDAP), envío del informe por correo |

## Arquitectura

```
navegador ──► web (nginx + React) ──/api──► api (FastAPI, Python) ──► db (PostgreSQL 16)
                                               └──► convertidor (Gotenberg: LibreOffice + Chromium)
```

El `convertidor` es [Gotenberg](https://gotenberg.dev) con las fuentes de la plantilla (Lato y Montserrat, licencia OFL, en `convertidor/fuentes`). Convierte el Word a PDF y la presentación HTML a PDF. Solo es accesible desde la red interna de Docker.

Todo corre con Docker Compose. Solo se publica el puerto de `web` (8080 por defecto); la base de datos y la API quedan en la red interna de Docker.

Protecciones de la instalación:
- **Intentos de ingreso:** tras 5 intentos fallidos de un usuario desde la misma IP, ese usuario queda bloqueado 15 minutos en esa IP; una IP con 50 fallos en total también se bloquea. Los ingresos correctos no cuentan, y un ingreso correcto reinicia el conteo del usuario. Se ajusta con `LOGIN_FALLOS_MAX` y `LOGIN_BLOQUEO_MINUTOS` en el `.env` (0 lo desactiva). El conteo está en memoria: reiniciar la API lo borra.
- **Cabeceras de nginx** (`frontend/nginx.conf` y `cabeceras.conf`): política de contenido (CSP) que solo admite scripts propios, más `X-Frame-Options`, `nosniff` y `Referrer-Policy`, sin mostrar la versión de nginx. La presentación (`/informes/{id}/presentacion`, que se abre en pestaña nueva) lleva una CSP mínima porque usa scripts y estilos en línea y el mapa de Internet. Por eso el modo día/noche inicial está en `public/tema-inicial.js` y no en línea.
- **La API corre sin privilegios** (usuario 10001). Solo escribe en `/tmp`; `instalar.sh` da a ese grupo lectura de `datos/` cuando se ejecuta como root.

## Instalación en el servidor Linux

1. Instale Docker Engine y el plugin de Compose.
2. Copie la carpeta `plataforma-soc` al servidor.
3. Cree la configuración a partir del ejemplo y edítela. Use claves largas y aleatorias para `POSTGRES_PASSWORD`, `JWT_SECRET` y `ADMIN_PASSWORD`; para generar una puede usar `openssl rand -base64 32`.
   ```bash
   cp .env.example .env
   nano .env
   ```
4. Levante los servicios:
   ```bash
   docker compose up -d --build
   ```
5. Entre a `http://<servidor>:8080` con el usuario `ADMIN_USUARIO` y la clave `ADMIN_PASSWORD`. Para publicar la aplicación con HTTPS, póngala detrás del proxy inverso corporativo.

## Correo de alerta al cliente

Nadie escribe destinatarios al enviar: salen del cliente del caso.

- **Configuración:** *Clientes → abrir el cliente → Correos de las alertas* (N2, N3, Líder SOC y Administrador). Se definen los dominios del cliente y las listas Para y CC; se puede pegar la lista de Outlook. Queda quién y cuándo las modificó.
- **Validaciones al guardar y al generar:** solo direcciones de los dominios del cliente o del dominio propio; un dominio no puede pertenecer a dos clientes; no se aceptan dominios públicos (gmail.com…).
- **Uso:** en el caso, pestaña *Correo al cliente* → *Generar borrador de Outlook*. Descarga un `.eml` con destinatarios, asunto `WX…_CLIENTE_Alerta` y la plantilla. **No envía nada:** el analista lo abre en Outlook, revisa destinatarios y archivos, y lo envía. El borrador queda en el seguimiento del caso.
- **Bloquea** si el cliente no tiene destinatarios, está inactivo o hay direcciones fuera de sus dominios. **Pide confirmar** si el contenido menciona el dominio de otro cliente, faltan textos, el caso está devuelto o ya se generó un borrador.
- Copia fija, copia oculta, plazo y marca TLP: variables `CORREO_*` del `.env`.
- Imágenes: `backend/app/recursos_correo` (`banner.png`, `logo.png`).

## Avatar de Wexler

Decoración con el avatar de la marca (imágenes WebP livianas, sin cargar nada de Internet). Cada pose dice siempre lo mismo:

| Dónde | Pose |
|---|---|
| Ingreso | Al lado del formulario, flotando y siguiendo el ratón. Señala el formulario; se voltea mientras se escribe la contraseña; trabaja mientras valida y cruza los brazos si hay un error. El 20 de julio y el 7 de agosto saluda con la bandera de Colombia (también en Inicio). Se oculta en pantallas angostas |
| Inicio | La cabeza junto al saludo «Hola, …» |
| Sin alertas por tratar, sin casos por revisar, ningún caso fuera del SLA | Pulgar arriba: «Todo al día» |
| Búsquedas sin resultados | Señalando: «Pruebe con otros filtros» |
| Aún no hay informes | Trabajando |
| Caso registrado / informe marcado como final | Victoria / con el escudo |
| Página que no existe o sin acceso, acción sin permiso | De espaldas / brazos cruzados |
| Falla de GLPI en el caso | Con el celular |

No sale en las presentaciones, el Word ni el correo al cliente. Las imágenes son decorativas: los lectores de pantalla las omiten. En modo noche llevan un halo claro.

## Evidencias y adjuntos

- **Evidencia:** imagen PNG o JPG; sale dentro del recuadro *Evidencias* de la plantilla: en la pestaña *Notificación* (y al copiarla) y en el borrador de Outlook. Se puede pegar un recorte con Ctrl+V. Se guarda sin metadatos (autor, equipo, ubicación). Cada evidencia admite una **descripción** (hasta 300 caracteres: qué muestra la imagen), que sale debajo de ella en la plantilla, el correo y GLPI; se escribe antes de cargarla y se puede corregir después.
- **Cambio de estado:** al marcar un estado (o con *Agregar evidencia*) se puede escribir un detalle y cargar el soporte: correo (`.msg`, `.eml`), imagen o documento. Lo hacen todos los roles menos el CISO, en cualquier caso vigente aunque no sea propio. Queda en el seguimiento con el nombre de quien lo hizo; es interno: no va en la plantilla ni en el correo, y no devuelve el caso a revisión. Los correos que traen ejecutables, HTML o macros se rechazan. Para guardar un correo en Outlook: *Archivo → Guardar como*.
- **Adjunto:** pdf, docx, xlsx, pptx, csv, txt, log, json, zip, png, jpg; va pegado al correo.
- *En el correo* decide si el archivo se envía al cliente; desmarcado queda solo en el caso.
- **Quién:** los ven y descargan todos los roles; los agrega o quita quien puede editar el caso (los del cambio de estado los agrega cualquier analista). Todo queda en el seguimiento. Si un N1 cambia archivos de un caso revisado, vuelve a *Por revisar*.
- **Se rechazan** ejecutables, macros, HTML, SVG, zip con ejecutables y archivos cuyo contenido no corresponde a su extensión. **No hay antivirus:** no suba muestras de malware.
- **Límites** (`.env`): `ADJUNTO_MAX_MB` por archivo (15), `CORREO_MAX_MB` por correo (15; lo bloquea), `ADJUNTOS_CASO_MAX_MB` por caso (60).
- **Avisa** si el nombre o el texto de un archivo menciona a otro cliente. Solo lee el texto de csv, txt, log y json; no revisa PDF, Word, Excel, zip ni imágenes.
- Se guardan en la base de datos: entran en el respaldo y lo hacen crecer. A GLPI solo van las **evidencias** marcadas *En el correo* (ver *Integración con GLPI*); los adjuntos y los soportes del cambio de estado no.
- La importación *Reemplazar* se bloquea si hay casos importados con archivos.

## Integración con GLPI (10 u 11, API «Legacy REST»)

GLPI se usa para que el cliente tenga un número de ticket y para hacerle seguimiento; el detalle del caso vive en la plataforma.

### Configuración

1. **En GLPI** (*Setup → General → API*; en GLPI 11, la sección *Legacy API*):
   - Habilite la API REST (*Enable Legacy REST API*) y el inicio de sesión con token externo.
   - Cree un *cliente de API* limitado a la IP de la plataforma; su *Application token* es el App-Token.
   - Cree un usuario de servicio con perfil de técnico (crear, ver y actualizar tickets; seguimientos y soluciones) en las entidades de los clientes, con recursividad, y póngalo como perfil predeterminado.
   - En su ficha (*Passwords and access keys → API token*), genere el token.
2. **En la plataforma, *Configuración → GLPI*** (Líder o Administrador): URL de la API (termina en `/apirest.php`; en GLPI 11 también sirve `/api.php/v1`, y entonces llene *URL web para abrir un ticket*), los dos tokens y **Probar GLPI**. También se pueden poner en `.env` (`GLPI_URL`, `GLPI_APP_TOKEN`, `GLPI_USER_TOKEN`); lo de la pantalla tiene prioridad.
3. **Una entidad de GLPI por cliente**, con su ID en *Clientes → abrir el cliente → Conexiones → ID de entidad en GLPI*. Si aún no existen, el script `glpi_entidades` las crea con el nombre de cada cliente activo y anota el ID (las claves se escriben en la terminal y no se guardan; necesita el token de API de un usuario que pueda crear entidades, no el del usuario de servicio):

   ```bash
   docker compose exec api python -m scripts.glpi_entidades             # solo muestra qué haría
   docker compose exec api python -m scripts.glpi_entidades --aplicar   # crea y asigna
   ```

   Opciones: `--codigos ACIVIL,ANSV`, `--padre ID` (entidad madre; 0 = raíz), `--url`, `--sin-verificar`. No modifica ni borra entidades: si ya hay una con el nombre del cliente bajo la misma madre, la usa, y no cambia un ID ya asignado. Cada asignación queda en la auditoría.

### Funcionamiento

| Momento | Qué pasa en GLPI |
|---|---|
| Al guardar un caso nuevo (casilla *Crear ticket en GLPI*) | Primero se cargan los archivos y luego se crea el ticket en la entidad del cliente. El título es `[WX…] CLIENTE - Alerta - Criticidad` y el contenido es la notificación del caso. La urgencia y el impacto salen de la criticidad (Crítica 5, Alta 4, Media 3, Baja 2). |
| Evidencias | Cada evidencia se sube como **documento del ticket** (con la descripción como nombre) y se muestra en el recuadro *Evidencias* de la descripción del ticket, como si se hubiera pegado en GLPI. Las que se agregan con el ticket ya creado van como documento y en un seguimiento con su descripción. Corregir la descripción después no la cambia en GLPI. |
| El caso pasa a **Sin retroalimentación** o **Con retroalimentación** (también al crear el ticket o al reportar una alerta) | El ticket pasa a **En curso (asignado)** o a **Aprobación**, respectivamente (*Configuración → GLPI*; «No cambiar» lo desactiva). Un ticket resuelto o cerrado no se reabre. Si GLPI no acepta el estado (por las transiciones permitidas del perfil), el caso cambia igual y el aviso queda en el detalle. |
| Si GLPI falla o el cliente no tiene entidad | El caso **se guarda igual**. El error se muestra en el detalle con el botón **Reintentar crear ticket**. Si el ticket alcanzó a crearse y falla un paso posterior (evidencias o estado), el caso conserva el número y muestra el aviso. |
| Comentario con *Publicar en GLPI* | Se agrega como seguimiento del ticket. |
| El caso pasa a **Cerrado** | Se registra la solución en el ticket, con las acciones del cliente (`GLPI_RESOLVER_AL_CERRAR`). |
| Cada `GLPI_SYNC_MINUTOS` | Se consulta el estado de los tickets abiertos de los últimos 90 días. Los cambios quedan en el historial del caso, y el estado se ve en la lista, el detalle y el tablero. |

### Enviar a GLPI los casos sin ticket (solo el administrador)

En **Casos → Enviar casos a GLPI** el administrador crea el ticket de todos los casos vigentes que no lo tienen, incluidos los importados de la bitácora. Nadie más ve el botón ni puede usarlo.

- **Alcance:** todos o un cliente, un rango de fechas y cuántos enviar. La ventana propone empezar con 5 para revisar en GLPI cómo quedan. Antes de enviar muestra cuántos casos hay, en qué estado, y los que no se pueden enviar porque su cliente no tiene entidad de GLPI. Los anulados nunca se envían.
- **Cada ticket** queda en la entidad del cliente, con la fecha del caso, sus evidencias y el estado que le corresponde: *En curso*, *Aprobación* o *Resuelto* (caso cerrado, con `GLPI_RESOLVER_AL_CERRAR`).
- **Correos:** por defecto se pide a GLPI que no mande sus notificaciones (`_disablenotif`); se pueden permitir con una casilla.
- **Avance:** corre en el servidor, de a un caso y del más antiguo al más reciente; se puede cerrar la ventana o detenerlo. Si se detiene, o si la API se reinicia, basta con volver a enviarlo: sigue con los que faltan. Si GLPI alcanzó a crear un ticket sin responder, en el siguiente intento se busca por el número del caso y no se duplica. Con 5 fallas seguidas se detiene solo.
- **Plantilla del ticket:** los casos NOC usan el formato de su bitácora, que no tiene técnica, táctica, resumen, geolocalización, fuente ni log; esos recuadros salen solo si el caso los trae. En GLPI tampoco van los recuadros grandes sin contenido (log, evidencias).
- **Corregir la plantilla de tickets ya enviados:** `docker compose exec api python -m scripts.glpi_plantilla WXNOC1 WXNOC2` muestra qué haría y con `--aplicar` reescribe su descripción en GLPI, sin correos. Solo toca tickets creados por la plataforma; si alguien editó la descripción en GLPI, ese cambio se pierde.
- Los tickets no se pueden borrar desde la plataforma. El inicio y el final quedan en el registro de cambios.

### Alertas por tratar (tickets que crea el SIEM)

El SIEM envía un correo al buzón de GLPI y GLPI crea el ticket. **Toda alerta que llega así se reporta al cliente.** La plataforma la trae a la bandeja **Alertas por tratar** y el analista la reporta desde allí. El flujo manual sigue igual: el N1 registra el caso en *Nuevo caso* y, si quiere, crea el ticket. Sirve para los clientes que aún no están afinados en el SIEM.

| Estado | Qué significa |
|---|---|
| **Por reportar** | Llegó a GLPI y nadie la ha tomado. El menú muestra cuántas hay. |
| **En gestión** | Un analista la tomó; los demás ven su nombre. Solo quien la tomó o un revisor (N2 o superior) pueden reportarla o liberarla. |
| **Reportada** | Tiene su caso WX con **el mismo ticket**: no se crea otro. El caso sigue su ciclo normal: correo, escalamiento, cierre y solución en GLPI. |
| **Cerrada en GLPI** | La cerraron en GLPI sin caso; sale de la bandeja. |

- **Cómo se reconocen:** en *Configuración → GLPI*, active *Traer las alertas del SIEM* e indique al menos un criterio. Puede ser el ID del origen de la solicitud (p. ej. *Correo electrónico*), el ID de la categoría o un texto del título (p. ej. *FortiSIEM*). Se traen los tickets abiertos de los últimos `GLPI_ALERTAS_DIAS` días, cada `GLPI_ALERTAS_MINUTOS` minutos o con **Buscar ahora**. Los tickets que ya tienen caso, incluidos los que crea la propia plataforma, no se traen.
- **Cliente:** el que tiene en *Clientes* la misma entidad de GLPI. Si ninguno la tiene, la alerta aparece *Sin cliente* y el analista lo elige al reportar. Al asignar después la entidad, la bandeja se actualiza.
- **Al reportar:** se abre el formulario del caso con el cliente, el título, la criticidad (según la urgencia del ticket: 5 Crítica, 4 Alta, 3 Media, 1–2 Baja) y la hora de llegada a GLPI como hora del evento. El analista la puede corregir con la del SIEM. El contenido del correo del SIEM se ve como texto, sin HTML, con el botón *Usar como log del evento*. Si el título coincide con un caso de uso, se propone su plantilla. Al guardar, el ticket recibe un seguimiento con el número del caso.
- **SLA:** el de notificación por criticidad, desde la hora del evento hasta el reporte, igual que los demás casos. En la bandeja, el tiempo de espera se pone en rojo al superar el SLA. Si una alerta lo supera sin que nadie la tome, se envía un aviso interno (una vez; `aviso_alerta_sin_tomar`).
- Digitar en un caso manual el ticket de una alerta pendiente la deja reportada con ese caso. El ticket de un caso que vino de la bandeja no se cambia.

### Escalamientos por niveles

| Nivel | Quién es | Puede escalar a |
|---|---|---|
| **N1** | Primer contacto | N2, N3, Especialistas |
| **N2** | Diagnóstico avanzado | N1, N3, Especialistas |
| **N3** | Ingeniería e infraestructura | N1, N2, Especialistas |
| **Especialistas** | Consultores y expertos (rol *Especialista*) | N1, N2, N3, otro especialista y Fábrica |
| **Fábrica** | Fabricante o proveedor, externo y sin usuarios | A nadie: es la última instancia y solo recibe de Especialistas |

El nivel de cada persona es su rol. **Solo quien está en el nivel que tiene el escalamiento** lo toma, pide información, lo pasa o lo resuelve; los demás lo ven, comentan y adjuntan. El Líder y el Administrador actúan en cualquier nivel. Se puede dirigir a una persona, pero lo toma cualquiera de su nivel. El escalamiento conserva el mismo número en todo el recorrido, que se ve en el detalle.

**Fábrica:** el especialista escribe el fabricante y, si lo tiene, el número del caso con ellos. **La plataforma no les envía nada:** el caso se abre por el canal de siempre y un especialista registra aquí la respuesta, con lo que vuelve a Especialistas.

**De dónde sale un escalamiento**

- **De una alerta reportada:** desde el caso, con **Escalar**. Queda ligado a su número WX y a su cliente, y en su seguimiento.
- **De otra solicitud, sin alerta:** en *Escalamientos*, con **Escalar una solicitud**. Lleva tipo (solicitud del cliente, falla de una herramienta, ajuste o configuración, accesos y permisos, consulta técnica u otra), asunto y cliente; sin cliente es **interna**. Sigue la misma matriz, avisos y tiempos. Si tiene cliente, se le puede preparar la respuesta: el asunto del correo es el de la solicitud. El tipo y el cliente se corrigen mientras esté abierta (al cambiar de cliente se descarta la respuesta preparada), y si resulta ser de una alerta se enlaza con su número.

Lo que sigue aplica a los dos. Cada escalamiento (`ESC-0001`) queda ligado al número de la alerta (WX) y, por ella, al cliente. Es interno: no cuenta como caso ni sale en informes o presentaciones. Al cliente solo le llega la respuesta que se prepare para él (ver abajo).

| Estado en la plataforma | Estado del ticket en GLPI |
|---|---|
| **Pendiente:** nadie de ese nivel lo ha tomado | Nuevo, o En curso si se asigna a un grupo |
| **En atención:** alguien del nivel lo tomó | En curso (asignado) |
| **Falta información:** se le pidió a quien lo pasó; el nivel no cambia | En espera |
| **En la fábrica:** espera su respuesta | En espera |
| **Resuelto:** con la conclusión | Resuelto, con la conclusión como solución |

- **Desde la plataforma:** abra la alerta y use **Escalar**. Con la conexión activa se crea también el ticket en la entidad del cliente, con el título `Escalamiento N2 ESC-0001 [WX1234] COD - alerta` (`N1`, `N3` o `Especialista` según el nivel). Al pasar de nivel, el ticket cambia de grupo y el paso queda como seguimiento.
- **Desde GLPI:** cree el ticket en la entidad del cliente con el texto configurado y el número de la alerta en el título: `Escalamiento N2 [WX1234] asunto`, o con `Escalamiento N1`, `Escalamiento N3` o `Escalamiento Especialista` para esos niveles. La plataforma lo trae cada `GLPI_ESCAL_MINUTOS` minutos o con **Buscar en GLPI**.
- **Sin enlazar:** si el ticket no trae el número, trae varios, la alerta no existe o es de otro cliente, no se adivina: queda en esa pestaña con el motivo y se enlaza a mano, o se corrige el título en GLPI.
- **Solicitudes en GLPI:** el ticket va en la entidad del cliente, con el tipo en lugar del WX: `Escalamiento N2 ESC-0001 [Consulta técnica] COD - asunto`. Las internas solo crean ticket si hay una entidad aparte configurada; si no, quedan solo en la plataforma, para no mostrarlas en la entidad de un cliente. Un ticket creado en GLPI sin número de alerta queda en *Sin enlazar*: ábralo y use **Es otra solicitud**.
- **Ida y vuelta:** comentarios, técnico, estado y solución pasan en los dos sentidos. Un técnico de GLPI se reconoce como usuario de la plataforma si tiene el mismo nombre de usuario o el mismo nombre. GLPI asigna como técnico a quien crea el ticket; a esa persona no se la toma como quien lo atiende. Si en GLPI se asigna a alguien de otro nivel permitido, el escalamiento pasa a ese nivel; **cambiar solo el grupo en GLPI no lo mueve**.
- **Fallas:** si GLPI no responde, el escalamiento se guarda igual y se reintenta. Si alguien cierra el ticket en GLPI, el escalamiento queda resuelto; solo se reabre con el botón **Reabrir**.
- **Archivos y capturas:** se adjuntan o se pegan con Ctrl+V al escalar y en el detalle, con los mismos tipos y límites que la alerta, y también correos `.eml` y `.msg`. Con la conexión activa van como documentos del ticket. Los que alguien agregue directamente en GLPI no se traen.
- **Respuesta al cliente:** pestaña del escalamiento con un correo de solo texto, sin la plantilla de la alerta. Se propone con lo que pidió el cliente y la conclusión, y el analista lo edita. Lleva únicamente los archivos marcados **Para el cliente** (ninguno viene marcado). Se usa con *Copiar para correo*, *Copiar asunto*, *Copiar texto plano* o *Generar borrador de Outlook*. Los destinatarios salen del cliente, el asunto es el de la alerta con «RE:», y avisa si el texto menciona a otro cliente o datos internos (ESC, N2, SLA). **No se envía nada.** Queda en la conversación quién generó el borrador, para quién y con qué texto.
- **Reabrir:** si el cliente vuelve a responder, cualquier analista lo reabre con lo que dijo. Queda pendiente en el nivel que lo resolvió (si fue la fábrica, en Especialistas) con la nueva solicitud, y la conclusión y la respuesta anteriores se conservan en la conversación. Los tiempos cuentan desde la reapertura. El ticket de GLPI también se reabre; si GLPI no lo permite, se avisa.
- **Quién:** crean, comentan, responden y enlazan N1, N2, N3, Especialista, Líder y Administrador. Preparar la respuesta al cliente, reabrir y marcar archivos *Para el cliente* no son del Especialista. El CISO no los ve.
- **Mi bandeja:** lo que está en el nivel de la persona y lo que le pidieron a su nivel completar. El menú cuenta lo que está sin tomar en su nivel y lo suyo por responder o sin leer. Las cinco tarjetas de arriba muestran lo abierto en cada nivel y filtran la lista.
- **Avisos en pantalla:** quien participó en el escalamiento recibe un aviso, en menos de un minuto y en la sección donde esté, cuando alguien lo resuelve, lo pasa a otro nivel, le pide información, lo responde o lo comenta (aquí o en GLPI); también la persona a quien se le dirige. Queda **Nuevo** y en **Sin leer** hasta que esa persona lo abra; cerrar el aviso no lo marca como leído. No depende del correo.
- **Activarlo:** *Configuración → GLPI → Conectar los escalamientos con GLPI*. Se reconocen por el texto del título o por una categoría propia. Se puede indicar un grupo de GLPI por nivel (sin grupo, no se cambia) y una entidad aparte, si los clientes entran a GLPI y no deben verlos. Sin la conexión, los escalamientos funcionan solo en la plataforma.

### Pruebas sin GLPI real

`backend/scripts/glpi_simulado.py` imita la API de GLPI 10. Arranque el simulador dentro del contenedor de la API:

```bash
docker compose exec -d -e SIM_APP_TOKEN=app -e SIM_USER_TOKEN=user api uvicorn scripts.glpi_simulado:app --port 8099
```

En `.env`, apunte la integración al simulador:

```
GLPI_URL=http://127.0.0.1:8099/apirest.php
GLPI_APP_TOKEN=app
GLPI_USER_TOKEN=user
```

La entidad 999 simula un error de permisos.

## Asistente de IA (Gemini)

Propone; nunca guarda ni envía nada por su cuenta (0023). Se configura en *Configuración → Asistente de IA* (Líder y Administrador): activar, URL del servicio (API de Gemini o Vertex AI), modelo, clave de API (cifrada, solo la usa el servidor, nunca se devuelve ni se registra) y máximo de consultas por día. **Probar Gemini** hace una consulta mínima.

**Antes de activarlo:** enviar datos de un cliente a Google debe estar aprobado (Ley 1581 y contratos). Use un plan de pago de la API de Gemini o Vertex AI: en el gratuito, Google puede usar lo enviado para mejorar sus productos.

- **Por cliente:** ningún cliente queda habilitado; el Líder lo habilita en *Clientes → abrir el cliente → Conexiones → Asistente de IA*. Sin eso, no se envía nada.
- **Anonimizado:** antes de enviar se cambian por marcas las IP (v4 y v6, también escritas como `203.0.113[.]8`), correos, URL, dominios, usuarios (`Usuario: x`, `DOMINIO\usuario`), equipos (`Host: x`), MAC y el nombre, código, carpeta y grupo de Zabbix del cliente (`[IP_1]`, `[USUARIO_2]`, `[CLIENTE]`). La respuesta vuelve con los datos reales. Cada consulta muestra qué se ocultó. Es un filtro por patrones: un dato escrito de otra forma puede pasar.
- **Textos del informe** (sección 6 del editor, *Mejorar con IA*; N2 o superior): con las cifras ya calculadas y los borradores, propone una redacción para cada texto (sin objetivo ni alcance). Las cifras no las cambia la IA: si escribe una que no está en los datos, se avisa. *Usar este texto* lo pone en el editor; falta guardar. No funciona con el informe final.
- **Análisis del N1** (al registrar un caso o reportar una alerta, *Sugerir análisis*): con la alerta, el ticket del SIEM, el log, lo que lleva escrito el analista, el caso de uso de la base de conocimiento y los 5 casos anteriores del mismo cliente con esa alerta, propone criticidad, táctica MITRE, técnica, análisis (formato del SOC), resumen, acciones, la confianza y qué verificar. Cada campo se usa por separado. Una criticidad o táctica fuera del catálogo se descarta. Si se usó algo, el caso lo dice en su historial. Al elegir el caso de uso, su plantilla se carga sin preguntar (el análisis que ya escribió el analista se conserva; lo demás se recupera con *Deshacer*); para otro análisis está *Sugerir análisis*. El modelo por defecto es `gemini-3.5-flash-lite`: Google retira modelos, y si *Probar Gemini* dice que el modelo no existe, el mensaje trae el que Google recomienda. El nombre comercial («Gemini 3.6 Flash») se convierte en el identificador. Si Google está saturado (503) se reintenta dos veces (2 y 6 s); si sigue así, espere o cambie a otro modelo rápido, por ejemplo `gemini-3.1-flash-lite`.
- **Prompt injection:** el texto del SIEM puede traer instrucciones de un atacante. Va marcado como datos, la IA no tiene acceso a nada y su respuesta solo se muestra como sugerencia.
- **Medición** (*Configuración → Asistente de IA → Uso y aciertos*): consultas, errores, tokens, tiempo; textos del informe propuestos y usados; en los casos, cuántas veces la criticidad y la táctica guardadas coinciden con las sugeridas y cuánto se parece el texto guardado al propuesto. Cada consulta queda también en el registro de cambios.
- Probado con un simulador de Gemini (`pruebas/simuladores.py`), no con Gemini real.

## Hora de reporte al cliente

Es **automática**: la pone el servidor al guardar el caso, en hora de Colombia, y el analista no la escribe. La fecha de bitácora sale de esa hora. Al editar se conserva; solo un N2 o superior puede corregirla, y la corrección queda en el seguimiento con la hora anterior y la nueva. La hora del evento no puede ser posterior a la del reporte. Todas las fechas de la pantalla se muestran y se escriben en hora de Colombia, aunque el equipo tenga otra zona horaria. Los casos importados conservan las horas de la bitácora.

## Apariencia

Misma línea gráfica de las presentaciones del informe: menú lateral oscuro, rojo Wexler y las tipografías Sora y Aspekta. El modo día sigue la presentación ejecutiva y el modo noche la interactiva. El ingreso muestra las fotos de la presentación, que cambian cada 7 segundos con su leyenda. Cada usuario elige **modo día o noche** abajo en el menú; queda guardado en su navegador y, si no elige, se usa el del sistema. Las presentaciones también tienen su botón de modo (sol o luna, o la tecla **T**); la ejecutiva empieza en día y la interactiva en noche, y el PDF se descarga en el modo que se está viendo.

## Tablero

En el menú **Tablero** hay filtros de periodo (con accesos rápidos: hoy, 7 días, 30 días, este mes, mes anterior, 90 días), cliente, servicio y analista. Muestra:

- **Indicadores:**
  - Casos y su variación frente al periodo anterior.
  - Casos de criticidad alta o crítica.
  - Porcentaje con retroalimentación.
  - Tiempo mediano entre la alerta y el reporte.
  - Porcentaje dentro del SLA de su criticidad.
  - Tickets GLPI abiertos.
- **Casos por día y criticidad:** gráfico con detalle al pasar el mouse y vista de tabla.
- **Cumplimiento del SLA por criticidad:** objetivo, casos dentro y fuera, porcentaje y tiempo mediano. *Ver por analista* abre la sección SLA con los mismos filtros.

### SLA por analista

Menú **SLA por analista** (los mismos roles que el tablero). Con los filtros de periodo, cliente, servicio y analista muestra:

- Cumplimiento, casos fuera, tiempo mediano y el tiempo en que se reporta el 90 % de los casos.
- Por criticidad: objetivo, dentro, fuera, mediana, 90 % y máximo.
- Por analista: cumplimiento total y por criticidad, primero quien tiene más casos fuera. Al hacer clic se filtra todo a ese analista.
- Evolución por día (hasta 5 semanas) o por semana.
- Casos fuera del SLA, primero los que más se pasaron (hasta 100), con enlace al caso.

- **Tabla por analista:** casos, alta o crítica, con y sin retroalimentación, tiempo mediano, % SLA, tickets y último caso.
- **Distribuciones:**
  - Estado de los casos y de los tickets GLPI.
  - Tramos de tiempo de reporte.
  - Casos por hora del día, útil para dimensionar turnos 7x24.
  - Top 10 de alertas.
- **Tabla por cliente.**

Al hacer clic en un analista, estado, alerta o cliente se abre la lista de casos ya filtrada.

## Presentación gerencial (interna)

Resumen de toda la operación para la jefatura de Ciberseguridad. Se abre con el botón **Presentación gerencial** de *Tablero* o de *Informes*, en una pestaña nueva. **Solo Líder SOC y Administrador** (`gerencial.ver`); a los demás roles el servidor les responde 403.

Ocho diapositivas: portada, resumen, evolución, SLA, clientes, amenazas, equipo y puntos de atención. El título de cada una es la conclusión y se calcula con los datos.

- **Periodo:** mes, trimestre o año. Abre en el último mes cerrado. Si el periodo está en curso se compara con los mismos días del anterior, y si no hay datos completos del anterior, no se compara.
- **Filtros:** por cliente y, si hay casos de los dos, por SOC o NOC.
- **Detalle con un clic:** un mes de la evolución, un cliente, una alerta (en qué clientes ocurre y cómo ha variado) o un punto de atención, que lleva a su diapositiva. En *Equipo* se ve la semana hora por hora, por carga o por incumplimiento del SLA.
- **Teclas:** ← → o espacio, 1 a 8, `T` fondo claro u oscuro, `F` pantalla completa. **PDF** abre la impresión del navegador (elegir *Guardar como PDF*): sale una página por diapositiva, con el periodo, los filtros y el fondo que se ven.
- **Puntos de atención:** hasta seis, comparando con el periodo anterior y entre clientes; no usa metas que nadie haya definido. Con menos de 20 casos no concluye.
- Las cifras son las del tablero (mismos casos vigentes, misma fecha y mismo SLA). No lleva nombres de analistas, análisis, IP ni números de caso.
- **Es interna:** lleva nombres de clientes y el SLA. Para el cliente están las presentaciones del informe mensual.

## Pantallas del SOC (televisores)

Vistas a pantalla completa que rotan solas y se actualizan cada 15 segundos. Se administran en *Configuración → Pantallas del SOC* (Líder SOC y Administrador).

| Vista | Qué muestra |
|---|---|
| **Mapa de amenazas** | Globo con los países de la geolocalización de los casos de los últimos 30 días. Un caso nuevo lanza un arco hacia Colombia; si no hay nuevos, repasa los 40 más recientes con su fecha. |
| **Operación en vivo** | Alertas por tratar, casos de hoy, cumplimiento y relojes del SLA, ritmo por día y últimos casos. Sin la bandeja de GLPI activa, los relojes se reemplazan por la criticidad. |
| **Pulso de amenazas** | Radar de tácticas MITRE y alertas más repetidas: 30 días contra los 30 anteriores. |
| **Ataques y puertos** | Flujo animado origen → puerto → acción del firewall, puertos y ataques más repetidos (30 días), e IP externas que aparecen en los casos de varios clientes (90 días). |
| **Portales web** | Un hexágono por portal elegido en la ficha del cliente: en línea, caído o con *caída prolongada* (más de 7 días), y su disponibilidad de 30 días. La ficha muestra cada día y desde cuándo está caído. Filtros *Externos* / *Internos*. Datos de Zabbix |
| **Infraestructura NOC** | Un punto por equipo de los clientes con servicio NOC, agrupados por tipo (o por cliente si hay varios), con el color de su problema abierto más grave. Clic en un equipo: sus problemas; clic en un grupo: lo acerca; clic en un color: resalta esos equipos. Datos de Zabbix |
| **Clientes** | Una burbuja por cliente, del tamaño de sus casos de 30 días y con el anillo por criticidad. Se arrastran y se lanzan. La ficha trae el cambio frente a los 30 días anteriores, los casos por día, las alertas y los países; *Ver solo este cliente* filtra todas las vistas |

- **Un enlace por televisor:** *Agregar pantalla* entrega un enlace `/pantalla#pan_…` que se ve una sola vez. Se abre en el navegador del televisor y se presiona **F11**. No pide usuario y solo sirve para esa pantalla, no para el resto de la plataforma. *Nuevo enlace* invalida el anterior; también se puede deshabilitar o eliminar. La tabla muestra la última conexión.
- **Qué no sale nunca:** analistas, IP internas, análisis, registros ni evidencias. Las únicas IP visibles son las externas de origen que se repiten, en *Ataques y puertos*.
- **De dónde salen los datos de *Ataques y puertos*:** de lo que el analista escribe en el análisis (`SOURCE IP`, `IP ORIGEN`, `DESTINATION PORT`, `PUERTO DESTINO`, `FIREWALL ACTION`, `ACCIÓN`, `ATTACK NAME`, `FIRMA`…), también con las IP entre corchetes. La vista dice cuántos casos los traen; los que no, no aparecen. El país es el de la geolocalización del caso. «Permitido» es *allow/accept*, «Solo detectado» es *detected/alert* y «Bloqueado» es *deny/drop/block*; otras acciones (*close*, *timeout*…) quedan como «Sin acción clara». Una IP repetida no siempre es un ataque: conviene revisarla.
- **Modo visitas:** el servidor deja de enviar los nombres de los clientes (pasan a «Cliente 3»), el SLA, los tiempos, las IP y los títulos de las alertas por tratar. Se activa desde la tabla, para que llegue solo al televisor, o con la tecla V en la pantalla. Si lo fijó el administrador, no se puede quitar desde el televisor.
- **Alerta crítica:** al entrar un caso crítico, o una alerta crítica a la bandeja, ocupa la pantalla 9 segundos. No se repite al abrir la página ni con los casos importados.
- **Teclas:** 1–7 o flechas cambian de vista, espacio pausa, C filtra por cliente (se quita a los 3 minutos), V visitas, A prueba la alerta crítica, S sonido, F pantalla completa. Se puede arrastrar el globo y hacer clic en un país, una táctica, una alerta (marca sus tácticas en el radar), un origen, puerto o acción del flujo, un portal, un equipo o un cliente; al pasar por el ritmo de casos se ve cada día. Mientras alguien toca una vista, no cambia durante 45 segundos.
- **Elegir las vistas:** en la tabla de *Configuración → Pantallas del SOC*, clic en una vista para mostrarla o quitarla de ese televisor; el número es el orden en que rotan (*Editar → Subir*). Al agregar una pantalla hay combinaciones sugeridas (Amenazas, Operación, Ataques, Disponibilidad), para que cada televisor muestre algo distinto.
- **Zabbix en las pantallas:** lo lee el servidor en segundo plano, una vez por minuto para todos los televisores (los equipos y las caídas de 30 días, cada 10 minutos), y solo si alguna pantalla tiene esas vistas. Si falla, sigue lo último leído con la hora desde la que falla. Los equipos que en Zabbix se llaman como su IP salen como «Equipo 10855 de Zabbix»; en visitas no van nombres, problemas ni horas de caída.
- **Cifras:** las mismas del tablero (casos vigentes, por fecha de bitácora). El mapa muestra casos reportados, no ataques en tiempo real; los casos sin un país reconocible no aparecen en él.
- Si se pierde la conexión, conserva lo último y avisa desde qué hora. El sonido necesita un clic en la pantalla cada vez que se abre (lo exigen los navegadores).

## Informes mensuales

En el menú **Informes**: elija el cliente y el periodo, y pulse **Crear informe**. Los periodos salen del *día de corte* del cliente; por ejemplo, del 16 al 15 o del 25 al 24.

### Qué se calcula solo, desde la bitácora

- Eventos de los tres últimos periodos por criticidad (SOC y NOC por separado).
- Retroalimentación del cliente. Los tiempos de notificación y el SLA se ven solo dentro de la plataforma (tablero y *SLA*), nunca en el informe.
- Top 10 de alertas, eventos de criticidad alta o crítica y tácticas MITRE ATT&CK.

### Qué se carga en el editor del informe

1. **Anexos del SIEM del cliente** (botón *Cargar archivos*; ver *Fuente de los anexos*). El tipo se reconoce por los encabezados y solo se guarda el resultado agregado. Sirven:

   | Anexo | Archivo |
   |---|---|
   | Países entrantes / salientes | CSV de FortiSIEM (`Pais de Origen` / `Pais de Destino` + `Total`). Se excluye Colombia y los nombres se traducen al español. |
   | Puertos no comunes | CSV con `Puertos Asociados`, `Servicios Asociados`, `Entrante/Saliente`, `Total`. Se descartan los puertos habituales: 80, 443, 22, 3389, 1433, 514… |
   | Ataques IPS | Exporte con `Attack Name`, `Firewall Action`, `COUNT(...)`. Bloqueados = dropped, blocked, reset o deny. |
   | Fuentes integradas | Listado con `Nombre`, `IP`, `TIPO` y estado, o el de disponibilidad del SIEM (`Dispositivo`, `Dirección IP`, `Fabricante`, `Modelo`, `Estado FortiSIEM`, `Enviando logs (SI/NO)`): el fabricante hace de tipo y `NA` cuenta como «sin dato», no como que no envía. |
   | EPS del periodo | Exporte de una sola columna con el promedio, p. ej. `AVG(Incoming Event Rate)`. Queda como *Promedio de EPS* del informe (reemplaza el anterior); el histórico no cambia. |
   | Histórico de EPS | `Mes Periodo` + `Cantidad`, uno por fila. |
   | Inicios de sesión VPN | Exporte de FortiSIEM con usuario, país y dirección de origen (`receivedtime`, `sourceaddress`, `eventcountry`, `accountname`, `count`…). Se cuentan los inicios desde fuera de Colombia, por país y por usuario. El original se guarda para el anexo Excel; no tiene carpeta en SharePoint. |
   | Todo junto | El Excel que hoy alimenta Power BI (uno por cliente), con sus hojas Paises_*, Puertos_*, IPs, Fuentes*, EPS y Boletines_Inteligencia; o el anexo mensual de Wexler (encabezado de 4 a 12 filas; países entrantes/salientes según el nombre de la hoja; puertos en dos tablas lado a lado, entrantes a la izquierda y salientes a la derecha; el total de cada país es el que está junto a él). |

2. **Datos del servicio:** promedio de EPS, fuentes integradas y boletines enviados. Las fuentes y el histórico de EPS se heredan del informe anterior. Al cargar otro archivo de fuentes, el total se actualiza, salvo que se haya escrito a mano.
3. **Boletines de inteligencia** del periodo.
4. **Textos:** se redactan solos con los datos (resumen del trimestre, alertas, categorías, fuentes, países, IPS, recomendaciones y conclusiones). Se pueden editar, y **Regenerar** vuelve a redactarlos con los datos actuales.

Las secciones sin datos (por ejemplo, sin anexo de IPS) se omiten del informe, y la numeración se ajusta sola. Así cada cliente tiene su propio informe sin configurar nada (decisión del 2026-12-07): con VPN, portales web o NOC de Zabbix aparecen esas secciones.

### Fuente de los anexos: FortiSIEM, Wazuh o Securonix

No todos los clientes usan el mismo SIEM (0022). En *Clientes → abrir el cliente → Conexiones → Fuente de los anexos del informe* (Líder y Administrador; por defecto FortiSIEM) se elige de dónde salen. La fuente define cómo se leen los archivos y el nombre del SIEM en los textos y la presentación; queda congelada con el informe final.

- **FortiSIEM:** los formatos de la tabla anterior.
- **Wazuh:** tablas de OpenSearch Dashboards exportadas en CSV (*Formatted* o *Raw*), con columnas `data.<campo>: Descending` y `Count`. Los campos son los del FortiGate:

  | Anexo | Columnas |
  |---|---|
  | Países entrantes | `data.srccountry`, `data.srcintfrole` (`wan`), `data.action` |
  | Países salientes | `data.dstcountry`, `data.srccountry`, `data.action` |
  | Puertos (uno o dos archivos) | `data.dstport`, `data.service`, `data.srccountry`, `data.dstcountry`, `data.srcintfrole`, `data.dstintfrole`, `data.action` |
  | Ataques IPS | `data.attack`, `data.action` (`dropped`, `blocked`, `clear_session`… = bloqueado), `data.severity` opcional |

  - **Sentido:** se deduce por fila. Origen público y destino privado = entrante; al revés, saliente; si los dos son públicos decide el rol de la interfaz (`wan`/`lan`). `Reserved` es como el FortiGate llama a las direcciones privadas: el tráfico entre dos privadas no cuenta, y un archivo que solo trae eso se rechaza indicando el filtro.
  - **Permitido:** no se cuentan los bloqueados ni las conexiones fallidas (`ip-conn`, `dns`) o apenas iniciadas (`start`). El informe avisa cuántos eventos quedaron por fuera, si falta `data.action` y si el archivo parece recortado por el tamaño de la tabla (justo 10, 20, 50, 100… valores): súbalo en el panel antes de exportar.
  - Los puertos entrantes y salientes pueden venir en archivos separados: se guardan los dos y van a SharePoint como `CODIGO_AAAA-MM_entrantes.csv` y `…_salientes.csv`. En el anexo Excel, las columnas salen en español y solo con lo que cuenta.
  - Las **fuentes integradas** y el **EPS** de estos clientes se cargan con el formato general o se escriben en *Datos del servicio*.
- **Securonix:** se puede elegir, pero sus archivos aún no se leen (falta una muestra); solo los del formato general.

Un exporte de Wazuh en un cliente con otra fuente **no se carga**: es un control para no mezclar clientes. Los archivos no traen fechas: revise que cubran el periodo de corte del cliente.

### Zabbix (NOC, portales web y agentes)

Para los clientes con monitoreo en Zabbix (decisión del 2026-12-07; API JSON-RPC, solo lectura):

- *Configuración → Zabbix*: URL de la API (`…/api_jsonrpc.php`), token de API (de un usuario de solo lectura sobre los grupos de los clientes; se guarda cifrado), verificar el certificado y el texto con que se reconocen los disparadores de los portales (por defecto `Indisponibilidad del servicio web`). **Probar Zabbix** muestra la versión y cuántos grupos ve el token. Desde Zabbix 6.4 el token va en la cabecera `Authorization`; en las anteriores, en el campo `auth`.
- En la ficha del cliente, **Grupo de hosts en Zabbix** (lo cambia el Líder o el Administrador).
- **Portales del informe** (*Clientes → abrir el cliente → Portales web en el informe*; N2, N3, Líder y Admin): Zabbix puede monitorear más portales de los que van en el informe. Se elige entre «Todos los portales del grupo» (también los que se agreguen después) o «Solo los elegidos», con buscador, filtros *Externos* / *Internos*, una casilla que selecciona todos los que se ven y el **nombre con que sale cada portal** en el informe (vacío = el del disparador, p. ej. `Intranet (externo)`). Cada elegido se reconoce por el id del disparador y, si se volvió a crear en Zabbix, por su texto; los que ya no están se muestran para quitarlos. Si Zabbix no responde, se ve la elección guardada. Al cambiar el grupo del cliente la elección vuelve a «todos». Queda en la auditoría y se aplica en el siguiente «Traer de Zabbix»; los informes finales no cambian.
- En el informe, **Traer de Zabbix** guarda y deja congelado con el informe final:
  - **Eventos NOC** (solo si el cliente tiene servicio NOC): por defecto, los problemas que se **notificaron** (una vez por evento aunque haya varios destinatarios), como el anexo «Eventos reportados Zabbix»; en *Configuración → Zabbix* se puede cambiar a «todos los problemas». Tres periodos (con el corte del cliente, en hora de Colombia), por criticidad (Disaster = Crítica, High = Alta, Average = Media, el resto Baja), el Top 10 por host y alerta y la lista del periodo. Para estos clientes la sección *Gestión de eventos de NOC (Zabbix)* cuenta estos eventos; los casos WXNOC de la plataforma siguen en su sección.
  - **Disponibilidad de portales web**: por cada disparador cuyo nombre contiene el texto configurado, el porcentaje del periodo sin problema (las caídas que empezaron antes del periodo, hasta 400 días atrás, cuentan solo desde su inicio; un portal caído todo el periodo sale en 0 %) y el detalle de cada indisponibilidad. El nombre del portal sale de las comillas del disparador, con «(externo)» o «(interno)». En las presentaciones va un panel por tipo (externos e internos; el tipo sale del disparador, «MONITOREO EXTERNO/INTERNO», o del nombre) con el **top 15 de menor disponibilidad**, y **Ver todos** abre la lista completa con pestañas por tipo y buscador; en el PDF va el top 15 y la nota de que todos están en el anexo. El Word y el anexo Excel llevan todos.
  - **Fuentes NOC** (solo con servicio NOC): los hosts monitoreados del grupo. El estado sale de la hora del último dato de `agent.ping`, `system.uptime` o `system.cpu.util` (hasta 1 h Activo, hasta 24 h Advertencia, más Sin datos del agente); sin esas métricas, de la disponibilidad de la interfaz (p. ej. SNMP); sin interfaces, Sin agente. La plataforma sale de las plantillas (Windows, Linux, Fortinet…). Si el grupo solo tiene portales (sin agentes), no hay sección de fuentes NOC.
  - El servidor web delante de Zabbix rechaza pedidos de 1000 eventos: se piden de a 200. Un grupo de unos 200 hosts tarda alrededor de 30 s.
- Probado contra un Zabbix real (7.0) consultando sin guardar: los eventos notificados, las alertas distintas y el Top 10 coinciden con el informe manual con diferencias del 1 al 2 %, y Zabbix monitoreaba más portales de los que lleva el informe (de ahí la elección de portales, 0021). Las cifras están en el `CLAUDE.md` local. Falta usarlo desde un informe real.

### Anexo Excel del informe

**Descargar anexo Excel** (en el informe) arma el libro que acompaña al informe, con el encabezado de Wexler (empresa, proceso, «ANEXO INFORME MENSUAL», cliente y periodo) y una hoja por cada anexo que tenga: Eventos (SOC/NOC, de las métricas, congeladas con el informe final), Eventos_NOC (con los de Zabbix), Fuentes, Dispositivos_NOC, Paises entrantes/salientes, Inicio de sesion VPN, Puertos, Tipos de ataques, Disponibilidad e Indisponibilidad. Las de FortiSIEM llevan las filas del archivo original (cargado o traído de SharePoint); si no está guardado (cargas anteriores a la 0020), el resumen. Los textos se escriben siempre como texto (nunca fórmula).

### Anexos y SharePoint

Dos vías, en el editor del informe:

- **Traer de SharePoint** busca los anexos del cliente y los carga igual que si se subieran a mano.
- **Enviar a SharePoint** (decisión del 2026-12-02): los anexos que se cargan a mano quedan guardados tal como llegaron (el último de cada anexo) y el botón los envía a `<carpeta del anexo>/<carpeta del cliente>/CODIGO_AAAA-MM.csv` (las fuentes NOC con `_NOC`). Si la carpeta del cliente no existe, se crea; si el archivo del mes ya existe, se **reemplaza** y SharePoint guarda la versión anterior. Cada anexo muestra *Pendiente*, *Enviado* (fecha, quién y ruta) o el error, y se puede reenviar. Funciona también con el informe final. Queda en el registro de cambios. La sección se ve siempre: avisa si SharePoint no está activado y lista los anexos cargados que no tienen archivo para enviar (traídos de SharePoint, que ya están allá; del Excel del informe; o cargados antes de la 0018, que hay que volver a cargar).
- Lo que no corresponde a una carpeta (el Excel del informe con varias hojas, los boletines) no se envía. Lo traído de SharePoint no se vuelve a enviar. Quitar un anexo del informe **no borra nada** en SharePoint: la plataforma nunca borra allá.

- **Estructura:** `<carpeta base>/<carpeta del anexo>/<carpeta del cliente>/<archivos>`. La carpeta del anexo se reconoce por su número (`04` EPS, `07` fuentes, `10` países entrantes, `12` países salientes, `14` puertos, `15` IPS) o por su nombre completo. Ambos se cambian en *Configuración → SharePoint*. La carpeta del cliente es su código, o la *Carpeta en SharePoint* de su ficha (p. ej. si en SharePoint se llama distinto).
- **Nombre de los archivos:** `CODIGO_AAAA-MM.csv` (o `.xlsx`), con el **mes en que empieza el periodo**; para las fuentes NOC, `CODIGO_AAAA-MM_NOC.csv`. Esos se marcan solos. Si no siguen el nombre, se ven todos los archivos de la carpeta para elegir.
- **Control:** cada archivo debe traer las columnas de su carpeta. Por ejemplo, un archivo de países entrantes en la carpeta de salientes no se carga; la columna del país de los salientes debe decir «destino». En el historial del informe queda la ruta en SharePoint y la fecha del archivo.
- Los agregados (EPS, países, puertos, IPS) deben exportarse de FortiSIEM con el periodo de corte del cliente.

Dos orígenes, en *Configuración → SharePoint*:

| Origen | Cómo |
|---|---|
| **Carpeta sincronizada** | La carpeta de SharePoint sincronizada con OneDrive en el equipo se monta en `/sharepoint` (con escritura, solo para el envío). En el `.env`: `SHAREPOINT_CARPETA_LOCAL="C:\ruta\a\la\carpeta"` y `docker compose up -d`. En *Carpeta base*, la subcarpeta si hace falta. Sirve en el equipo que tiene OneDrive, no en el servidor Linux. |
| **Microsoft Graph** | TI registra una aplicación en Entra ID con el permiso de aplicación **Sites.Selected**, da consentimiento de administrador y le concede el rol **write** sobre el sitio (para traer y enviar; con solo **read** se puede traer, pero el envío avisa que falta el permiso). En la pantalla van el sitio (`https://empresa.sharepoint.com/sites/...`), el tenant, el client ID y el secreto (se guarda cifrado), la biblioteca si no es *Documentos* y la carpeta base. El servidor necesita salida a `login.microsoftonline.com`, `graph.microsoft.com` y `*.sharepoint.com`. |

**Probar SharePoint** revisa la conexión, las 6 carpetas y qué clientes no tienen subcarpeta.

### Descargas y estados

| Botón | Resultado |
|---|---|
| **Descargar Word** | `.docx` sobre la plantilla corporativa. Detalle abajo. |
| **Descargar PDF** | El mismo Word convertido con LibreOffice, con las fuentes corporativas. |
| **Ver presentación** | Diapositivas 16:9 en HTML/CSS con el logo, la foto de portada y los colores de la plantilla. **Presentar** pasa a pantalla completa (← → para avanzar, Esc para salir) y **Exportar a PDF** la descarga con Chromium. |
| **Presentación PDF** | La misma presentación descargada directo en PDF. |

En el Word:
- Se conservan la portada, el encabezado (código SN-FR-01, versión, página X de Y, TLP) y el pie.
- En la portada se completan el cliente y el periodo.
- El contenido usa los estilos de la plantilla (títulos numerados en rojo y tabla con encabezado rojo).
- La tabla de contenido y los índices de tablas y gráficas llevan los números de página reales, y Word ofrece actualizarlos al abrir el archivo.

Los cuatro botones usan siempre los datos actuales del informe.

La plantilla está en `backend/app/informes/recursos/plantilla_informe.docx`. Para cambiar el diseño, reemplace ese archivo por una nueva versión, conservando los textos "INFORME DE MONITOREO", "Revisión de actividad de cuenta", "1 de agosto de 2026", "Tabla de contenido", "Índice de tablas", "Índice de gráficas" y el título de ejemplo "Titulo", que es donde empieza el contenido.
- **Marcar como final** (Líder SOC o Administrador) congela las cifras: aunque después se editen casos, el informe enviado no cambia. **Volver a borrador** lo desbloquea.

### Presentación ejecutiva

Para enviar al cliente: fondo claro, con más detalle, en PDF o HTML (panel *Presentaciones* del informe).

- **Contenido:** resumen con anillo de retroalimentación y alertas principales, comparativo de tres periodos, comportamiento por día, hora y día de la semana, alertas y técnicas, MITRE, origen y dispositivos, destacados y pendientes de respuesta, fuentes y EPS, mapas, puertos, IPS, boletines, actividades, recomendaciones y anexo con todos los eventos (hasta 400).
- **Actividades y pendientes:** se registran en el informe (frente, responsable, avance, compromiso). Las que no estén al 100 % pasan al informe siguiente.
- No lleva paneles laterales de texto: las gráficas y tablas ocupan toda la hoja. Los textos de resumen y MITRE se siguen usando en el Word y en la presentación interactiva.
- Los **tiempos de notificación y el SLA nunca se muestran al cliente**: ni en las presentaciones, ni en el Word, ni en sus PDF, tampoco en informes finales anteriores que los tenían activados (decisión del 2026-12-18; la opción de Configuración se quitó).
- **Interacción (las dos presentaciones):** en *Eventos por criticidad* y *Alertas* se elige el periodo (pestañas o clic en la columna) y se filtra por criticidad (clic en la leyenda): las cifras, el porcentaje y el top de alertas se recalculan con animación. Clic en una barra, una celda de la tabla, una alerta o una táctica MITRE abre a la derecha el detalle de esos eventos (número, fecha, alerta, criticidad y estado; hasta 300). Funciona sin conexión, también en el HTML descargado. En el PDF todo queda en el periodo actual y sin controles.
- Para eso el informe guarda los eventos de los tres periodos (hasta 6.000 por servicio; con más, sin detalle ni recálculo del top) y se congelan con el final. Un final anterior a este cambio se ve igual que antes, sin el detalle.
- Las secciones sin datos se omiten. Un informe final congelado antes de la versión 0012 no tiene comportamiento, origen, pendientes ni anexo; vuelva a borrador para incluirlos.

### Presentación interactiva

- Para exponer en reunión: fondo oscuro y animada. *Ver* la abre en el navegador; *Descargar HTML* entrega un solo archivo que se abre con doble clic; *Descargar PDF* la exporta con cada diapositiva en su estado final.
- **Teclas:** ← → avanzar, `I` índice, `N` notas del presentador (los textos del informe), `F` pantalla completa.
- **Interacción:** periodo, filtro por criticidad y detalle de eventos (ver la presentación ejecutiva), clic en la agenda para ir a una sección, clic en un boletín para ampliarlo, ayuda al pasar el cursor. `Esc` cierra el detalle.
- **Mapa:** ubica los países del anexo (`informes/mapa.py`), con pestañas Entrantes/Salientes, zoom y arrastre. El PDF trae un mapa por sentido. Un país sin ubicación conocida se lista al lado.
- **El fondo del mapa se carga de Internet** (NASA GIBS y OpenStreetMap, sin clave) desde el navegador de quien presenta, y desde el servidor para el PDF. Solo se piden imágenes del mundo; no se envían datos del cliente. Sin conexión quedan las ubicaciones sobre una cuadrícula. Se cambia o desactiva con `MAPA_BASE`, `MAPA_LINEAS`, `MAPA_ATRIBUCION`.
- **Ficha del cliente:** en **Clientes**, al hacer clic en una fila se abre una sola ventana con todo: datos y logo, contrato con PMO y documentos, correos de las alertas, conexiones (fuente de los anexos, GLPI, SharePoint, Zabbix) y los portales de Zabbix que van en el informe. Un solo *Guardar cambios* envía lo que cambió; si algo no se puede guardar, lo demás sí y el motivo sale en su recuadro. El logo y los documentos se guardan al cargarlos. Al cerrar con cambios sin guardar, avisa. Deshabilitar y eliminar (Líder y Administrador) están abajo a la izquierda. El CISO la ve solo para consulta. La lista tiene buscador y muestra qué le falta a cada cliente (correos, GLPI, Zabbix).
- **Contrato del cliente:** *Clientes → abrir el cliente → Contrato y PMO*. Guarda el número, las fechas de inicio y de finalización, el PMO (nombre, correo y teléfono) y los documentos: contrato, otrosíes, prórrogas, actas u otros (PDF, Word, Excel o imagen hasta 30 MB, validados por contenido). La lista marca *Vence en N días* desde `CONTRATO_AVISO_DIAS` antes (60 por defecto), *Vencido* y *Por iniciar*; no se envían correos. Lo ven y lo modifican el N2, el N3, el Líder y el Administrador; el CISO solo lo consulta y el N1 no ve ni los datos ni los documentos. Cada cambio queda en la auditoría. Un cliente con documentos no se elimina: se deshabilita.
- **Datos del cliente:** el N2 y el N3 editan el nombre, los servicios, el día de corte, los EPS, los correos, el logo y el contrato. Crear, deshabilitar o eliminar un cliente y cambiar su código, la entidad de GLPI, la carpeta de SharePoint, el grupo de Zabbix o la fuente de los anexos es del Líder y el Administrador.
- **Logo del cliente:** *Clientes → abrir el cliente* (N2, N3, Líder y Administrador). PNG o JPG hasta 5 MB; se recorta el margen y, si es blanco, se muestra sobre fondo oscuro.
- **Imagen del boletín:** en el editor del informe; también con Ctrl+V. Se ajusta a 2000 px. Al guardar se borran las que ningún boletín usa.
- El logo y las imágenes no salen en el Word ni en el PDF del informe ejecutivo.
- Recursos gráficos: `backend/app/informes/recursos/presentacion` (fotos, logo Wexler, fuentes Sora y Aspekta).

## Importar la bitácora Excel

### Desde la aplicación (recomendado)

Menú **Administración → Importar bitácora** (roles Líder SOC y Administrador):

1. Seleccione el Excel (.xlsx o .xlsm, hasta 50 MB). La aplicación muestra las hojas y cuántos casos tiene cada una.
2. Elija la hoja, el servicio y el modo:

   | Modo | Qué hace | Cuándo usarlo |
   |------|----------|---------------|
   | **Solo casos nuevos** | Agrega los números de reporte que no existen. | Cargas periódicas |
   | **Nuevos y actualizar importados** | Además, actualiza los casos que vinieron del Excel: estado, retroalimentación, acciones del cliente, comentarios N2… | Mientras la bitácora de producción siga en uso en paralelo |
   | **Reemplazar todo lo importado** | Borra los casos que vinieron de Excel y los vuelve a cargar. | Cuando se corrigieron muchos datos en el Excel |

3. Pulse **Simular importación**. Verá los casos nuevos, actualizados, sin cambios y omitidos, más los avisos con el número de fila del Excel. Hasta este paso no se guarda nada.
4. Si todo está bien, pulse **Confirmar e importar**. Cada simulación e importación queda en el historial con el usuario y la fecha.

Garantías:
- Los casos creados en la plataforma nunca se modifican ni se borran por una importación.
- Si un número del Excel ya lo usa un caso de la plataforma, la fila se omite y aparece como aviso.
- Una importación con error no deja cambios a medias.
- No pueden correr dos importaciones al mismo tiempo.

### Desde la línea de comandos

Copie el Excel a la carpeta indicada en `DATOS_DIR` (por defecto `./datos`) y ejecute:

```bash
# Simulación: muestra lo que haría, sin guardar nada
docker compose exec api python -m scripts.migrar_bitacora "/datos/BITACORA.xlsx" --simular

# Carga real (modos: solo_nuevos | actualizar | reemplazar)
docker compose exec api python -m scripts.migrar_bitacora "/datos/BITACORA.xlsx" --modo actualizar

# Bitácora NOC (misma estructura de columnas que la hoja NOC)
docker compose exec api python -m scripts.migrar_bitacora "/datos/BITACORA_NOC.xlsx" --hoja NOC --solo-casos
```

### Cómo se transforman los datos
- **Clientes:** los toma de la hoja `INFORMACION` y de los casos. El día de corte, los EPS contratados y otros datos iniciales se pueden precargar con `datos/clientes.json` (por código de cliente); el resto se ajusta luego en **Clientes**.
- **Analistas:** crea un usuario N1 por cada nombre. Quedan **sin contraseña**, así que el administrador debe asignarla en **Usuarios** antes de que puedan ingresar.
- **Base de conocimiento:** carga la hoja `Linea Base forti` (casos de uso con plantilla de comunicación) y la hoja `Line Base Secu` (reglas de FortiSIEM sin plantilla).
- **Casos:**
  - Normaliza la criticidad ("media" → Media).
  - Normaliza la táctica a MITRE ATT&CK; las variantes en español e inglés se unifican. El texto original se guarda en `tactica_original`.
  - Une la fecha con las horas del SIEM y del reporte. Cuando el caso cruza la medianoche, decide por los casos vecinos si la "Fecha" era la del reporte (lo habitual: el evento queda el día anterior) o la del evento (el reporte queda al día siguiente). Si la diferencia supera 12 h no se considera un cruce: se deja como aviso para revisar.
  - Guarda la columna "Fecha" en `fecha_bitacora`. Los informes, el tablero, los filtros de Casos y la página de inicio cuentan por ese día; en los casos creados en la plataforma es el día del reporte al cliente.
  - Convierte los "Comentario N2…N10" en historial de seguimiento.
- **Versiones anteriores:** si la base se cargó antes de la migración 0004, vuelva a importar el mismo Excel en modo *Nuevos y actualizar importados* para corregir el día de los casos de medianoche. Ese modo también reemplaza con el Excel lo editado en la plataforma sobre casos importados; revise la simulación primero.
- **Es idempotente:** un número de reporte ya cargado no se duplica.
- **Avisos:** marca las filas sin fecha o sin criticidad, los números repetidos dentro del archivo y los casos con más de 12 h entre el evento y el reporte.
- **Consecutivo:** queda en el mayor número usado, y la plataforma continúa desde ahí.

## Roles

| | N1 | N2 | N3 | Líder SOC | CISO | Administrador |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Ver todos los casos | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Crear casos; editar y comentar los propios | ✓ | ✓ | ✓ | ✓ | – | ✓ |
| Escalar alertas según la matriz de niveles; atender las de su nivel (el Líder y el Administrador, las de todos) | ✓ | ✓ | ✓ | ✓ | – | ✓ |
| Reabrir un escalamiento y preparar la respuesta al cliente | ✓ | ✓ | ✓ | ✓ | – | ✓ |
| Consultar la base de conocimiento | ✓ | ✓ | ✓ | ✓ | – | ✓ |
| Revisar casos de N1; editar, comentar y anular cualquiera | – | ✓ | ✓ | ✓ | – | ✓ |
| Tablero e inicio; ver y descargar informes | – | ✓ | ✓ | ✓ | ✓ | ✓ |
| Preparar informes; editar la base de conocimiento | – | ✓ | ✓ | ✓ | – | ✓ |
| Editar clientes (datos, correos, logo); modificar el contrato y sus documentos | – | ✓ | ✓ | ✓ | – | ✓ |
| Ver el contrato, el PMO y sus documentos | – | ✓ | ✓ | ✓ | ✓ | ✓ |
| Cerrar o eliminar informes; eliminar casos de uso; crear, deshabilitar o eliminar clientes; código, GLPI y SharePoint del cliente; importar; usuarios; configuración | – | – | – | ✓ | – | ✓ |
| Presentación gerencial (toda la operación, con SLA) | – | – | – | ✓ | – | ✓ |
| Administrar administradores; enviar a GLPI todos los casos sin ticket | – | – | – | – | – | ✓ |

- Los permisos se definen en `backend/app/security.py` (`PERMISOS`) y se validan en el servidor; el menú solo los refleja.
- N2 y N3 tienen hoy los mismos permisos; en los escalamientos cada uno atiende los de su nivel.
- **Especialista:** ve todos los casos en solo consulta, atiende los escalamientos de su nivel y los de la fábrica, y consulta la base de conocimiento. No crea ni revisa casos, no escribe al cliente y no ve tablero, informes ni contratos.
- El Líder administra usuarios, pero no puede crear, modificar ni nombrar administradores. Nadie cambia su propio rol.

### Revisión de los casos de N1

El N1 reporta de inmediato al cliente y el caso queda **Por revisar**. Un N2 o superior lo evalúa (ver *Gestión de calidad*) y queda **Revisado** o **Devuelto** para corregir. Si el N1 corrige el contenido, vuelve a quedar por revisar. La revisión no cambia la hora de reporte ni el SLA. En el seguimiento del caso queda que se revisó o se devolvió, sin la evaluación. Los casos importados y los creados por N2 o superior no la requieren (los importados de un N1 se pueden evaluar igual).

### Gestión de calidad

En el recuadro *Revisión y calidad* del caso, el revisor elige una evaluación (0024):

| Evaluación | Cuándo |
|---|---|
| **Conforme** | El caso está bien reportado. |
| **Acompañamiento** | Está bien, pero conviene orientar al analista. |
| **Oportunidad de mejora** | Hay algo por mejorar, sin afectar al cliente. |
| **No conformidad** | No se cumplió el procedimiento o pudo afectar al cliente. |

- Salvo *Conforme*, exigen **motivo** (criticidad, análisis, evidencia, tiempo de notificación, datos del cliente, redacción, procedimiento u otro) y **comentario**, y permiten devolver el caso.
- **Quién la ve:** N2, N3, Líder y Administrador, y el analista dueño del caso. Los demás N1 y el CISO no. Nunca va en informes, presentaciones, correos al cliente ni GLPI.
- **Menú *Gestión de calidad*** (revisores): por periodo, cliente y servicio, cuántos casos de cada N1 tienen cada evaluación, el porcentaje con observaciones, el motivo principal y la lista con los comentarios. Clic en un título para ordenar y en un analista para ver solo lo suyo.
- **Menú *Mi calidad*** (N1): lo mismo, solo de sus casos, con un contador de comentarios sin ver. El revisor ve si el analista ya abrió la evaluación.
- **Cómo cuenta:** cada caso una vez, por la fecha de bitácora y con su evaluación más seria. Corregir un caso devuelto no borra la evaluación anterior. Los anulados no cuentan.
- **Cambiar o retirar:** evaluar otra vez antes de que el analista corrija reemplaza la evaluación. *Retirar* (quien la hizo, el Líder o el Administrador, con motivo) la quita de los resultados. En los dos casos queda el registro.
- Los casos revisados antes de esta función no tienen evaluación; se pueden evaluar con el botón *Evaluar*. Los **importados** de un N1 se pueden evaluar, pero es opcional: no quedan *Por revisar* y solo cuentan si alguien los evalúa. Mientras haya alguno evaluado, la importación *Reemplazar* se bloquea, porque se perdería. Los de N2 o superior no se evalúan; el caso muestra el motivo.

## Configuración

Menú *Configuración* (Líder SOC y Administrador). Lo guardado allí reemplaza al `.env` de inmediato, sin reiniciar; *Restablecer* vuelve a los valores de la instalación.

- **SLA de notificación por criticidad** (en *General*): minutos entre la alerta del SIEM y el reporte al cliente. Predeterminado: crítica 35, alta 45, media 120 y baja 240. Se aplica también a los casos ya registrados; los informes finales no cambian. Una criticidad no puede tener un plazo mayor que la siguiente menos grave. El antiguo `SLA_MINUTOS` del `.env` ya no se usa.
- **General:** duración de la sesión, límites de archivos, fondo del mapa, dirección de la plataforma.
- **Correo al cliente:** copias fijas, dominio propio, plazo, marca TLP. La alerta sigue siendo un borrador: no se envía.
- **Avisos internos:** correo SMTP **solo al dominio propio** para casos por revisar (agrupados), devueltos (al analista), fallas de GLPI, alertas de GLPI que superan su SLA sin que nadie las tome y escalamientos (nuevos, con información pendiente y resueltos). Llevan número, cliente, alerta y criticidad. Si el correo falla, el caso se guarda igual y se reintenta hasta 6 veces; a las 24 horas se descarta.
- **SharePoint:** origen de los anexos del informe (carpeta sincronizada o Microsoft Graph) y prueba. La pestaña trae una guía «Cómo activarlo» que marca los pasos ya listos, con la línea del `.env`, la solicitud para TI lista para copiar y lo que el equipo debe hacer cada mes.
- **GLPI** y **FortiSIEM:** conexión y prueba. En GLPI también se activan la bandeja *Alertas por tratar* y los *Escalamientos*, con sus criterios. De FortiSIEM solo se prueba; los anexos se cargan por archivo.
- **Asistente de IA:** Gemini (activar, URL, modelo, clave, máximo diario), prueba y medición de uso y aciertos. Ver *Asistente de IA (Gemini)*.
- **Otras APIs:** registro y prueba de conexiones; usarlas requiere desarrollo.
- **Pantallas del SOC:** televisores con su enlace. Ver *Pantallas del SOC*.
- **Claves de acceso:** para que otro sistema consulte `GET /api/externo/casos` y `/api/externo/resumen` con la cabecera `X-Api-Key`. Solo lectura, con vencimiento, por cliente si se quiere y revocables. No entregan análisis ni registros.

Seguridad:
- Las claves se guardan **cifradas** con una llave derivada de `JWT_SECRET` y no se vuelven a mostrar. Si cambia `JWT_SECRET` hay que escribirlas de nuevo (*Estado* lo avisa). Un respaldo de la base sin el `.env` no permite leerlas.
- Si cambia el servidor de una conexión, se exige escribir otra vez la clave.
- No se puede apuntar a la propia máquina ni a los servicios internos de la plataforma.
- Con usuario SMTP la conexión debe ser STARTTLS o SSL.
- Todo queda en el registro de cambios, sin las claves.

## Editar, deshabilitar y eliminar

| | Editar y deshabilitar | Eliminar | No se elimina si tiene |
|---|---|---|---|
| Usuarios | Líder, Administrador | Líder, Administrador | casos, seguimientos o importaciones |
| Clientes | N2 o superior edita; Líder, Administrador deshabilitan | Líder, Administrador | casos, informes o documentos de contrato |
| Casos de uso | N2 o superior | Líder, Administrador | casos |
| Informes | N2 o superior (editar) | Líder, Administrador | estado Final |

- **Deshabilitar** conserva el historial: el usuario no ingresa y pierde la sesión abierta; el cliente no recibe casos, informes ni correos nuevos; el caso de uso no aparece al registrar. Los casos existentes se siguen gestionando.
- Nadie se deshabilita ni se elimina a sí mismo, y el Líder no toca administradores: siempre queda al menos un administrador.
- El administrador del `.env` solo se crea si no existe ninguno.
- **Ingreso:** no hay registro ni recuperación por correo; quien olvida la contraseña la pide al Líder o al Administrador. *Recordar mi usuario* guarda solo el nombre de usuario en ese navegador.
- **Registro de cambios** (*Usuarios → Registro de cambios*): quién, cuándo y qué. No se puede modificar desde la aplicación. Nunca guarda contraseñas.
- Los casos no se eliminan: se anulan.

### Anular casos

- N2 o superior, con motivo obligatorio (*detalle del caso → Anular*). Se puede **restaurar**, también con motivo. Ambas quedan en el seguimiento y en el registro de cambios.
- El caso conserva número, historial y archivos, pero no cuenta en inicio, tablero ni informes, no sale en *Por revisar* y solo admite comentarios.
- En *Casos* quedan ocultos; el filtro *Anulados* los muestra. Buscar el número exacto siempre lo encuentra.
- Los informes **finales** no cambian. Los textos de un **borrador** se deben regenerar; el seguimiento del caso indica cuáles.
- No retira correos enviados ni modifica el ticket de GLPI.
- Importar: *Actualizar* mantiene la anulación; *Reemplazar* se bloquea si hay casos importados anulados.
- Desarrollo: toda cifra de casos debe filtrar por `VIGENTE` (`models.py`).

## Respaldo

### Bitácora Excel de respaldo (en SharePoint)

Mientras la plataforma se pone a prueba (decisión del 2026-12-07), cada caso queda también en una bitácora Excel en SharePoint:

- **Un archivo por mes**, `BITACORA_AAAA-MM.xlsx` (mes calendario de la *Fecha* del caso), en la carpeta *Bitácora de respaldo* (Configuración → SharePoint; por defecto `Bitacora plataforma SOC`, dentro de la carpeta base; se crea si no existe).
- **Mismo formato de la bitácora del SOC**: hoja `BITACORA` con el encabezado en la fila 5 y las mismas columnas (número, cliente, fecha, analista, alerta… estado, acciones del cliente y *Comentario N2* con los comentarios del caso). Los casos NOC van en `BITACORA NOC` y los anulados en `ANULADOS` (con quién, cuándo y por qué). Se puede volver a importar con **Importar bitácora**.
- **Se mantiene al día**: cada *N* minutos (10 por defecto; 0 = apagado) se envían solo los meses que cambiaron (caso nuevo, editado, con otro estado, comentado o anulado). Lo que no se ve en la bitácora, como la sincronización de GLPI, no reenvía nada. El archivo del mes se **reemplaza** (SharePoint guarda la versión anterior) y **nunca se borra nada**.
- Usa la misma conexión de los anexos (carpeta sincronizada o Microsoft Graph con el rol *write*). Si falla, el mes queda con el error y se reintenta en el siguiente ciclo.
- En Configuración → SharePoint (Líder y Admin): estado de cada mes, **Enviar ahora** y **Descargar** el Excel de un mes (queda en la auditoría). La descarga funciona aunque SharePoint no esté activo.
- Es texto: no lleva las evidencias ni los adjuntos. Las alertas que todavía no son caso no van (siguen en GLPI).

### Base de datos

```bash
# respaldo diario recomendado (cron)
docker compose exec -T db pg_dump -U soc -Fc soc > respaldo_soc_$(date +%F).dump
# restaurar
docker compose exec -T db pg_restore -U soc -d soc --clean < respaldo_soc_AAAA-MM-DD.dump
```

## Pruebas

`bash pruebas/correr.sh` instala una copia limpia en un proyecto Docker aparte (puerto 8099), corre todo y la elimina; con `--dejar` queda encendida. Necesita Docker, Node y, **fuera del repositorio** (carpeta superior o `SOC_INSUMOS`), la bitácora Excel, los CSV de FortiSIEM y `control.json` con las cifras esperadas.

## Actualizar un servidor

`sudo bash actualizar.sh <paquete.tar.gz> <sha256>`: verifica el paquete, respalda la base, conserva `.env` y `datos`, guarda la carpeta anterior e instala.

## Qué no va en el repositorio

`.env`, claves, bitácoras, anexos, respaldos, `datos/` y cifras o datos de clientes.

## Desarrollo

- Documentación de la API: `http://<servidor>:8080/api/docs`
- Backend: `backend/app` (modelos en `models.py`, normalización en `normalizacion.py`, endpoints en `routers/`).
- Frontend: `frontend/src` (páginas en `pages/`).
- **Esquema de base de datos:** se versiona con Alembic (`backend/migraciones`). Al iniciar, la API aplica sola las migraciones pendientes.
- **Para crear una migración** después de cambiar `models.py`:
  ```bash
  docker compose run --rm -v "$PWD/backend:/srv" api alembic revision --autogenerate -m "descripcion"
  ```
