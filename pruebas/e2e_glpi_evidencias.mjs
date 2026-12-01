// Evidencias con descripción en el ticket GLPI y estado del ticket según el del caso. Requiere el simulador; va después de e2e_alertas.
// Argumentos: puerto, .env, carpeta de pruebas
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env, S] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });
const py = (c) => dk("exec", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-c", c).trim();
const sim = (r) => py(`import httpx;print(httpx.get('http://sim:9000${r}').text)`);
const G = () => JSON.parse(sim("/_glpi")), pet = () => JSON.parse(sim("/_ver")).peticiones;
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 500)); } };
const A = await ent("admin", pw), T = {};
for (const r of ["N1", "LIDER"]) { const u = "gev." + r.toLowerCase(); await j(A, "/usuarios", "POST", { usuario: u, nombre: "Gev " + r, rol: r, password: P }); T[r] = await ent(u, P); }
const put = (valores) => j(T.LIDER, "/config/glpi", "PUT", { valores, borrar: [] });
await put({ glpi_url: "http://sim:9000/apirest.php", glpi_app_token: "app-bueno", glpi_user_token: "user-bueno", glpi_sync_minutos: 0, glpi_resolver_al_cerrar: true, glpi_alertas_activo: false });
const cl = (await j(A, "/clientes", "POST", { codigo: "GEV", nombre: "Cliente evidencias", glpi_entidad_id: 4040 }))[1];
const base = { servicio: "SOC", cliente_id: cl.id, alerta: "Prueba evidencias GLPI", criticidad: "Alta", resumen_ejecutivo: "r", analisis: "a", acciones_recomendadas: "x", fecha_evento: new Date(Date.now() - 600e3).toISOString() };
// tres imágenes distintas (la plataforma quita metadatos: añadir bytes no basta)
const [img, otra, tercera] = py("import io,base64;from PIL import Image\nfor c in [(200,30,30),(30,200,30),(30,30,200)]:\n b=io.BytesIO();Image.new('RGB',(320,200),c).save(b,'PNG');print(base64.b64encode(b.getvalue()).decode())")
  .split("\n").map(x => Buffer.from(x.trim(), "base64"));
const subir = async (t, id, lista, tipo = "EVIDENCIA") => {
  const fd = new FormData(); lista.forEach(([nom, d, desc]) => { fd.append("archivos", new Blob([d]), nom); if (desc !== undefined) fd.append("descripciones", desc); }); fd.append("tipo", tipo);
  const r = await fetch(`${B}/casos/${id}/adjuntos`, { method: "POST", headers: { Authorization: "Bearer " + t }, body: fd }); return [r.status, await r.json().catch(() => null)];
};
const estado = async (t, id, e) => { const fd = new FormData(); fd.append("estado", e); const r = await fetch(`${B}/casos/${id}/estado`, { method: "POST", headers: { Authorization: "Bearer " + t }, body: fd }); return [r.status, await r.json().catch(() => null)]; };
let s, r;

// ---------- configuración: valores por defecto
const cfg = (await j(A, "/config"))[1], campo = (k) => JSON.stringify(cfg).includes(`"${k}"`);
ver("estados en Configuración → GLPI", campo("glpi_estado_con_retro") && campo("glpi_estado_sin_retro"));
ver("por defecto: Aprobación y En curso (asignado)", py("from app.config import settings as s;print(s.glpi_estado_con_retro, s.glpi_estado_sin_retro)") === "10 2");
[s] = await put({ glpi_estado_con_retro: 7 }); ver("solo estados de la lista", s === 422);

