// Escalamientos: archivos y capturas, reapertura por respuesta del cliente y correo de respuesta (texto, sin plantilla).
import fs from "fs";
import zlib from "zlib";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });
const sql = (q) => dk("exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`).trim();
const sim = (r) => dk("exec", "soc-prueba-api-1", "python", "-c", `import httpx;print(httpx.get('http://sim:9000${r}').text)`).trim();
const glpi = () => JSON.parse(sim("/_glpi")), pets = (r) => JSON.parse(sim("/_ver")).peticiones.filter((x) => x.metodo !== "GET" && x.cuerpo && x.ruta.includes(r));
let f = 0, n = 0, s, r; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 600)); } };
// PNG liso de w×8 (cada ancho da un archivo distinto)
const png = (w) => { const c = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), k = Buffer.alloc(4); l.writeUInt32BE(d.length); k.writeUInt32BE(zlib.crc32(b) >>> 0); return Buffer.concat([l, b, k]); }; const h = Buffer.alloc(13); h.writeUInt32BE(w, 0); h.writeUInt32BE(8, 4); h.set([8, 2, 0, 0, 0], 8); return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), c("IHDR", h), c("IDAT", zlib.deflateSync(Buffer.alloc((w * 3 + 1) * 8, 1))), c("IEND", Buffer.alloc(0))]); };
const subir = async (t, id, l, desc = []) => { const fd = new FormData(); for (const [nom, d] of l) fd.append("archivos", new Blob([d]), nom); desc.forEach((d) => fd.append("descripciones", d)); const x = await fetch(`${B}/escalamientos/${id}/adjuntos`, { method: "POST", headers: { Authorization: "Bearer " + t }, body: fd }); return [x.status, await x.json().catch(() => null)]; };
const eml = async (t, id, conf = "") => { const x = await fetch(`${B}/escalamientos/${id}/respuesta.eml${conf}`, { method: "POST", headers: { Authorization: "Bearer " + t } }); const c = await x.text(); let d = null; try { d = JSON.parse(c).detail; } catch { /* es el correo */ } return [x.status, c, d, x.headers]; };
const partes = (c) => c.split(/\r?\n--[^\r\n]+\r?\n?/).map((p) => { const i = p.search(/\r?\n\r?\n/), h = p.slice(0, i), b = p.slice(i).trim(); return { h, t: /base64/i.test(h) ? Buffer.from(b, "base64").toString("utf8") : /quoted-printable/i.test(h) ? Buffer.from(b.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, x) => String.fromCharCode(parseInt(x, 16))), "latin1").toString("utf8") : b }; });

const A = await ent("admin", pw), T = {}, U = {};
for (const x of ["N1", "N1B", "N2", "CISO"]) { const u = "er." + x.toLowerCase(); U[x] = (await j(A, "/usuarios", "POST", { usuario: u, nombre: "Resp " + x, rol: x.replace("B", ""), password: P }))[1]; T[x] = await ent(u, P); }
const conf = (valores) => j(A, "/config/glpi", "PUT", { valores, borrar: [] });
await conf({ glpi_url: "http://sim:9000/apirest.php", glpi_app_token: "app-bueno", glpi_user_token: "user-bueno", glpi_sync_minutos: 0, glpi_escal_activo: false });
const cl = async (codigo, ent_, dom) => { const c = (await j(A, "/clientes", "POST", { codigo, nombre: "Respuesta " + codigo, glpi_entidad_id: ent_ }))[1]; await j(A, `/clientes/${c.id}/correos`, "PUT", { para: `seguridad@${dom}`, cc: `jefe@${dom}`, dominios: dom }); return c; };
const ca = await cl("ERA", 511, "era-prueba.com"), cb = await cl("ERB", 512, "erb-prueba.com");
const caso = async (c, alerta) => (await j(T.N1, "/casos", "POST", { servicio: "SOC", cliente_id: c.id, alerta, criticidad: "Alta", resumen_ejecutivo: "RESUMEN-PLANTILLA", analisis: "x", acciones_recomendadas: "x", fecha_evento: new Date(Date.now() - 600e3).toISOString() }))[1];
const wa = await caso(ca, "Acceso desde IP externa"), wb = await caso(ca, "Otro evento"), E = (t, id, que, d, m = "POST") => j(t, `/escalamientos/${id}/${que}`, m, d);
ver("cliente con destinatarios", ca?.id && cb?.id && wa?.id, [ca, wa]);

