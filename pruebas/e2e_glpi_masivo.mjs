// Envío masivo a GLPI de los casos sin ticket: solo el administrador. Requiere el simulador; va casi al final porque agrega casos.
// Argumentos: puerto, .env
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const py = (c) => dk("exec", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-c", c).trim();
const sim = (r) => py(`import httpx;print(httpx.get('http://sim:9000${r}').text)`);
const sql = (q) => dk("exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`).trim();
const G = () => JSON.parse(sim("/_glpi")), pet = () => JSON.parse(sim("/_ver")).peticiones;
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 600)); } };
const A = await ent("admin", pw), T = {};
for (const r of ["N1", "N2", "N3", "LIDER", "CISO"]) { const u = "gma." + r.toLowerCase(); await j(A, "/usuarios", "POST", { usuario: u, nombre: "Gma " + r, rol: r, password: P }); T[r] = await ent(u, P); }
await j(A, "/config/glpi", "PUT", { borrar: [], valores: { glpi_url: "http://sim:9000/apirest.php", glpi_app_token: "app-bueno", glpi_user_token: "user-bueno", glpi_sync_minutos: 0,
  glpi_resolver_al_cerrar: true, glpi_alertas_activo: false, glpi_estado_con_retro: 10, glpi_estado_sin_retro: 2 } });
sim("/_poner/glpi/si"); sim("/_poner/varios/si");
const cl = (await j(A, "/clientes", "POST", { codigo: "GMA", nombre: "Cliente masivo", servicio_noc: true, glpi_entidad_id: 5050 }))[1];
const sinEnt = (await j(A, "/clientes", "POST", { codigo: "GMB", nombre: "Cliente sin entidad" }))[1];
const base = { servicio: "SOC", cliente_id: cl.id, alerta: "Prueba masivo", criticidad: "Alta", resumen_ejecutivo: "r", analisis: "a", acciones_recomendadas: "x", fecha_evento: new Date(Date.now() - 600e3).toISOString() };
const nuevo = async (x = {}) => (await j(A, "/casos", "POST", { ...base, ...x }))[1];
const caso = async (id) => (await j(A, "/casos/" + id))[1];
const enviar = (d) => j(A, "/glpi/masivo", "POST", { cliente_id: cl.id, ...d });
const fin = async () => { for (let i = 0; i < 600; i++) { const [, r] = await j(A, "/glpi/masivo/estado"); if (!r.activo) return r; await new Promise((ok) => setTimeout(ok, 200)); } return { resultado: "no terminó" }; };
const propios = () => Object.values(G().propios).filter((t) => t.entities_id === 5050);
let s, r;

// ---------- casos: sin retroalimentación (con evidencia), con retroalimentación, cerrado, anulado y de un cliente sin entidad
const c1 = await nuevo(), c2 = await nuevo(), c3 = await nuevo(), c4 = await nuevo(); await nuevo({ cliente_id: sinEnt.id });
sql(`update casos set fecha_bitacora='2026-08-03', fecha_evento='2026-08-03 15:00+00', fecha_reporte='2026-08-03 15:20+00' where id=${c1.id}`);
sql(`update casos set estado='CON_RETRO' where id=${c2.id}`); sql(`update casos set estado='CERRADO' where id=${c3.id}`);
[s] = await j(A, `/casos/${c4.id}/anular`, "POST", { motivo: "Prueba de envío masivo" }); ver("anula uno", s === 200);
const img = Buffer.from(py("import io,base64;from PIL import Image\nb=io.BytesIO();Image.new('RGB',(320,200),(9,90,200)).save(b,'PNG');print(base64.b64encode(b.getvalue()).decode())"), "base64");
const fd = new FormData(); fd.append("archivos", new Blob([img]), "evidencia.png"); fd.append("tipo", "EVIDENCIA");
ver("evidencia", (await fetch(`${B}/casos/${c1.id}/adjuntos`, { method: "POST", headers: { Authorization: "Bearer " + A }, body: fd })).status === 201);

