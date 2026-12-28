// Avisos a quien escaló: lo que hizo el N2 (resolver, devolver, comentar) queda sin leer hasta que lo abre.
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const sim = (r) => execFileSync("docker", ["exec", "soc-prueba-api-1", "python", "-c", `import httpx;print(httpx.get('http://sim:9000${r}').text)`], { encoding: "utf8" }).trim();
const enGlpi = (que, tid, usuario, texto = "x") => sim(`/_glpi_${que}/${tid}/${usuario}/${encodeURIComponent(texto)}`);
let f = 0, n = 0, s, r; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 600)); } };

const A = await ent("admin", pw), T = {}, U = {};
for (const x of ["N1", "N1B", "N2", "CISO"]) { const u = "en." + x.toLowerCase(); U[x] = (await j(A, "/usuarios", "POST", { usuario: u, nombre: "Nov " + x, rol: x.replace("B", ""), password: P }))[1]; T[x] = await ent(u, P); }
const c = (await j(A, "/clientes", "POST", { codigo: "ENA", nombre: "Novedades ENA", glpi_entidad_id: 521 }))[1];
const w = (await j(T.N1, "/casos", "POST", { servicio: "SOC", cliente_id: c.id, alerta: "Intentos fallidos", criticidad: "Alta", resumen_ejecutivo: "x", analisis: "x", acciones_recomendadas: "x", fecha_evento: new Date(Date.now() - 600e3).toISOString() }))[1];
const E = (t, id, que, d) => j(t, `/escalamientos/${id}/${que}`, "POST", d), pend = async (t) => (await j(t, "/casos/pendientes"))[1], abrir = async (t, id) => (await j(t, "/escalamientos/" + id))[1];
const lista = async (t, v = "todos") => (await j(t, `/escalamientos?vista=${v}&cliente_id=${c.id}`))[1], nov = async (t, id) => (await pend(t)).novedades.find((x) => x.id === id)?.novedad ?? null;
const crear = async (t = T.N1, nivel = "N2") => (await j(t, "/escalamientos", "POST", { caso_id: w.id, nivel, motivo: "Validar el origen de los intentos" }))[1];

// ---------- lo que avisa y lo que no
const e = await crear(); let p = await pend(T.N1); ver("recién escalado: nada", p.escalamientos === 0 && p.novedades.length === 0, p);
await E(T.N2, e.id, "tomar"); await E(T.N2, e.id, "liberar"); await E(T.N1B, e.id, "comentar", { texto: "Relevo de turno" }); ver("tomar, liberar u otro N1 no avisan", (await nov(T.N1, e.id)) === null);
await E(T.N2, e.id, "comentar", { texto: "Texto-reservado del N2" }); p = await pend(T.N1);
ver("un comentario del N2 avisa", p.escalamientos === 1 && p.novedades.length === 1 && p.novedades[0].novedad === "comentario" && p.novedades[0].numero === e.numero && p.novedades[0].caso_numero === w.numero && p.novedades[0].cliente === "ENA" && p.novedades[0].en, p);
ver("sin el texto del N2", !JSON.stringify(p).includes("Texto-reservado"));
ver("solo a quien lo escaló", (await nov(T.N1B, e.id)) === null && (await pend(T.N1B)).escalamientos === 0 && (await nov(T.N2, e.id)) === null && (await pend(T.CISO)).novedades.length === 0 && (await pend(T.CISO)).escalamientos === 0);
r = await lista(T.N1, "sin_leer"); ver("vista «Sin leer» y marca", r.total === 1 && r.items[0].novedad === "comentario" && r.resumen.sin_leer === 1, r);
r = await lista(T.N1B, "sin_leer"); ver("vacía para otro", r.total === 0 && r.resumen.sin_leer === 0 && (await lista(T.N1B)).items.find((x) => x.id === e.id).novedad === null, r); ver("el CISO no entra", (await j(T.CISO, "/escalamientos?vista=sin_leer"))[0] === 403);

// ---------- se lee al abrirlo
r = await abrir(T.N2, e.id); await abrir(T.N1B, e.id); ver("que lo abra otro no lo marca leído", r.novedad === null && (await nov(T.N1, e.id)) === "comentario", r);
await lista(T.N1); ver("ver la lista tampoco", (await nov(T.N1, e.id)) === "comentario");
r = await abrir(T.N1, e.id); p = await pend(T.N1); ver("al abrirlo queda leído", r.novedad === "comentario" && p.escalamientos === 0 && p.novedades.length === 0 && (await abrir(T.N1, e.id)).novedad === null, [r.novedad, p]);

