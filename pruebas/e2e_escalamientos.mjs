// Escalamientos de N1 a N2: enlace con la alerta (WX) y su cliente, roles, ida y vuelta con GLPI (simulador) y fallas.
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env, bitacora] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });
const sql = (q) => dk("exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`).trim();
const sim = (r) => dk("exec", "soc-prueba-api-1", "python", "-c", `import httpx;print(httpx.get('http://sim:9000${r}').text)`).trim();
const ticket = (id, ent, titulo) => sim(`/_ticket/${id}/${ent}/3/1/30/${encodeURIComponent(titulo)}`);
const enGlpi = (que, tid, usuario, texto = "x") => sim(`/_glpi_${que}/${tid}/${usuario}/${encodeURIComponent(texto)}`);
const glpi = () => JSON.parse(sim("/_glpi"));
const pets = (r) => JSON.parse(sim("/_ver")).peticiones.filter((x) => x.metodo !== "GET" && x.cuerpo && x.ruta.includes(r));
let f = 0, n = 0, s, r; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 500)); } };
const A = await ent("admin", pw), T = {}, U = {};
for (const x of ["N1", "N1B", "N2", "N2B", "LIDER", "CISO"]) {
  const u = "es." + x.toLowerCase(); U[x] = (await j(A, "/usuarios", "POST", { usuario: u, nombre: "Escala " + x, rol: x.replace("B", ""), password: P, email: `${u}@wexler.com.co` }))[1]; T[x] = await ent(u, P);
}
const conf = (valores) => j(T.LIDER, "/config/glpi", "PUT", { valores, borrar: [] });
await conf({ glpi_url: "http://sim:9000/apirest.php", glpi_app_token: "app-bueno", glpi_user_token: "user-bueno", glpi_sync_minutos: 0, glpi_escal_activo: false });
const ca = (await j(A, "/clientes", "POST", { codigo: "ESA", nombre: "Escala Cliente A", glpi_entidad_id: 501 }))[1], cb = (await j(A, "/clientes", "POST", { codigo: "ESB", nombre: "Escala Cliente B", glpi_entidad_id: 502 }))[1];
const caso = async (t, c, alerta) => (await j(t, "/casos", "POST", { servicio: "SOC", cliente_id: c.id, alerta, criticidad: "Alta", resumen_ejecutivo: "x", analisis: "x", acciones_recomendadas: "x", fecha_evento: new Date(Date.now() - 600e3).toISOString() }))[1];
const wa = await caso(T.N1, ca, "Fuerza bruta - SIEM"), wb = await caso(T.N1, cb, "Malware B"), wc = await caso(T.N1, ca, "Caso por anular");
await j(T.N2, `/casos/${wc.id}/anular`, "POST", { motivo: "registrado por error en la prueba" });
const cifras = async () => { const [x, y] = await Promise.all([j(A, "/casos?tamano=1"), j(A, "/tablero")]); return JSON.stringify([x[1].total, y[1]]); };
const antes = await cifras(), E = (t, id, que, d) => j(t, `/escalamientos/${id}/${que}`, "POST", d), motivo = "Revisé los registros; necesito validar <b>si la IP</b> es del cliente.";