// ---------- descripción de las evidencias
const c = (await j(T.N1, "/casos", "POST", base))[1];
[s, r] = await subir(T.N1, c.id, [["firewall.png", img, "  Regla del firewall que bloqueó la IP  "], ["sin_texto.png", otra, ""]]);
ver("sube evidencias con descripción", s === 201 && r.adjuntos.find(a => a.nombre === "firewall.png")?.descripcion === "Regla del firewall que bloqueó la IP" && r.adjuntos.find(a => a.nombre === "sin_texto.png")?.descripcion === null, r);
[s, r] = await subir(T.N1, c.id, [["acta.txt", "texto de prueba", "no aplica"]], "ADJUNTO"); ver("adjunto aparte", s === 201);
[s, r] = await subir(T.N1, c.id, [["larga.png", tercera, "x".repeat(301)]]); ver("descripción de más de 300: rechazada", s === 422, r);
[s, r] = await subir(T.N1, c.id, [["b.txt", "texto", "dos"]]); ver("solo imágenes como evidencia", s === 422, r);
let pl = (await j(T.N1, `/casos/${c.id}/notificacion`))[1].html;
ver("la plantilla lleva la descripción bajo la imagen", pl.includes("Regla del firewall que bloqueó la IP</span>") && pl.includes('alt="Regla del firewall que bloqueó la IP"'), pl.slice(0, 200));
ver("y la imagen sin descripción, sin texto", (pl.match(/<img /g) || []).length === 2 && (pl.match(/font-size:13px;color:#333333/g) || []).length === 1);
ver("el correo también la lleva", (await j(T.N1, `/casos/${c.id}/correo`))[1].html.includes("Regla del firewall que bloqueó la IP</span>"));
const ev = (await j(T.N1, "/casos/" + c.id))[1].adjuntos.find(a => a.nombre === "sin_texto.png");
[s, r] = await j(T.N1, `/casos/${c.id}/adjuntos/${ev.id}`, "PATCH", { descripcion: "Consola del EDR" }); ver("agrega la descripción después", s === 200 && r.adjuntos.find(a => a.id === ev.id).descripcion === "Consola del EDR" && r.adjuntos.find(a => a.id === ev.id).incluir === true, r);
ver("queda en el historial", r.seguimientos.some(x => x.comentario === "sin_texto.png: descripción «Consola del EDR»"));
[s] = await j(T.N1, `/casos/${c.id}/adjuntos/${ev.id}`, "PATCH", { descripcion: "y".repeat(301) }); ver("PATCH: máximo 300", s === 422);
[s, r] = await j(T.N1, `/casos/${c.id}/adjuntos/${ev.id}`, "PATCH", { incluir: false }); ver("PATCH solo incluir conserva la descripción", s === 200 && r.adjuntos.find(a => a.id === ev.id).descripcion === "Consola del EDR");
await j(T.N1, `/casos/${c.id}/adjuntos/${ev.id}`, "PATCH", { incluir: true });

// ---------- crear el ticket: evidencias como documentos y en la plantilla; estado según el caso
const antesDocs = Object.keys(G().documentos).length;
[s, r] = await j(T.N1, `/casos/${c.id}/glpi`, "POST");
ver("ticket creado", s === 200 && r.glpi_ticket_id === 7001 && !r.glpi_error, r?.glpi_error ?? r);
ver("SIN RETROALIMENTACIÓN → En curso (asignado)", r.glpi_estado === 2 && G().propios["7001"].status === 2, [r.glpi_estado, G().propios["7001"]?.status]);
let g = G(), docs = Object.values(g.documentos).slice(antesDocs);
ver("sube solo las evidencias", docs.length === 2 && docs.every(d => d.itemtype === "Ticket" && d.items_id === 7001 && d.tipo === "image/png" && d.tamano > 100), docs);
ver("documento con la descripción como nombre", docs.some(d => d.name === "Regla del firewall que bloqueó la IP" && d.archivo === "firewall.png") && docs.some(d => d.name === "Consola del EDR"), docs);
const adj = r.adjuntos.filter(a => a.tipo === "EVIDENCIA");
ver("cada evidencia guarda su documento", adj.every(a => a.glpi_documento_id) && !r.adjuntos.find(a => a.tipo === "ADJUNTO").glpi_documento_id, r.adjuntos);
const cont = g.propios["7001"].content;
ver("la plantilla del ticket muestra las imágenes", adj.every(a => cont.includes(`/front/document.send.php?docid=${a.glpi_documento_id}&amp;itemtype=Ticket&amp;items_id=7001`)) && !cont.includes("data:"), cont.slice(0, 300));
ver("y sus descripciones", cont.includes("Regla del firewall que bloqueó la IP") && cont.includes("Consola del EDR"));
ver("historial del caso", r.seguimientos.some(x => x.comentario === "Evidencias en el ticket GLPI 7001: firewall.png, sin_texto.png") && r.seguimientos.some(x => x.comentario === "Estado del ticket 7001 en GLPI: Nuevo → En curso (asignado)"), r.seguimientos.map(x => x.comentario));

// ---------- cambio de estado del caso
[s, r] = await estado(T.N1, c.id, "CON_RETRO");
ver("CON RETROALIMENTACIÓN → Aprobación", s === 200 && r.glpi_estado === 10 && !r.glpi_error && G().propios["7001"].status === 10, [s, r?.glpi_estado, r?.glpi_error]);
ver("queda en el historial", r.seguimientos.at(-1).comentario === "Estado del ticket 7001 en GLPI: En curso (asignado) → Aprobación", r.seguimientos.at(-1));
[s, r] = await j(T.N1, "/casos/" + c.id, "PUT", { ...base, estado: "SIN_RETRO", glpi_ticket_id: 7001 });
ver("editar el caso también lo cambia", s === 200 && r.glpi_estado === 2 && G().propios["7001"].status === 2, [s, r?.glpi_estado, r?.detail]);
sim("/_poner/rechazo/si");
[s, r] = await estado(T.N1, c.id, "CON_RETRO");
ver("si GLPI no acepta el estado, el caso cambia y avisa", s === 200 && r.estado === "CON_RETRO" && r.glpi_estado === 2 && /no aceptó el estado «Aprobación»/.test(r.glpi_error || ""), [r?.estado, r?.glpi_estado, r?.glpi_error]);
sim("/_poner/rechazo/no");
await put({ glpi_estado_con_retro: 0 });
let puts = pet().filter(x => x.metodo === "PUT").length;
[s, r] = await estado(T.N1, c.id, "SIN_RETRO"); [s, r] = await estado(T.N1, c.id, "CON_RETRO");
ver("«No cambiar»: CON RETROALIMENTACIÓN no toca el ticket", s === 200 && G().propios["7001"].status === 2 && pet().filter(x => x.metodo === "PUT").length === puts, G().propios["7001"]);
await put({ glpi_estado_con_retro: 10 });

// ---------- evidencia nueva con el ticket ya creado
const segs = () => pet().filter(x => x.metodo === "POST" && x.ruta.endsWith("/ITILFollowup"));
const antesSeg = segs().length;
[s, r] = await subir(T.N1, c.id, [["nueva.png", tercera, "Captura del proxy"]]);
const nueva = r.adjuntos?.find(a => a.nombre === "nueva.png");
ver("evidencia nueva va a GLPI", s === 201 && nueva?.glpi_documento_id && !r.glpi_error && G().documentos[nueva.glpi_documento_id]?.name === "Captura del proxy", [r?.glpi_error, nueva]);
const sg = segs();
ver("con un seguimiento que la muestra", sg.length === antesSeg + 1 && sg.at(-1).cuerpo.includes(`docid=${nueva?.glpi_documento_id}`) && sg.at(-1).cuerpo.includes("Captura del proxy"), sg.at(-1));
[s, r] = await subir(T.N1, c.id, [["anexo.txt", "otro texto", ""]], "ADJUNTO");
ver("los adjuntos no van a GLPI", s === 201 && segs().length === antesSeg + 1);
[s, r] = await j(T.N1, `/casos/${c.id}/adjuntos/${nueva.id}`, "PATCH", { descripcion: "Otra" }); ver("cambiar la descripción avisa que GLPI no cambia", r.seguimientos.at(-1).comentario.includes("en GLPI queda la que tenía"));
const docsAntes = Object.keys(G().documentos).length;
[s, r] = await j(A, `/casos/${c.id}/glpi`, "POST"); ver("no crea un segundo ticket", s === 502 && Object.keys(G().documentos).length === docsAntes, r);

// ---------- cerrar: se resuelve; después ya no se cambia su estado
[s, r] = await estado(T.N1, c.id, "CERRADO"); ver("cerrar resuelve el ticket", s === 200 && r.glpi_estado === 5 && G().propios["7001"].status === 5, [r?.glpi_estado, r?.glpi_error]);
[s, r] = await estado(T.N1, c.id, "CON_RETRO");
ver("resuelto: no se reabre", s === 200 && G().propios["7001"].status === 5 && !r.glpi_error && r.seguimientos.at(-1).comentario === "El ticket GLPI 7001 está resuelto: no se cambió a «Aprobación»", r?.seguimientos?.at(-1));

// ---------- si falla un paso después de crear el ticket, el número no se pierde
const c2 = (await j(T.N1, "/casos", "POST", { ...base, alerta: "Falla después de crear" }))[1];
await put({ glpi_estado_sin_retro: 10 }); sim("/_poner/rechazo/si");
[s, r] = await j(T.N1, `/casos/${c2.id}/glpi`, "POST");
ver("guarda el ticket y el error", s === 200 && r.glpi_ticket_id === 7001 && /se creó, pero falló un paso posterior/.test(r.glpi_error || ""), [s, r?.glpi_ticket_id, r?.glpi_error]);
sim("/_poner/rechazo/no"); await put({ glpi_estado_sin_retro: 2 });

// ---------- la plataforma no crea ticket al guardar si hay archivos pendientes (lo hace después): la API sigue aceptando crear_ticket
[s, r] = await j(T.N1, "/casos?crear_ticket=true", "POST", { ...base, alerta: "Con ticket al guardar" }); ver("crear_ticket al guardar sigue funcionando", s === 201 && r.glpi_ticket_id === 7001 && r.glpi_estado === 2, r);

await j(A, `/clientes/${cl.id}/estado`, "PATCH", { activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