// ---------- permisos: solo el administrador
for (const k of ["N1", "N2", "N3", "LIDER", "CISO"]) {
  const x = [(await j(T[k], "/glpi/masivo"))[0], (await j(T[k], "/glpi/masivo", "POST", {}))[0], (await j(T[k], "/glpi/masivo/estado"))[0], (await j(T[k], "/glpi/masivo/detener", "POST"))[0]];
  ver(`${k} no puede`, x.every((v) => v === 403), x);
}

// ---------- vista previa
[s, r] = await j(A, `/glpi/masivo?cliente_id=${cl.id}`);
ver("cuenta los vigentes sin ticket", s === 200 && r.pendientes === 3 && r.por_estado.SIN_RETRO === 1 && r.por_estado.CON_RETRO === 1 && r.por_estado.CERRADO === 1, r);
[s, r] = await j(A, "/glpi/masivo"); ver("avisa los clientes sin entidad", s === 200 && r.sin_entidad.some((x) => x.codigo === "GMB" && x.casos === 1), r);
[s, r] = await j(A, `/glpi/masivo?cliente_id=${cl.id}&desde=2026-08-01&hasta=2026-08-31`); ver("por fechas", r.pendientes === 1, r);
ver("la vista previa no crea nada", propios().length === 0);

// ---------- prueba con uno: el más antiguo, con la fecha del caso y sin correos de GLPI
const antes = pet().length;
[s, r] = await enviar({ limite: 1 }); ver("inicia", s === 200 && r.total === 1, r); r = await fin();
ver("crea solo uno", r.creados === 1 && r.errores === 0 && r.con_novedad === 0 && r.resultado === "Terminado" && propios().length === 1, r);
let x = await caso(c1.id), p = propios()[0] || {};
ver("el más antiguo, con su ticket y estado", x.glpi_ticket_id === p.id && x.glpi_estado === 2 && !x.glpi_error, [x.glpi_ticket_id, x.glpi_estado, x.glpi_error]);
ver("con la fecha del caso en hora de Colombia", p.date === "2026-08-03 10:20:00", p.date);
ver("con la evidencia", /document\.send\.php/.test(p.content || ""), p.content?.slice(0, 200));
const cambios = pet().slice(antes).filter((q) => ["POST", "PUT"].includes(q.metodo) && q.ruta.includes("/apirest.php/") && !q.ruta.endsWith("/Document"));
ver("todo va sin correos de GLPI", cambios.length >= 4 && cambios.every((q) => q.metodo === "PUT" && q.cuerpo.length >= 2000 || q.cuerpo.includes('"_disablenotif"')), cambios.map((q) => [q.metodo, q.ruta, q.cuerpo.slice(-80)]));
const doc = pet().slice(antes).find((q) => q.ruta.endsWith("/Document"));
ver("el documento se vincula aparte (junto avisaría por correo)", doc && !doc.cuerpo.includes('"items_id"') && cambios.some((q) => q.ruta.endsWith("/Document_Item")), doc?.cuerpo.slice(0, 300));

// ---------- los demás
[s, r] = await enviar({}); r = await fin(); ver("envía los que faltan", r.creados === 2 && r.errores === 0, r);
const [x2, x3, x4] = [await caso(c2.id), await caso(c3.id), await caso(c4.id)];
ver("con retroalimentación → Aprobación", x2.glpi_estado === 10, x2.glpi_estado); ver("cerrado → Resuelto", x3.glpi_estado === 5 && !x3.glpi_error, [x3.glpi_estado, x3.glpi_error]);
ver("el anulado no se envía", x4.glpi_ticket_id === null);
[s, r] = await enviar({}); ver("sin pendientes no hace nada", s === 409 && /No hay casos/.test(r.detail) && propios().length === 3, r);