// ---------- sin GLPI: crear, roles y recorrido completo
ver("sin sesión", (await fetch(B + "/escalamientos")).status === 401); ver("el CISO no los ve ni los crea", (await j(T.CISO, "/escalamientos"))[0] === 403 && (await j(T.CISO, "/escalamientos", "POST", { caso_id: wa.id, motivo }))[0] === 403);
ver("pide el motivo", (await j(T.N1, "/escalamientos", "POST", { caso_id: wa.id, motivo: "   corto   " }))[0] === 422); ver("caso inexistente", (await j(T.N1, "/escalamientos", "POST", { caso_id: 99999999, motivo }))[0] === 404);
[s, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wc.id, motivo }); ver("un caso anulado no se escala", s === 409 && /anulado/.test(r.detail), r);
[s, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wa.id, motivo }); const e1 = r;
ver("crea ligado a la alerta y su cliente", s === 201 && r.numero === "ESC-0001" && r.caso_numero === wa.numero && r.cliente.codigo === "ESA" && r.estado === "PENDIENTE" && r.prioridad === "Alta" && r.creador_nombre === "Escala N1" && r.glpi_ticket_id === null && !r.glpi_error, r);
ver("queda en el seguimiento de la alerta", (await j(T.N1, "/casos/" + wa.id))[1].seguimientos.some((x) => x.tipo === "escalamiento" && x.comentario.includes("ESC-0001")));
ver("contador: al N2 los pendientes, al N1 los devueltos", (await j(T.N2, "/casos/pendientes"))[1].escalamientos === 1 && (await j(T.N1, "/casos/pendientes"))[1].escalamientos === 0 && (await j(T.CISO, "/casos/pendientes"))[1].escalamientos === 0);
for (const [que, d] of [["tomar"], ["devolver", { texto: "falta" }], ["resolver", { texto: "listo" }], ["liberar"]]) ver("el N1 no puede " + que, (await E(T.N1, e1.id, que, d))[0] === 403);
[s, r] = await E(T.N2, e1.id, "tomar"); ver("el N2 lo toma", s === 200 && r.estado === "EN_ATENCION" && r.atiende_nombre === "Escala N2" && r.tomado_en, r);
[s, r] = await E(T.N2B, e1.id, "tomar"); ver("otro N2 no lo puede tomar", s === 409 && /Escala N2/.test(r.detail), r);
[s, r] = await E(T.N2, e1.id, "devolver", { texto: "Falta el usuario afectado" }); ver("lo devuelve", s === 200 && r.estado === "DEVUELTO" && r.notas.at(-1).tipo === "devuelto", r); ver("contador del N1", (await j(T.N1, "/casos/pendientes"))[1].escalamientos === 1 && (await j(T.N1B, "/casos/pendientes"))[1].escalamientos === 0);
[s, r] = await E(T.N1B, e1.id, "responder", { texto: "El usuario es de tesorería" }); ver("responde otro N1 (turno) y vuelve al mismo N2", s === 200 && r.estado === "EN_ATENCION" && r.atiende_nombre === "Escala N2", r); ver("no se responde si no está devuelto", (await E(T.N1, e1.id, "responder", { texto: "otra" }))[0] === 409);
[s, r] = await E(T.N2, e1.id, "liberar"); ver("libera", r.estado === "PENDIENTE" && !r.atiende_nombre && !r.tomado_en, r); ver("comenta", (await E(T.N1, e1.id, "comentar", { texto: "Dato adicional" }))[1].notas.at(-1).texto === "Dato adicional");
[s, r] = await E(T.N2B, e1.id, "resolver", { texto: "La IP es del proveedor: falso positivo" }); ver("resuelve", s === 200 && r.estado === "RESUELTO" && r.atiende_nombre === "Escala N2B" && r.conclusion.includes("falso positivo") && r.resuelto_en, r);
ver("la conclusión queda en la alerta", (await j(T.N1, "/casos/" + wa.id))[1].seguimientos.some((x) => x.comentario.startsWith("ESC-0001 resuelto por Escala N2B"))); ver("resuelto no se modifica", (await E(T.N1, e1.id, "comentar", { texto: "tarde" }))[0] === 409 && (await E(T.N2, e1.id, "tomar"))[0] === 409);
[s, r] = await j(T.N1, "/escalamientos/traer", "POST"); ver("GLPI sin activar", s === 400, r);

// ---------- configuración
[s, r] = await conf({ glpi_escal_activo: true, glpi_escal_texto: "", glpi_escal_categoria_id: null }); ver("exige texto o categoría", s === 422, r); ver("texto muy corto", (await conf({ glpi_escal_activo: true, glpi_escal_texto: "N2" }))[0] === 422);
ver("categoría distinta de la de alertas", (await conf({ glpi_escal_activo: true, glpi_escal_texto: "Escalamiento N2", glpi_escal_categoria_id: 30, glpi_alertas_categoria_id: 30 }))[0] === 422); ver("el N1 no configura", (await j(T.N1, "/config/glpi", "PUT", { valores: { glpi_escal_activo: false }, borrar: [] }))[0] === 403);
[s, r] = await conf({ glpi_escal_activo: true, glpi_escal_texto: "Escalamiento N2", glpi_escal_categoria_id: 31, glpi_escal_grupo_id: 4, glpi_alertas_categoria_id: null, glpi_escal_minutos: 60, glpi_alertas_activo: true, glpi_alertas_texto: "SIEM" }); ver("activa la conexión", s === 200, r);
sim("/_poner/varios/si");