// ---------- archivos y capturas
[s, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wa.id, motivo: "El cliente pide validar el origen", solicitud: "  ¿Pueden confirmar si la IP es maliciosa?  " }); const e = r;
ver("guarda la solicitud del cliente", s === 201 && r.solicitud === "¿Pueden confirmar si la IP es maliciosa?" && r.adjuntos.length === 0 && r.reaperturas === 0, r);
ver("sin sesión y CISO no", (await fetch(`${B}/escalamientos/${e.id}/respuesta`)).status === 401 && (await subir(T.CISO, e.id, [["a.png", png(10)]]))[0] === 403 && (await j(T.CISO, `/escalamientos/${e.id}/respuesta`))[0] === 403);
[s, r] = await subir(T.N1, e.id, [["captura.png", png(20)], ["registro.txt", "linea 1"], ["cliente.eml", "From: a@era-prueba.com\r\nSubject: hola\r\n\r\ntexto"]], ["Bloqueo en el firewall"]);
ver("sube captura, archivo y correo del cliente", s === 201 && r.adjuntos.map((a) => a.tipo).join() === "EVIDENCIA,ADJUNTO,GESTION" && r.adjuntos[0].descripcion === "Bloqueo en el firewall", r);
const [cap, txt, cor] = r.adjuntos; ver("nada va al cliente hasta marcarlo", r.adjuntos.every((a) => !a.incluir)); ver("queda en la conversación", r.notas.at(-1).tipo === "archivo" && r.notas.at(-1).texto.includes("captura.png"));
const total = r.adjuntos.length; for (const [nom, d] of [["virus.exe", "MZ"], ["pagina.html", "<b>"], ["falsa.png", "no es imagen"], ["captura2.png", png(20)]]) { [s, r] = await subir(T.N1, e.id, [["buena.txt", "ok " + nom], [nom, d]]); ver("rechaza " + nom + " y no guarda ninguno", s === 422 && (await j(T.N1, "/escalamientos/" + e.id))[1].adjuntos.length === total, r); }
let d = await fetch(`${B}/escalamientos/${e.id}/adjuntos/${txt.id}`, { headers: { Authorization: "Bearer " + T.N1B } }); ver("se descarga como archivo", d.status === 200 && (await d.text()) === "linea 1" && /^attachment/.test(d.headers.get("content-disposition")) && d.headers.get("x-content-type-options") === "nosniff");
ver("el CISO no lo descarga", (await fetch(`${B}/escalamientos/${e.id}/adjuntos/${txt.id}`, { headers: { Authorization: "Bearer " + T.CISO } })).status === 403);
const e0 = (await j(T.N1, "/escalamientos", "POST", { caso_id: wb.id, motivo: "Otro para comprobar" }))[1]; ver("no se lee desde otro escalamiento", (await j(T.N1, `/escalamientos/${e0.id}/adjuntos/${txt.id}`))[0] === 404 && (await E(T.N2, e0.id, `adjuntos/${txt.id}`, undefined, "DELETE"))[0] === 404);
ver("un correo guardado no va al cliente", (await E(T.N1, e.id, `adjuntos/${cor.id}`, { incluir: true }, "PATCH"))[0] === 422 && (() => { try { sql(`update escalamiento_adjuntos set incluir=true where id=${cor.id}`); return false; } catch { return true; } })());
ver("otro N1 no lo quita", (await E(T.N1B, e.id, `adjuntos/${cor.id}`, undefined, "DELETE"))[0] === 403); [s, r] = await E(T.N1, e.id, `adjuntos/${cor.id}`, undefined, "DELETE"); ver("quien lo subió sí", s === 200 && r.adjuntos.length === 2 && r.notas.at(-1).texto.startsWith("Quitó cliente.eml"), r);

