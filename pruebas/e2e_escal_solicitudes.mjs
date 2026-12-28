// Escalar lo que no viene de una alerta reportada: solicitudes de un cliente o internas. Niveles, respuesta al cliente y GLPI.
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });
const sql = (q) => dk("exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`).trim();
const sim = (r) => dk("exec", "soc-prueba-api-1", "python", "-c", `import httpx;print(httpx.get('http://sim:9000${r}').text)`).trim();
const glpi = () => JSON.parse(sim("/_glpi")), pets = (r) => JSON.parse(sim("/_ver")).peticiones.filter((x) => x.metodo === "POST" && x.ruta.endsWith(r));
let f = 0, n = 0, s, r; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 600)); } };

const A = await ent("admin", pw), T = {}, U = {};
for (const x of ["N1", "N1B", "N2", "N3", "ESPECIALISTA", "CISO"]) { const u = "so." + x.toLowerCase(); U[x] = (await j(A, "/usuarios", "POST", { usuario: u, nombre: "Sol " + x, rol: x.replace("1B", "1"), password: P }))[1]; T[x] = await ent(u, P); }
const conf = (valores) => j(A, "/config/glpi", "PUT", { valores, borrar: [] }); await conf({ glpi_escal_activo: false });
const cl = async (codigo, ent_, dom) => { const c = (await j(A, "/clientes", "POST", { codigo, nombre: "Solicitud " + codigo, glpi_entidad_id: ent_ }))[1]; await j(A, `/clientes/${c.id}/correos`, "PUT", { para: `seguridad@${dom}`, cc: `jefe@${dom}`, dominios: dom }); return c; };
const ca = await cl("ESX", 541, "esx-prueba.com"), cb = await cl("ESY", 542, "esy-prueba.com");
const w = (await j(T.N1, "/casos", "POST", { servicio: "SOC", cliente_id: ca.id, alerta: "Alerta relacionada", criticidad: "Alta", resumen_ejecutivo: "x", analisis: "x", acciones_recomendadas: "x", fecha_evento: new Date(Date.now() - 600e3).toISOString() }))[1];
const E = (t, id, que, d, m = "POST") => j(t, `/escalamientos/${id}/${que}`, m, d), abrir = async (t, id) => (await j(t, "/escalamientos/" + id))[1], motivo = "El conector no envía registros desde ayer";
const crear = (t, d) => j(t, "/escalamientos", "POST", { nivel: "N2", motivo, ...d }), interna = { tipo: "Falla de una herramienta", asunto: "Conector del firewall sin registros" }, pedida = { tipo: "Solicitud del cliente", cliente_id: ca.id, asunto: "Habilitar el acceso de un proveedor" };
const casos = () => sql("select count(*) from casos"), antes = casos();

// ---------- crear
[, r] = await j(T.N1, "/escalamientos/destinos"); ver("tipos de solicitud", r.tipos.length === 6 && r.tipos.includes("Solicitud del cliente"), r.tipos);
[s, r] = await crear(T.N1, interna); const i1 = r; ver("el N1 escala una interna sin alerta ni cliente", s === 201 && !r.caso_id && !r.cliente && r.tipo === interna.tipo && r.titulo === interna.asunto && r.nivel === "N2" && r.estado === "PENDIENTE" && r.prioridad === "Media" && !r.sin_enlace, r);
[s, r] = await crear(T.N1, { ...pedida, prioridad: "Alta", solicitud: "Necesitamos dar acceso al proveedor X", nivel: "N3", para_id: U.N3.id }); const p1 = r; ver("y una de un cliente, dirigida", s === 201 && r.cliente.codigo === "ESX" && r.prioridad === "Alta" && r.para_nombre === "Sol N3" && r.solicitud, r);
for (const [t, d, c] of [["sin alerta ni tipo", {}, 422], ["sin asunto", { tipo: "Consulta técnica" }, 422], ["asunto en blanco", { tipo: "Consulta técnica", asunto: "      " }, 422], ["tipo inventado", { tipo: "Fiesta", asunto: "Algo que pedir" }, 422], ["del cliente sin cliente", { ...pedida, cliente_id: null }, 422], ["cliente que no existe", { ...pedida, cliente_id: 999999 }, 422], ["alerta y tipo a la vez", { ...interna, caso_id: w.id }, 422], ["alerta con otro cliente", { caso_id: w.id, cliente_id: cb.id }, 422], ["sin motivo", { ...interna, motivo: "corto" }, 422], ["nivel no permitido", { ...interna, nivel: "FABRICA", fabrica: "Fabricante SA" }, 422]]) { [s, r] = await crear(T.N1, d); ver("no: " + t, s === c, [s, r]); }
ver("el CISO no", (await crear(T.CISO, interna))[0] === 403); ver("la base tampoco acepta las dos cosas", (() => { try { sql(`update escalamientos set caso_id=${w.id} where id=${i1.id}`); return false; } catch { return true; } })());
for (const [de, a] of [["N2", "N1"], ["N3", "ESPECIALISTA"], ["ESPECIALISTA", "ESPECIALISTA"]]) ver(`${de} también, según la matriz`, (await crear(T[de], { ...interna, nivel: a }))[0] === 201);
ver("con alerta sigue igual", (([x, y]) => x === 201 && y.caso_id === w.id && !y.tipo && y.cliente.codigo === "ESX")(await crear(T.N1, { caso_id: w.id }))); ver("no crea casos", casos() === antes, casos());