// ---------- de la plataforma a GLPI
[s, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wa.id, motivo, prioridad: "Crítica" }); const e2 = r; let t = glpi().propios[r.glpi_ticket_id];
ver("crea el ticket en la entidad del cliente, con grupo y categoría", s === 201 && t && t.entities_id === 501 && t._groups_id_assign === 4 && t.itilcategories_id === 31 && t.urgency === 5, t); ver("título con el escalamiento y la alerta", t?.name === `Escalamiento N2 ESC-0002 [${wa.numero}] ESA - Fuerza bruta - SIEM`, t?.name);
ver("contenido escapado", t?.content.includes("&lt;b&gt;si la IP") && !t.content.includes("<b>si la IP") && t.content.includes("Escala N1"), t?.content); ver("sigue pendiente aunque GLPI lo ponga «en curso» por el grupo", r.estado === "PENDIENTE" && r.glpi_estado === 2, r);
await j(T.N1, "/escalamientos/traer", "POST"); [, r] = await j(T.N1, "/escalamientos/" + e2.id); ver("traerlo no lo cambia ni lo duplica", r.estado === "PENDIENTE" && r.notas.length === 1 && sql("select count(*) from escalamientos") === "2", r.notas);
[s, r] = await j(T.N1, "/alertas/traer", "POST"); ver("la bandeja de alertas del SIEM lo salta", s === 200 && sql(`select count(*) from alertas where glpi_ticket_id=${e2.glpi_ticket_id}`) === "0", r);
await E(T.N2, e2.id, "tomar"); [, r] = await E(T.N2, e2.id, "devolver", { texto: "Falta el <equipo>" }); ver("devuelto: el ticket queda en espera", r.glpi_estado === 4 && glpi().propios[e2.glpi_ticket_id].status === 4 && !r.notas.some((x) => x.por_publicar), r);
ver("publica los comentarios escapados y con autor", pets("/ITILFollowup").some((x) => x.cuerpo.includes("Falta el &lt;equipo&gt;") && x.cuerpo.includes("Escala N2")), pets("/ITILFollowup").at(-1));
[, r] = await E(T.N1, e2.id, "responder", { texto: "Es SRV-01" }); ver("respondido: vuelve a en curso", r.estado === "EN_ATENCION" && r.glpi_estado === 2, r); await j(T.N1, "/escalamientos/traer", "POST"); [, r] = await j(T.N1, "/escalamientos/" + e2.id); ver("no trae de vuelta lo que publicó la plataforma", !r.notas.some((x) => x.tipo === "glpi") && r.estado === "EN_ATENCION", r.notas);
[, r] = await E(T.N2, e2.id, "resolver", { texto: "Bloqueada en el firewall" }); ver("resuelto: solución en el ticket", r.estado === "RESUELTO" && r.glpi_estado === 5 && pets("/ITILSolution").at(-1)?.cuerpo.includes("Bloqueada en el firewall"), r);
const notas = r.notas.length; await j(T.N1, "/escalamientos/traer", "POST"); ver("y no se repite al sincronizar", (await j(T.N1, "/escalamientos/" + e2.id))[1].notas.length === notas && sql(`select count(*) from seguimientos where caso_id=${wa.id} and comentario like 'ESC-0002 resuelto%'`) === "1");