// ---------- respuesta al cliente
[s, r] = await j(T.N1, `/escalamientos/${e.id}/respuesta`); ver("propone el texto con la solicitud", s === 200 && !r.guardada && r.cuerpo.includes(wa.numero) && r.cuerpo.includes("¿Pueden confirmar") && r.bloqueos.some((b) => /Falta escribir/.test(b)) && r.advertencias.some((x) => /aún no se ha resuelto/.test(x)), r);
ver("asunto en el mismo hilo y destinatarios del cliente", r.asunto === `RE: ${wa.numero}_ERA_Acceso desde IP externa` && r.para.join() === "seguridad@era-prueba.com" && r.cc.includes("jefe@era-prueba.com"), [r.asunto, r.para, r.cc]);
ver("no genera sin guardar", (await eml(T.N1, e.id, "?confirmar=true"))[0] === 409); await E(T.N2, e.id, "resolver", { texto: "La IP es del proveedor de copias.\nNo hay riesgo." });
[, r] = await j(T.N1, `/escalamientos/${e.id}/respuesta`); ver("resuelto: propone la conclusión del N2", r.cuerpo.includes("La IP es del proveedor de copias.\nNo hay riesgo.") && !r.bloqueos.length && !r.advertencias.length, r);
for (const a of [cap, txt]) await E(T.N1, e.id, `adjuntos/${a.id}`, { incluir: true }, "PATCH");
const cuerpo = "Cordial saludo,\n\nValidamos la IP: es de su <b>proveedor</b> & no hay riesgo.\nQuedamos atentos.";
[s, r] = await E(T.N1B, e.id, "respuesta", { texto: cuerpo }, "PUT"); ver("guarda el texto (otro analista, por los turnos)", s === 200 && r.guardada && r.guardada_por === "Resp N1B" && r.cuerpo === cuerpo && r.archivos.map((a) => a.nombre).join() === "captura.png,registro.txt" && r.solicitud, r);
ver("es texto, sin la plantilla de la alerta", !/RESUMEN-PLANTILLA|Alerta Evento De Seguridad|Resumen ejecutivo/i.test(r.html) && r.html.includes("&lt;b&gt;proveedor&lt;/b&gt; &amp; no hay") && r.html.includes("SOC WEXLER") && r.html.includes("data:image/png;base64") && r.html.includes("Bloqueo en el firewall"), r.html.slice(0, 400));
ver("texto plano para copiar", r.texto.startsWith(cuerpo) && r.texto.includes("[Imagen: Bloqueo en el firewall]") && r.texto.includes("Cordialmente,"), r.texto);
let c; [s, c, , d] = await eml(T.N1, e.id); const pp = partes(c); ver("borrador de Outlook", s === 200 && /^X-Unsent: 1/m.test(c) && /^To: seguridad@era-prueba.com/m.test(c) && /^Subject: RE: /m.test(c) && d.get("content-disposition").includes(`${wa.numero}_ERA_respuesta.eml`), c.slice(0, 400));
ver("con la captura en el texto y el archivo adjunto", pp.some((x) => /text\/html/.test(x.h) && x.t.includes("cid:ev" + cap.id) && !x.t.includes("data:")) && pp.some((x) => new RegExp(`Content-ID: <ev${cap.id}@soc>`, "i").test(x.h)) && pp.some((x) => /registro\.txt/.test(x.h) && /attachment/.test(x.h) && x.t === "linea 1") && !c.includes("banner.png"), pp.map((x) => x.h));
[, r] = await j(T.N1, "/escalamientos/" + e.id); ver("queda registrado con su texto", r.notas.at(-1).tipo === "correo" && r.notas.at(-1).texto.includes("seguridad@era-prueba.com") && r.notas.at(-1).texto.endsWith(cuerpo)); ver("y en la alerta, sin tocar su estado", (await j(T.N1, "/casos/" + wa.id))[1].seguimientos.some((x) => x.tipo === "escalamiento" && x.comentario.includes("borrador de respuesta al cliente")) && (await j(T.N1, "/casos/" + wa.id))[1].estado === "SIN_RETRO");
[s, , c] = await eml(T.N1, e.id); ver("repetirlo exige confirmar", s === 409 && /Ya se generó/.test(c), c); ver("confirmado, sí", (await eml(T.N1, e.id, "?confirmar=true"))[0] === 200);
[, r] = await E(T.N1, e.id, "respuesta", { texto: "Revisado por el N2 en ESC-0001 dentro del SLA; ver portal.erb-prueba.com" }, "PUT"); ver("avisa lo interno y lo de otro cliente", ["N2", "ESC-0001", "SLA", "ERB"].every((x) => r.advertencias.some((y) => y.includes(x))), r.advertencias);
[, r] = await E(T.N1, e.id, "respuesta", { texto: "" }, "PUT"); ver("vuelve al texto propuesto", !r.guardada && r.cuerpo.includes("proveedor de copias"), r.cuerpo); await E(T.N1, e.id, "respuesta", { texto: cuerpo }, "PUT");
const nt = JSON.stringify((await j(T.N1, `/casos/${wa.id}/correo`))[1]); ver("el correo de la alerta no cambia", nt.includes("RESUMEN-PLANTILLA") && !nt.includes("captura.png") && !nt.includes("Ya se generó un borrador"), nt.slice(0, 200));