// ---------- bandeja y filtros
const lista = async (q, t = T.N1) => (await j(t, "/escalamientos?tamano=200&" + q))[1], tiene = (l, x) => l.items.some((y) => y.id === x.id);
let l = await lista("vista=sin_enlazar"); ver("no van a «Sin enlazar»", !tiene(l, i1) && !tiene(l, p1) && l.total === l.resumen.sin_enlazar, l.total);
l = await lista("clase=solicitud"); ver("filtro de solicitudes", tiene(l, i1) && tiene(l, p1) && l.items.every((x) => x.tipo)); l = await lista("clase=alerta"); ver("filtro de alertas", l.items.length && l.items.every((x) => !x.tipo));
ver("por cliente", (([a, b]) => tiene(a, p1) && !tiene(a, i1) && !tiene(b, p1))([await lista("cliente_id=" + ca.id), await lista("cliente_id=" + cb.id)])); ver("se busca por tipo y por asunto", tiene(await lista("q=herramienta"), i1) && tiene(await lista("q=proveedor"), p1)); ver("le llega al nivel", tiene(await lista("vista=bandeja", T.N2), i1) && tiene(await lista("vista=bandeja", T.N3), p1));

// ---------- recorrido de la interna
ver("solo su nivel la atiende", (await E(T.N3, i1.id, "tomar"))[0] === 403 && (await E(T.N2, i1.id, "tomar"))[0] === 200); await E(T.N2, i1.id, "devolver", { texto: "¿Qué equipo es?" }); [, r] = await E(T.N1, i1.id, "responder", { texto: "El FW-1" }); ver("pide información y responde", r.estado === "EN_ATENCION");
[, r] = await E(T.N2, i1.id, "escalar", { nivel: "ESPECIALISTA", motivo }); await E(T.ESPECIALISTA, i1.id, "escalar", { nivel: "FABRICA", fabrica: "Fabricante SA", motivo }); [, r] = await E(T.ESPECIALISTA, i1.id, "fabrica", { texto: "Reinstalar el conector" }); ver("llega a la fábrica y vuelve", r.nivel === "ESPECIALISTA", r);
[s, r] = await E(T.ESPECIALISTA, i1.id, "resolver", { texto: "Se reinstaló el conector" }); ver("se resuelve sin alerta", s === 200 && r.estado === "RESUELTO", r); ver("le avisa al N1", (await j(T.N1, "/casos/pendientes"))[1].novedades.some((x) => x.id === i1.id && x.novedad === "resuelto" && x.cliente === null));
ver("interna: no hay a quién responder", (await E(T.N1, i1.id, "respuesta", undefined, "GET"))[0] === 409); [, r] = await E(T.N1, i1.id, "reabrir", { texto: "Volvió a fallar" }); ver("se reabre sin inventar una solicitud del cliente", r.estado === "PENDIENTE" && r.nivel === "ESPECIALISTA" && !r.solicitud, r);