// ---------- de GLPI a la plataforma
const [n1, n2, sin, dos, otro, viejo, porCat, anulado, sinEnt] = [9301, 9302, 9303, 9304, 9305, 9306, 9307, 9308, 9309];
ticket(n1, 501, `Escalamiento N2 [${wa.numero}] revisar SIEM`); enGlpi("crea", n1, 5); ticket(sin, 501, "Escalamiento N2 sin número"); ticket(dos, 501, `escalamiento n2 ${wa.numero} y ${wb.numero}`); ticket(otro, 501, `Escalamiento N2 ${wb.numero}`);
ticket(viejo, 501, "Escalamiento N2 WX9999999"); ticket(porCat, 502, `Validar ${wb.numero.replace("WX", "wx-")}`); enGlpi("categoria", porCat, 0, "31"); ticket(anulado, 501, `Escalamiento N2 ${wc.numero}`); ticket(sinEnt, 777, `Escalamiento N2 ${wb.numero}`); ticket(n2, 501, "SIEM - Alerta normal");
[s, r] = await j(T.N1, "/escalamientos/traer", "POST"); ver("trae los nuevos", s === 200 && r.nuevos === 8 && r.errores === 0, r);
const L = Object.fromEntries((await j(T.N1, "/escalamientos?vista=todos"))[1].items.map((x) => [x.glpi_ticket_id, x])), g1 = L[n1];
ver("enlaza por el número del título", g1.caso_numero === wa.numero && g1.cliente.codigo === "ESA" && g1.origen === "glpi" && g1.creador_nombre === "Escala N1", g1); ver("quien lo crea no cuenta como el N2 que lo atiende", g1.estado === "PENDIENTE" && !g1.atiende_nombre, g1);
ver("sin número", L[sin].caso_id === null && L[sin].cliente.codigo === "ESA" && /no trae el número/.test(L[sin].sin_enlace), L[sin]); ver("varias alertas: no adivina", L[dos].caso_id === null && /varias/.test(L[dos].sin_enlace), L[dos]);
ver("alerta de otro cliente: no se enlaza", L[otro].caso_id === null && /es de ESB/.test(L[otro].sin_enlace) && L[otro].cliente.codigo === "ESA", L[otro]); ver("alerta inexistente", /no existe/.test(L[viejo].sin_enlace)); ver("alerta anulada", /anulado/.test(L[anulado].sin_enlace));
ver("se reconoce por la categoría y «wx-»", L[porCat].caso_numero === wb.numero, L[porCat]); ver("entidad sin cliente: el cliente sale de la alerta", L[sinEnt].cliente?.codigo === "ESB", L[sinEnt]);
await j(T.N1, "/alertas/traer", "POST"); ver("alertas: entra la del SIEM y no el escalamiento", sql(`select string_agg(glpi_ticket_id::text, ',') from alertas where glpi_ticket_id in (${n1},${n2})`) === String(n2));
[s, r] = await E(T.N1, L[otro].id, "enlazar", { numero: wb.numero }); ver("a mano tampoco se mezcla el cliente", s === 422 && /es de ESB/.test(r.detail), r); ver("no se resuelve sin alerta", (await E(T.N2, L[sin].id, "resolver", { texto: "listo" }))[0] === 409);
ver("número no válido", (await E(T.N1, L[sin].id, "enlazar", { numero: "1234" }))[0] === 422); [s, r] = await E(T.N1, L[sin].id, "enlazar", { numero: wa.numero.toLowerCase() }); ver("enlace a mano", s === 200 && r.caso_numero === wa.numero && !r.sin_enlace, r); ver("un N1 no cambia un enlace hecho", (await E(T.N1, L[sin].id, "enlazar", { numero: wa.numero }))[0] === 409);
enGlpi("titulo", otro, 0, `Escalamiento N2 ${wa.numero}`); enGlpi("seguimiento", n1, 6, "<p>Lo estoy <i>revisando</i></p>"); enGlpi("tecnico", n1, 6); await j(T.N1, "/escalamientos/traer", "POST");
ver("corregido el título en GLPI, se enlaza", (await j(T.N1, "/escalamientos/" + L[otro].id))[1].caso_numero === wa.numero); [, r] = await j(T.N1, "/escalamientos/" + g1.id);
ver("un N2 lo toma en GLPI", r.estado === "EN_ATENCION" && r.atiende_nombre === "Escala N2" && r.atiende_id === U.N2.id, r); ver("trae el comentario en texto", r.notas.some((x) => x.tipo === "glpi" && x.texto === "Lo estoy revisando"), r.notas);
sim(`/_estado/${n1}/4`); await j(T.N1, "/escalamientos/traer", "POST"); ver("en espera: devuelto", (await j(T.N1, "/escalamientos/" + g1.id))[1].estado === "DEVUELTO"); sim(`/_estado/${n1}/2`); await j(T.N1, "/escalamientos/traer", "POST"); ver("en curso: otra vez en atención", (await j(T.N1, "/escalamientos/" + g1.id))[1].estado === "EN_ATENCION");
enGlpi("solucion", n1, 9, "<p>Es un <b>falso positivo</b></p>"); await j(T.N1, "/escalamientos/traer", "POST"); [, r] = await j(T.N1, "/escalamientos/" + g1.id);
ver("resuelto en GLPI: trae la conclusión", r.estado === "RESUELTO" && r.conclusion === "Es un falso positivo" && r.notas.at(-1).autor_nombre === "Persona Externa", r); ver("también queda en la alerta", (await j(T.N1, "/casos/" + wa.id))[1].seguimientos.some((x) => x.comentario.includes("resuelto en GLPI por Persona Externa: Es un falso positivo")));
sim(`/_estado/${n1}/2`); await j(T.N1, "/escalamientos/traer", "POST"); [, r] = await j(T.N1, "/escalamientos/" + g1.id); ver("reabierto en GLPI", r.estado === "EN_ATENCION" && !r.conclusion && !r.resuelto_en, r);
sim(`/_estado/${n1}/6`); [, r] = await E(T.N1, g1.id, "comentar", { texto: "¿Novedades?" }); ver("si ya se cerró en GLPI no se reabre desde aquí", r.estado === "RESUELTO" && glpi().tickets[n1].status === 6, r);