// ---------- reabrir
[s, r] = await E(T.N1, e.id, "reabrir", { texto: "x" }); ver("pide lo que respondió el cliente", s === 422); ver("el CISO no reabre", (await E(T.CISO, e.id, "reabrir", { texto: "respondió el cliente" }))[0] === 403);
sql(`update escalamientos set creado_en = creado_en - interval '3 days', tomado_en = tomado_en - interval '3 days', resuelto_en = resuelto_en - interval '3 days' where id=${e.id}`);
[s, r] = await E(T.N1B, e.id, "reabrir", { texto: "Sigue apareciendo, ¿pueden bloquearla?" }); ver("el N1 lo reabre y queda pendiente", s === 200 && r.estado === "PENDIENTE" && !r.atiende_nombre && !r.conclusion && !r.resuelto_en && r.reaperturas === 1 && r.solicitud.startsWith("Sigue apareciendo"), r);
ver("los tiempos cuentan desde la reapertura", r.minutos_total < 5 && r.minutos_tomar < 5, [r.minutos_total, r.minutos_tomar]); ver("lo anterior queda en la conversación", r.notas.some((x) => x.tipo === "conclusion" && x.texto.includes("proveedor de copias")) && r.notas.at(-1).tipo === "reabierto" && r.notas.at(-1).autor_nombre === "Resp N1B"); ver("los archivos ya enviados se desmarcan", r.adjuntos.length === 2 && r.adjuntos.every((a) => !a.incluir));
ver("queda en la alerta", (await j(T.N1, "/casos/" + wa.id))[1].seguimientos.some((x) => x.comentario.includes("reabierto por respuesta del cliente"))); ver("el N2 lo ve pendiente", (await j(T.N2, "/escalamientos"))[1].items.some((x) => x.id === e.id && x.reaperturas === 1)); ver("solo se reabre lo resuelto", (await E(T.N1, e.id, "reabrir", { texto: "otra vez" }))[0] === 409);
[, r] = await j(T.N1, `/escalamientos/${e.id}/respuesta`); ver("la respuesta empieza de nuevo", !r.guardada && r.cuerpo.includes("Sigue apareciendo") && r.bloqueos.length === 1, r);
await E(T.N2, e.id, "tomar"); [, r] = await E(T.N2, e.id, "resolver", { texto: "Bloqueada" }); ver("se resuelve otra vez", r.estado === "RESUELTO" && r.conclusion === "Bloqueada" && r.minutos_total < 5); [, r] = await E(T.N1, e.id, "respuesta", { texto: "Texto guardado sin generar" }, "PUT");
[, r] = await E(T.N1, e.id, "reabrir", { texto: "Una duda más" }); ver("no se pierde una respuesta sin generar", r.notas.some((x) => x.tipo === "correo" && x.texto.endsWith("Texto guardado sin generar")) && r.reaperturas === 2);
await j(T.N2, `/casos/${wb.id}/anular`, "POST", { motivo: "registrado por error en la prueba" }); ver("alerta anulada: no se responde", (await j(T.N1, `/escalamientos/${e0.id}/respuesta`))[1].bloqueos.some((b) => /anulado/.test(b)));