// ---------- respuesta al cliente de la otra
await E(T.N3, p1.id, "resolver", { texto: "Quedó habilitado hasta el viernes" }); [s, r] = await E(T.N1, p1.id, "respuesta", undefined, "GET");
ver("propone la respuesta con el asunto", s === 200 && r.asunto === "RE: " + pedida.asunto && r.para.join() === "seguridad@esx-prueba.com" && r.cuerpo.includes(`En respuesta a su solicitud: ${pedida.asunto}`) && r.cuerpo.includes("hasta el viernes") && !/WX|ESC-|undefined|None/.test(r.cuerpo) && !r.bloqueos.length && !r.advertencias.length, r);
await E(T.N1, p1.id, "respuesta", { texto: r.cuerpo }, "PUT"); const em = await fetch(`${B}/escalamientos/${p1.id}/respuesta.eml`, { method: "POST", headers: { Authorization: "Bearer " + T.N1 } }), et = await em.text(); ver("borrador de Outlook", em.status === 200 && /X-Unsent: 1/.test(et) && et.includes("seguridad@esx-prueba.com") && !et.includes("ESC-"), [em.status, et.slice(0, 300)]);
[, r] = await crear(T.N1, { ...pedida, asunto: "El N2 debe revisar esy-prueba.com" }); [, l] = await E(T.N1, r.id, "respuesta", undefined, "GET"); ver("avisa si el asunto trae algo interno o de otro cliente", l.advertencias.some((x) => x.includes("«N2»")) && l.advertencias.some((x) => x.includes("ESY")), l.advertencias);

// ---------- corregir tipo o cliente, y enlazar si sí era de una alerta
let c1 = (await crear(T.N1, { ...pedida, asunto: "Cliente equivocado" }))[1]; const fd = new FormData(); fd.append("archivos", new Blob(["dato"]), "dato.txt"); const ad = (await (await fetch(`${B}/escalamientos/${c1.id}/adjuntos`, { method: "POST", headers: { Authorization: "Bearer " + T.N1 }, body: fd })).json()).adjuntos[0];
await j(T.N1, `/escalamientos/${c1.id}/adjuntos/${ad.id}`, "PATCH", { incluir: true }); await E(T.N1, c1.id, "respuesta", { texto: "Texto para ESX" }, "PUT"); ver("no lo corrige cualquiera", (await E(T.N1B, c1.id, "solicitud", { tipo: "Solicitud del cliente", cliente_id: cb.id }))[0] === 403);
[s, r] = await E(T.N1, c1.id, "solicitud", { tipo: "Solicitud del cliente", cliente_id: cb.id }); ver("al cambiar de cliente se descarta lo preparado para el otro", s === 200 && r.cliente.codigo === "ESY" && !r.adjuntos[0].incluir && !(await E(T.N1, c1.id, "respuesta", undefined, "GET"))[1].cuerpo.includes("Texto para ESX"), r);
ver("del cliente exige cliente", (await E(T.N1, c1.id, "solicitud", { tipo: "Solicitud del cliente" }))[0] === 422); ver("no se enlaza con una alerta de otro cliente", (await E(T.N1, c1.id, "enlazar", { numero: w.numero }))[0] === 422);
c1 = (await crear(T.N1, { ...pedida, asunto: "Era de una alerta" }))[1]; [s, r] = await E(T.N1, c1.id, "enlazar", { numero: w.numero }); ver("se enlaza con su alerta", s === 200 && r.caso_id === w.id && !r.tipo && r.cliente.codigo === "ESX" && r.notas.at(-1).texto.includes("era: solicitud del cliente"), r); ver("y ya no se marca como solicitud", (await E(T.N1, c1.id, "solicitud", interna))[0] === 409);
[s, r] = await E(T.N1, i1.id, "enlazar", { numero: w.numero }); ver("una interna también", s === 200 && r.cliente.codigo === "ESX", r);