// ---------- fallas de GLPI: nada se pierde ni se duplica
sim("/_poner/glpi/no"); [s, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wb.id, motivo }); const e3 = r; ver("GLPI caído: el escalamiento queda guardado", s === 201 && r.glpi_ticket_id === null && r.glpi_error, r);
[s, r] = await E(T.N2, e3.id, "tomar"); ver("y se puede seguir trabajando", s === 200 && r.estado === "EN_ATENCION" && r.notas.at(-1).por_publicar, r); [s, r] = await j(T.N1, "/escalamientos/traer", "POST"); ver("la búsqueda cuenta los errores", s === 502 || r.errores > 0, r);
sim("/_poner/glpi/si"); [s, r] = await E(T.N1, e3.id, "glpi"); ver("reintentar publica todo", s === 200 && r.glpi_ticket_id && !r.glpi_error && r.glpi_estado === 2 && !r.notas.some((x) => x.por_publicar), r);
sim("/_poner/perder/si"); const cuantos = Object.keys(glpi().propios).length; [, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wb.id, motivo }); ver("respuesta perdida: queda el error", r.glpi_ticket_id === null && r.glpi_error, r);
await j(T.N1, "/escalamientos/traer", "POST"); const d4 = sql(`select count(*) from escalamientos where caso_id=${wb.id} and numero='${r.numero}'`), [, r4] = await j(T.N1, "/escalamientos/" + r.id); ver("se recupera sin duplicar el ticket ni el escalamiento", Object.keys(glpi().propios).length === cuantos + 1 && d4 === "1" && r4.glpi_ticket_id && !r4.glpi_error && sql(`select count(*) from escalamientos where caso_id=${wb.id} and origen='glpi'`) === "2", r4);
await conf({ glpi_escal_entidad_id: 600 }); [, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wa.id, motivo }); ver("entidad aparte", glpi().propios[r.glpi_ticket_id]?.entities_id === 600 && r.cliente.codigo === "ESA", r); const aparte = r;

ticket(9310, 501, `Escalamiento N2 ESC-0777 [${wa.numero}] ESA - de otra instalación`); enGlpi("crea", 9310, 7); [, r] = await j(T.N1, "/escalamientos/traer", "POST"); ver("no trae los de otra instalación con el mismo GLPI", r.nuevos === 0 && sql("select count(*) from escalamientos where glpi_ticket_id=9310") === "0", r);

// otra instalación ya usó el próximo número con otra alerta: al reintentar no se toma ese ticket
const sig = "ESC-" + String(+sql("select ultimo from consecutivos where servicio='ESC'") + 1).padStart(4, "0"), ajeno = Math.max(...Object.keys(glpi().propios).map(Number));
const nombreAjeno = glpi().propios[ajeno].name; enGlpi("titulo", ajeno, 0, `Escalamiento N2 ${sig} [WX8888888] OTRA`); sim("/_poner/glpi/no"); [, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wb.id, motivo }); sim("/_poner/glpi/si");
[, r] = await E(T.N1, r.id, "glpi"); ver("no adopta el ticket de otra instalación", r.numero === sig && r.glpi_ticket_id && r.glpi_ticket_id !== ajeno && glpi().propios[r.glpi_ticket_id].name.includes(wb.numero), r); enGlpi("titulo", ajeno, 0, nombreAjeno);