// ---------- con GLPI
await conf({ glpi_escal_activo: true, glpi_escal_texto: "Escalamiento N2", glpi_escal_minutos: 60 }); sim("/_poner/varios/si");
[, r] = await j(T.N1, "/escalamientos", "POST", { caso_id: wa.id, motivo: "Con ticket en GLPI", solicitud: "¿Es <grave>?" }); const g = r, tid = r.glpi_ticket_id; ver("la solicitud va en el ticket", glpi().propios[tid]?.content.includes("¿Es &lt;grave&gt;?"), r);
[, r] = await subir(T.N1, g.id, [["glpi.png", png(30)]]); ver("la captura va como documento del ticket", r.adjuntos[0].glpi_documento_id && !r.glpi_error, r.adjuntos);
[, r] = await E(T.N2, g.id, "resolver", { texto: "Primera conclusión" }); ver("resuelto en GLPI", glpi().propios[tid].status === 5 && r.glpi_estado === 5); [, r] = await subir(T.N2, g.id, [["despues.png", png(31)]]); ver("en un ticket resuelto no se agregan archivos", r.adjuntos[1].glpi_documento_id === null && !r.glpi_error, r);
const antes = pets("/ITILSolution").length; [, r] = await E(T.N1, g.id, "reabrir", { texto: "El cliente dice que sigue" }); ver("reabre el ticket, con la respuesta y los archivos que faltaban", glpi().propios[tid].status === 2 && r.glpi_estado === 2 && r.estado === "PENDIENTE" && !r.glpi_error && r.adjuntos[1].glpi_documento_id && pets("/ITILFollowup").at(-1).cuerpo.includes("El cliente dice que sigue"), r);
await j(T.N1, "/escalamientos/traer", "POST"); [, r] = await j(T.N1, "/escalamientos/" + g.id); ver("sincronizar no lo vuelve a cerrar", r.estado === "PENDIENTE" && r.reaperturas === 1 && pets("/ITILSolution").length === antes, r);
await E(T.N2, g.id, "resolver", { texto: "Segunda conclusión" }); ver("segunda solución, una sola vez", pets("/ITILSolution").length === antes + 1 && pets("/ITILSolution").at(-1).cuerpo.includes("Segunda"));
sim(`/_estado/${tid}/6`); sim("/_poner/cerrado/si"); [s, r] = await E(T.N1, g.id, "reabrir", { texto: "Otra respuesta del cliente" }); ver("si GLPI no deja reabrir un cerrado: se abre aquí y avisa", s === 200 && r.estado === "PENDIENTE" && /no permitió reabrir/.test(r.glpi_error), r);
await j(T.N1, "/escalamientos/traer", "POST"); [, r] = await j(T.N1, "/escalamientos/" + g.id); ver("y no se cierra solo", r.estado === "PENDIENTE" && r.glpi_error, r); sim("/_poner/cerrado/no"); [, r] = await E(T.N1, g.id, "glpi"); ver("al reintentar lo reabre", r.glpi_estado === 2 && !r.glpi_error && !r.notas.some((x) => x.por_publicar), r);
sim("/_poner/glpi/no"); await E(T.N2, g.id, "resolver", { texto: "Conclusión sin GLPI" }); [, r] = await E(T.N1, g.id, "reabrir", { texto: "Volvió a escribir" }); sim("/_poner/glpi/si"); [, r] = await E(T.N1, g.id, "glpi"); ver("resuelto y reabierto con GLPI caído: el ticket queda abierto", r.estado === "PENDIENTE" && glpi().propios[tid].status !== 5 && !r.glpi_error && pets("/ITILFollowup").some((x) => x.cuerpo.includes("Conclusión sin GLPI")), r);

ver("un usuario con archivos no se elimina", (await j(A, "/usuarios/" + U.N1.id, "DELETE"))[0] === 409); const av = sql("select coalesce(string_agg(asunto || cuerpo, ' '), '') from avisos where tipo='escalamiento'"); ver("los avisos no llevan lo que dijo el cliente", !/bloquearla|Una duda más|proveedor/.test(av));
sim("/_poner/varios/no"); await conf({ glpi_escal_activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
process.exit(f ? 1 : 0);