// ---------- plantilla del NOC: sin los recuadros que su bitácora no tiene (2026-12-15)
const html = async (id) => (await j(A, `/casos/${id}/notificacion`))[1], enTicket = async (id) => { const t = (await caso(id)).glpi_ticket_id; return propios().find((q) => q.id === t)?.content || ""; };
const SOLO_SOC = [">Técnica<", ">Táctica<", ">Resumen ejecutivo<", ">Geolocalización<", ">Fuente que reporta<", ">Detalles del evento (LOG)<"];
const noc = await nuevo({ servicio: "NOC", alerta: "Connection is down", analisis: "Se perdió la conexión", acciones_recomendadas: "Revisar el enlace" });
const noc2 = await nuevo({ servicio: "NOC", tecnica: "Disponibilidad", resumen_ejecutivo: "Resumen NOC", log_evento: "linea del log", reporting_ip: "192.0.2.9" });
sql(`update casos set resumen_ejecutivo=null where id=${noc.id}`);   // como los importados: la bitácora NOC no trae resumen
let h = await html(noc.id);
ver("NOC: sin los recuadros del SOC", noc.servicio === "NOC" && !SOLO_SOC.some((q) => h.html.includes(q)) && !/Técnica|Geolocalización/.test(h.texto), h.texto);
ver("NOC: con los suyos, y Evidencias en el correo", [">Análisis de seguridad<", ">Evidencias<", ">Acciones de seguridad recomendadas<", "Se perdió la conexión", "Revisar el enlace", ">Fecha<"].every((q) => h.html.includes(q)), h.html.slice(0, 300));
h = await html(noc2.id); ver("NOC: si el analista los llena, salen", SOLO_SOC.every((q) => h.html.includes(q)) && ["Disponibilidad", "Resumen NOC", "linea del log", "192.0.2.9"].every((q) => h.html.includes(q)));
h = await html(c2.id); ver("SOC: la plantilla del correo sigue completa", [...SOLO_SOC, ">Evidencias<"].every((q) => h.html.includes(q)));
await enviar({}); await fin(); let tk = await enTicket(noc.id);
ver("el ticket NOC no lleva recuadros vacíos", tk.includes("Se perdió la conexión") && tk.includes("Revisar el enlace") && ![...SOLO_SOC, ">Evidencias<"].some((q) => tk.includes(q)), tk.slice(0, 400));
tk = await enTicket(c1.id); ver("el ticket SOC conserva lo suyo y su evidencia", [">Técnica<", ">Resumen ejecutivo<", ">Evidencias<", "document.send.php"].every((q) => tk.includes(q)) && !tk.includes(">Detalles del evento (LOG)<"), tk.slice(0, 400));
// reescribir la plantilla de tickets ya enviados
const guion = (...a) => { try { return dk("exec", "-w", "/srv", "soc-prueba-api-1", "python", "-m", "scripts.glpi_plantilla", ...a); } catch (e) { return String(e.stdout); } };
sql(`update casos set analisis='Análisis corregido' where id in (${noc.id}, ${c1.id}, ${c2.id})`);
let g1 = guion(noc.numero, c1.numero); ver("sin --aplicar no cambia nada", /No se cambió nada/.test(g1) && !(await enTicket(noc.id)).includes("Análisis corregido"), g1);
const a3 = pet().length; g1 = guion(noc.numero.toLowerCase(), c1.numero, "WX0", "--aplicar");
ver("reescribe la plantilla y conserva la evidencia", (await enTicket(noc.id)).includes("Análisis corregido") && /Análisis corregido[^]*document\.send\.php/.test(await enTicket(c1.id)) && /WX0 +no existe/.test(g1), g1);
ver("solo la descripción y sin correos", pet().slice(a3).filter((q) => ["POST", "PUT"].includes(q.metodo)).every((q) => q.metodo === "PUT" && !q.cuerpo.includes('"status"') && (q.cuerpo.length >= 2000 || q.cuerpo.includes('"_disablenotif"'))), pet().slice(a3).map((q) => [q.metodo, q.ruta]));
{ const t = (await caso(c2.id)).glpi_ticket_id, t1 = (await caso(noc2.id)).glpi_ticket_id; sql(`update casos set glpi_ticket_id=${t1} where id=${c2.id}`); g1 = guion(c2.numero, "--aplicar"); sql(`update casos set glpi_ticket_id=${t} where id=${c2.id}`);
  ver("no toca un ticket que no es del caso", /no lo creó la plataforma/.test(g1) && !(await enTicket(noc2.id)).includes("Análisis corregido"), g1); }