// ---------- a la vez: solo uno lo toma
[s, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wa.id, motivo }); const v = await Promise.all([T.N2, T.N2B].map((x) => E(x, r.id, "tomar"))); ver("dos N2 a la vez: gana uno", v.map((x) => x[0]).sort().join() === "200,409", v.map((x) => x[0]));

// ---------- lista, filtros, tiempos
[, r] = await j(T.N1, "/escalamientos"); ver("primero la mayor prioridad", r.items.every((x, i, l) => !i || ["Crítica", "Alta", "Media", "Baja"].indexOf(l[i - 1].prioridad) <= ["Crítica", "Alta", "Media", "Baja"].indexOf(x.prioridad)) && r.items.every((x) => x.estado !== "RESUELTO"));
const tot = r.resumen; ver("el resumen suma lo abierto", tot.pendientes + tot.en_atencion + tot.devueltos === r.total && tot.sin_enlazar === (await j(T.N1, "/escalamientos?vista=sin_enlazar"))[1].total && tot.promedio_tomar !== null, tot);
ver("por cliente", (await j(T.N1, `/escalamientos?vista=todos&cliente_id=${cb.id}`))[1].items.every((x) => x.cliente.codigo === "ESB")); ver("por alerta y por número", (await j(T.N1, `/escalamientos?vista=todos&q=${wb.numero}`))[1].total > 0 && (await j(T.N1, "/escalamientos?vista=todos&q=ESC-0002"))[1].total === 1 && (await j(T.N1, `/escalamientos?vista=todos&caso_id=${wb.id}`))[1].items.every((x) => x.caso_id === wb.id));
ver("solo los míos", (await j(T.N2B, "/escalamientos?vista=todos&mios=true"))[1].items.every((x) => x.atiende_id === U.N2B.id || x.creador_id === U.N2B.id));

// ---------- es interno y no cuenta como caso
ver("las cifras de casos y del tablero no cambian", await cifras() === antes); const nt = JSON.stringify((await j(T.N1, `/casos/${wa.id}/notificacion`))[1]) + JSON.stringify((await j(T.N1, `/casos/${wa.id}/correo`))[1]); ver("no sale en la notificación ni en el correo al cliente", !/ESC-0|escala(do|miento) a N2|falso positivo/i.test(nt));
const av = sql("select string_agg(asunto || cuerpo || para::text, ' ') from avisos where tipo='escalamiento'"); ver("avisos sin el texto del escalamiento", !/tesorería|falso positivo|si la IP|equipo/.test(av), av.slice(0, 300));
[s, r] = await j(A, "/usuarios/" + U.N2B.id, "DELETE"); ver("un usuario con escalamientos no se elimina", s === 409 && /escalamiento/.test(r.detail), r);
if (bitacora) { /* el bloqueo de «Reemplazar» usa un caso importado */
  const imp = sql("select id from casos where origen='migracion' and anulado_en is null order by id limit 1"); if (imp) { await j(T.N1, "/escalamientos", "POST", { caso_id: +imp, motivo }); const fd = new FormData(); fd.append("archivo", new Blob([fs.readFileSync(bitacora)]), "b.xlsx"); fd.append("modo", "reemplazar");
    const x = await fetch(B + "/importaciones?modo=reemplazar", { method: "POST", headers: { Authorization: "Bearer " + A }, body: fd }), y = await x.text(); ver("«Reemplazar» no borra casos con escalamientos", !x.ok && /escalamientos a N2|evaluación|adjuntos|anulados/.test(y), y.slice(0, 200)); } }

sim("/_poner/varios/no"); await conf({ glpi_escal_activo: false, glpi_escal_entidad_id: null, glpi_escal_categoria_id: null, glpi_escal_grupo_id: null });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
process.exit(f ? 1 : 0);