// ---------- con GLPI
[s] = await conf({ glpi_url: "http://sim:9000/apirest.php", glpi_app_token: "app-bueno", glpi_user_token: "user-bueno", glpi_sync_minutos: 0, glpi_escal_activo: true, glpi_escal_texto: "Escalamiento N2", glpi_escal_minutos: 60, glpi_escal_entidad_id: null }); sim("/_poner/varios/si");
let g = (await crear(T.N1, { ...pedida, asunto: "Acceso <VPN> & soporte" }))[1], t = glpi().propios[g.glpi_ticket_id]; ver("ticket en la entidad del cliente, con tipo y asunto", !g.glpi_error && t?.entities_id === 541 && t.name === `Escalamiento N2 ${g.numero} [Solicitud del cliente] ESX - Acceso <VPN> & soporte` && t.content.includes("Solicitud del cliente") && !t.content.includes("Alerta reportada"), [g.glpi_error, t]);
ver("con ticket no se cambia de cliente", (await E(T.N1, g.id, "solicitud", { tipo: "Consulta técnica", cliente_id: cb.id }))[0] === 409); await j(T.N1, "/escalamientos/traer", "POST"); r = await abrir(T.N1, g.id); ver("sincronizar no le pide una alerta ni cambia el asunto", !r.sin_enlace && r.titulo === "Acceso <VPN> & soporte" && r.tipo, r);
const cuantos = pets("/Ticket").length; g = (await crear(T.N1, interna))[1]; ver("interna sin entidad aparte: no va a la de ningún cliente", !g.glpi_ticket_id && !g.glpi_error && pets("/Ticket").length === cuantos, g); await conf({ glpi_escal_entidad_id: 599 }); [, r] = await E(T.N1, g.id, "comentar", { texto: "Sigue igual" }); ver("con ella, sí", r.glpi_ticket_id && glpi().propios[r.glpi_ticket_id].entities_id === 599 && glpi().propios[r.glpi_ticket_id].name.includes("] Interno - "), r.glpi_error);
sql(`update escalamientos set glpi_ticket_id=null, glpi_error='sin respuesta' where id=${g.id}`); const van = pets("/Ticket").length; [, r] = await E(T.N1, g.id, "glpi"); ver("si el intento anterior sí lo creó, no lo duplica", r.glpi_ticket_id && pets("/Ticket").length === van, [r.glpi_ticket_id, r.glpi_error]);
await conf({ glpi_escal_entidad_id: null }); sim(`/_ticket/9601/541/3/1/30/${encodeURIComponent("Escalamiento N2 revisar licencias")}`); await j(T.N1, "/escalamientos/traer", "POST"); l = (await lista("vista=sin_enlazar")).items.find((x) => x.glpi_ticket_id === 9601); ver("creado en GLPI sin alerta: queda sin enlazar", l && l.sin_enlace && l.cliente.codigo === "ESX", l); ver("no se resuelve sin decir qué es", (await E(T.N2, l.id, "resolver", { texto: "Listo todo" }))[0] === 409);
[s, r] = await E(T.N1, l.id, "solicitud", { tipo: "Consulta técnica", cliente_id: ca.id }); ver("se marca como solicitud", s === 200 && r.tipo === "Consulta técnica" && !r.sin_enlace, r); await j(T.N1, "/escalamientos/traer", "POST"); r = await abrir(T.N1, l.id); ver("y así se queda", !r.sin_enlace && r.tipo === "Consulta técnica" && (await E(T.N2, l.id, "resolver", { texto: "Licencias al día" }))[1].estado === "RESUELTO" && glpi().tickets[9601]?.status !== 1, r);

// ---------- no cuenta como caso
ver("los casos no cambian", casos() === antes, casos()); ver("el cliente con solicitudes no se elimina", (await j(A, "/clientes/" + cb.id, "DELETE"))[0] === 409);
const av = sql("select coalesce(string_agg(asunto || cuerpo, ' '), '') from avisos where tipo='escalamiento'"); ver("los avisos no llevan el detalle", !/no envía registros|Reinstalar|hasta el viernes/.test(av));
sim("/_poner/varios/no"); await conf({ glpi_escal_activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
process.exit(f ? 1 : 0);