// ---------- GLPI crea el ticket pero no alcanza a responder: no se duplica
const c5 = await nuevo(); sim("/_poner/perder/si");
await enviar({}); r = await fin(); x = await caso(c5.id);
ver("queda como falla, sin ticket", r.errores === 1 && r.fallas[0]?.caso === c5.numero && x.glpi_ticket_id === null && /504/.test(x.glpi_error || ""), [r, x.glpi_error]);
const cuantos = propios().length; await enviar({}); r = await fin(); x = await caso(c5.id);
ver("al repetir usa el que ya existía", r.creados === 1 && x.glpi_ticket_id > 8000 && !x.glpi_error && propios().length === cuantos, [r, x.glpi_ticket_id, propios().length, cuantos]);
ver("y lo dice en el historial", x.seguimientos.some((q) => /encontrado en GLPI/.test(q.comentario)), x.seguimientos);

// ---------- con correos de GLPI si el administrador lo pide
await nuevo(); const a2 = pet().length; await enviar({ notificar: true }); await fin();
ver("con correos: sin la marca", pet().slice(a2).some((q) => q.ruta.endsWith("/Ticket")) && !pet().slice(a2).some((q) => (q.cuerpo || "").includes("_disablenotif")));

// ---------- muchos casos: detener, uno a la vez y GLPI caído
sql(`insert into casos (numero, servicio, cliente_id, alerta, criticidad, estado, origen, fecha_evento, fecha_bitacora) select 'GM'||g, 'SOC', ${cl.id}, 'Lote '||g, 'Media', 'SIN_RETRO', 'app', now(), current_date from generate_series(1000,1299) g`);
[s, r] = await enviar({}); ver("inicia el lote", s === 200 && r.total === 300, r);
[s, r] = await enviar({}); ver("no se pueden hacer dos a la vez", s === 409 && /en curso/.test(r.detail), r);
await j(A, "/glpi/masivo/detener", "POST"); r = await fin();
ver("se detiene", r.resultado === "Detenido por el administrador" && r.creados < 300, r);
[, r] = await j(A, `/glpi/masivo?cliente_id=${cl.id}`); const hechos = Number(sql("select count(*) from casos where numero like 'GM1%' and glpi_ticket_id is not null"));
ver("lo enviado queda y lo demás sigue pendiente", r.pendientes === 300 - hechos, [r.pendientes, hechos]);
sim("/_poner/glpi/no"); await enviar({}); r = await fin();
ver("con GLPI caído se detiene a las 5 fallas", r.errores === 5 && r.creados === 0 && /5 fallas seguidas/.test(r.resultado), r);
sim("/_poner/glpi/si"); await enviar({}); r = await fin();
ver("al volver GLPI termina todo", r.resultado === "Terminado" && r.errores === 0 && r.creados === 300 - hechos, r);
const conTicket = Number(sql(`select count(*) from casos where cliente_id=${cl.id} and glpi_ticket_id is not null`));
ver("ningún ticket repetido", Number(sql(`select count(distinct glpi_ticket_id) from casos where cliente_id=${cl.id}`)) === conTicket && propios().length === conTicket, [conTicket, propios().length]);
const au = sql("select string_agg(detalle, ' | ') from auditoria where objeto='casos a GLPI (masivo)'");
ver("queda en la auditoría", /inicio: 300 casos; GMA, sin correos de GLPI/.test(au) && /Terminado: 1 tickets de 1 casos/.test(au), au);

sim("/_poner/varios/no"); sql(`update casos set anulado_en=now(), anulado_por='prueba', anulado_motivo='prueba' where cliente_id in (${cl.id}, ${sinEnt.id})`);
for (const c of [cl, sinEnt]) await j(A, `/clientes/${c.id}/estado`, "PATCH", { activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