// ---------- devolver y resolver
await E(T.N2, e.id, "devolver", { texto: "Falta el equipo de origen" }); ver("devuelto", (await nov(T.N1, e.id)) === "devuelto"); await E(T.N2, e.id, "comentar", { texto: "Y la hora" }); ver("un comentario no tapa que lo devolvió", (await nov(T.N1, e.id)) === "devuelto" && (await pend(T.N1)).escalamientos === 1);
await abrir(T.N1, e.id); p = await pend(T.N1); ver("leído, sigue en el contador hasta responder", p.escalamientos === 1 && p.novedades.length === 0, p); await E(T.N1, e.id, "responder", { texto: "Es el equipo 7" }); ver("respondido: contador en cero", (await pend(T.N1)).escalamientos === 0);
await E(T.N2, e.id, "devolver", { texto: "Falta otra cosa" }); await E(T.N1B, e.id, "responder", { texto: "Se la entrego yo" }); ver("si otro N1 responde por él, ya no avisa que está devuelto", (await nov(T.N1, e.id)) === null && (await pend(T.N1)).escalamientos === 0);
await E(T.N2, e.id, "resolver", { texto: "Falso positivo" }); p = await pend(T.N1); ver("resuelto: avisa y cuenta", p.escalamientos === 1 && p.novedades[0]?.novedad === "resuelto", p); ver("el N2 cuenta los pendientes, no los resueltos", (await nov(T.N2, e.id)) === null);
await E(T.N1B, e.id, "reabrir", { texto: "El cliente volvió a escribir" }); ver("reabierto por otro: ya no avisa que se resolvió", (await nov(T.N1, e.id)) === null);
await E(T.N2, e.id, "comentar", { texto: "Lo miro de nuevo" }); r = (await E(T.N1, e.id, "comentar", { texto: "Gracias" }))[1]; ver("si quien escaló escribe, lo tiene abierto", (await nov(T.N1, e.id)) === null && r.novedad === null, r);

// ---------- un N2 que escala también recibe lo que hace otro, no lo suyo
const e2 = await crear(T.N2, "N3"); await E(T.N2, e2.id, "comentar", { texto: "Nota propia" }); ver("lo propio no avisa", (await nov(T.N2, e2.id)) === null); await E(A, e2.id, "resolver", { texto: "Listo por otro" }); ver("lo de otro revisor sí", (await nov(T.N2, e2.id)) === "resuelto");

// ---------- lo que se hace en GLPI
const conf = (valores) => j(A, "/config/glpi", "PUT", { valores, borrar: [] });
await conf({ glpi_url: "http://sim:9000/apirest.php", glpi_app_token: "app-bueno", glpi_user_token: "user-bueno", glpi_sync_minutos: 0, glpi_escal_activo: true, glpi_escal_texto: "Escalamiento N2", glpi_escal_minutos: 60 }); sim("/_poner/varios/si");
const g = await crear(), tid = g.glpi_ticket_id, traer = () => j(T.N1B, "/escalamientos/traer", "POST"); ver("con ticket", tid && !g.glpi_error, g); await traer(); ver("lo que publica la plataforma no avisa", (await nov(T.N1, g.id)) === null);
enGlpi("seguimiento", tid, 9, "<p>Revisando en GLPI</p>"); await traer(); ver("comentario desde GLPI", (await nov(T.N1, g.id)) === "comentario"); await abrir(T.N1, g.id); await traer(); ver("no se repite en la siguiente lectura", (await nov(T.N1, g.id)) === null);
sim(`/_estado/${tid}/4`); await traer(); ver("en espera en GLPI: devuelto", (await nov(T.N1, g.id)) === "devuelto"); sim(`/_estado/${tid}/2`); await traer(); ver("vuelve a estar en curso: ya no", (await nov(T.N1, g.id)) === null);
enGlpi("seguimiento", tid, 9, "Ya casi"); enGlpi("solucion", tid, 9, "Resuelto allá"); await traer(); ver("resuelto en GLPI, aunque también haya comentado", (await nov(T.N1, g.id)) === "resuelto"); sim(`/_estado/${tid}/2`); await traer(); ver("reabierto en GLPI: ya no avisa que se resolvió", (await nov(T.N1, g.id)) === null && (await abrir(T.N1, g.id)).estado !== "RESUELTO");
sim("/_poner/varios/no"); await conf({ glpi_escal_activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
process.exit(f ? 1 : 0);
