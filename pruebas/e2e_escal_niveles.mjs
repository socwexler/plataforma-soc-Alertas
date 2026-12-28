// Matriz de escalamiento: N1, N2, N3, Especialistas (también entre ellos) y Fábrica (solo desde Especialistas). Permisos, recorrido, avisos y GLPI.
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });
const sql = (q) => dk("exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`).trim();
const sim = (r) => dk("exec", "soc-prueba-api-1", "python", "-c", `import httpx;print(httpx.get('http://sim:9000${r}').text)`).trim();
const enGlpi = (que, tid, usuario, texto = "x") => sim(`/_glpi_${que}/${tid}/${usuario}/${encodeURIComponent(texto)}`), glpi = () => JSON.parse(sim("/_glpi"));
const pets = (r) => JSON.parse(sim("/_ver")).peticiones.filter((x) => x.metodo !== "GET" && x.ruta.includes(r));
let f = 0, n = 0, s, r; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 600)); } };

const A = await ent("admin", pw), T = {}, U = {}, NIV = ["N1", "N2", "N3", "ESPECIALISTA"];
for (const [k, rol] of [["N1", "N1"], ["N2", "N2"], ["N3", "N3"], ["ESPECIALISTA", "ESPECIALISTA"], ["ESP2", "ESPECIALISTA"], ["LIDER", "LIDER"], ["CISO", "CISO"]]) {
  const u = "ev." + k.toLowerCase(); [s, U[k]] = await j(A, "/usuarios", "POST", { usuario: u, nombre: "Nivel " + k, rol, password: P, email: `${u}@wexler.com.co` }); T[k] = await ent(u, P); ver("usuario " + k, s === 201 && T[k], U[k]);
}
const c = (await j(A, "/clientes", "POST", { codigo: "EVA", nombre: "Niveles EVA", glpi_entidad_id: 531 }))[1];
const w = (await j(T.N1, "/casos", "POST", { servicio: "SOC", cliente_id: c.id, alerta: "Alerta por niveles", criticidad: "Alta", resumen_ejecutivo: "x", analisis: "x", acciones_recomendadas: "x", fecha_evento: new Date(Date.now() - 600e3).toISOString() }))[1];
const conf = (valores) => j(A, "/config/glpi", "PUT", { valores, borrar: [] }); await conf({ glpi_escal_activo: false });
const E = (t, id, que, d) => j(t, `/escalamientos/${id}/${que}`, "POST", d), motivo = "Se necesita validar el origen", FAB = { nivel: "FABRICA", fabrica: "Fabricante SA" };
const crear = (t, d = {}) => j(t, "/escalamientos", "POST", { caso_id: w.id, motivo, ...d }), abrir = async (t, id) => (await j(t, "/escalamientos/" + id))[1];
const pend = async (t) => (await j(t, "/casos/pendientes"))[1], nov = async (t, id) => (await pend(t)).novedades.find((x) => x.id === id)?.novedad ?? null;
const pase = (nivel) => (nivel === "FABRICA" ? { ...FAB, motivo } : { nivel, motivo });

// ---------- la matriz del diagrama, al crear y al pasar
const MATRIZ = { N1: ["N2", "N3", "ESPECIALISTA"], N2: ["N1", "N3", "ESPECIALISTA"], N3: ["N1", "N2", "ESPECIALISTA"], ESPECIALISTA: ["N1", "N2", "N3", "ESPECIALISTA", "FABRICA"] }, TODOS = [...NIV, "FABRICA"];
for (const de of NIV) {
  [s, r] = await j(T[de], "/escalamientos/destinos"); ver("destinos de " + de, s === 200 && r.nivel === de && r.destinos.join() === MATRIZ[de].join() && r.reglas[de].join() === MATRIZ[de].join() && r.reglas.FABRICA.length === 0 && r.personas.ESPECIALISTA.some((x) => x.id === U.ESP2.id), r);
  for (const a of TODOS) {
    const ok = MATRIZ[de].includes(a); [s, r] = await crear(T[de], pase(a));
    ver(`${de} crea a ${a}: ${ok ? "sí" : "no"}`, ok ? s === 201 && r.nivel === a && r.escala_nivel === de : s === 422 && /No se puede escalar/.test(r.detail), r);
    const dueno = de === "N1" ? "N2" : "N1", x = (await crear(T[dueno], pase(de)))[1]; [s, r] = await E(T[de], x.id, "escalar", pase(a));
    ver(`${de} pasa a ${a}: ${ok ? "sí" : "no"}`, ok ? s === 200 && r.nivel === a && r.estado === (a === "FABRICA" ? "EN_ATENCION" : "PENDIENTE") : s === 422 && (await abrir(T[de], x.id)).nivel === de, r);
  }
}
for (const t of ["LIDER"]) { [, r] = await j(T[t], "/escalamientos/destinos"); ver("el Líder crea a cualquier nivel menos la fábrica", r.nivel === null && r.destinos.join() === NIV.join(), r); ver("tampoco por la API", (await crear(T[t], pase("FABRICA")))[0] === 422); }
ver("el CISO no entra", (await j(T.CISO, "/escalamientos/destinos"))[0] === 403 && (await crear(T.CISO, pase("N3")))[0] === 403 && (await pend(T.CISO)).escalamientos === 0);
ver("nivel inventado", (await crear(T.N1, { nivel: "N9" }))[0] === 422); ver("sin nivel, a N2 (como antes)", (await crear(T.N1))[1].nivel === "N2");

// ---------- solo el nivel que lo tiene lo atiende
let e = (await crear(T.N1, { nivel: "N3", para_id: U.N3.id }))[1];
ver("dirigido a una persona", e.para_nombre === "Nivel N3" && e.notas[0].de === "N1" && e.notas[0].a === "N3", e); ver("le llega el aviso a esa persona", (await nov(T.N3, e.id)) === "asignado" && (await nov(T.N2, e.id)) === null);
for (const x of ["N1", "N2", "ESPECIALISTA"]) for (const [que, d] of [["tomar"], ["devolver", { texto: "falta algo" }], ["resolver", { texto: "listo" }], ["escalar", pase("N2")], ["liberar"], ["fabrica", { texto: "listo" }]]) { [s, r] = await E(T[x], e.id, que, d); ver(`lo de N3 no lo hace ${x}: ${que}`, s === 403 || (s === 409 && que === "liberar"), r); }
r = await abrir(T.N2, e.id); ver("a otro nivel no se le ofrece", !r.gestiona && r.destinos.length === 0); r = await abrir(T.N3, e.id); ver("al suyo sí", r.gestiona && r.destinos.join() === MATRIZ.N3.join(), r); ver("quien no lo tiene puede comentar", (await E(T.N2, e.id, "comentar", { texto: "Dato del N2" }))[0] === 200);
ver("persona de otro nivel", (await crear(T.N1, { nivel: "N3", para_id: U.N2.id }))[0] === 422); ver("la fábrica exige el fabricante", (await crear(T.ESPECIALISTA, { nivel: "FABRICA", fabrica: " " }))[0] === 422);

// ---------- recorrido completo: N1 → N3 → N2 → Especialista → otro especialista → fábrica → especialista → resuelto
await E(T.N3, e.id, "tomar"); [s, r] = await E(T.N3, e.id, "escalar", pase("N2")); ver("baja de N3 a N2 y queda sin tomar", r.nivel === "N2" && r.estado === "PENDIENTE" && !r.atiende_nombre && r.escala_nombre === "Nivel N3" && r.escala_nivel === "N3" && r.creador_nombre === "Nivel N1", r);
ver("avisa a quien lo creó que pasó de nivel, no a quien lo pasó", (await nov(T.N1, e.id)) === "escalado" && (await nov(T.N3, e.id)) === null); ver("N3 ya no lo puede tocar", (await E(T.N3, e.id, "tomar"))[0] === 403);
await E(T.N2, e.id, "tomar"); [, r] = await E(T.N2, e.id, "devolver", { texto: "¿Qué equipo es?" }); ver("pide información a quien se lo pasó (N3), no a quien lo creó", r.estado === "DEVUELTO" && r.nivel === "N2" && (await nov(T.N3, e.id)) === "devuelto" && (await nov(T.N1, e.id)) === "escalado" && (await pend(T.N3)).escalamientos >= 1, r);
r = (await j(T.N3, `/escalamientos?vista=bandeja&cliente_id=${c.id}&tamano=200`))[1]; ver("y le queda en su bandeja", r.nivel === "N3" && r.items.some((x) => x.id === e.id) && r.items.every((x) => x.nivel === "N3" || (x.estado === "DEVUELTO" && x.escala_nivel === "N3")), r.items.map((x) => [x.numero, x.nivel]));
await E(T.N3, e.id, "responder", { texto: "Es el SRV-9" }); r = await abrir(T.N2, e.id); ver("responde y avisa a quien lo atiende", r.novedad === "respondido" && r.estado === "EN_ATENCION" && r.atiende_nombre === "Nivel N2", r); ver("y ya no debe nada", (await nov(T.N3, e.id)) === null);
await E(T.N2, e.id, "escalar", pase("ESPECIALISTA")); await E(T.ESPECIALISTA, e.id, "tomar"); [s, r] = await E(T.ESPECIALISTA, e.id, "escalar", { nivel: "ESPECIALISTA", motivo, para_id: U.ESPECIALISTA.id }); ver("no se lo pasa a sí mismo", s === 422, r);
[s, r] = await E(T.ESPECIALISTA, e.id, "escalar", { nivel: "ESPECIALISTA", motivo, para_id: U.ESP2.id }); ver("horizontal: a otro especialista", s === 200 && r.nivel === "ESPECIALISTA" && r.para_nombre === "Nivel ESP2" && r.estado === "PENDIENTE" && (await nov(T.ESP2, e.id)) === "asignado", r);
await E(T.ESP2, e.id, "tomar"); [s, r] = await E(T.ESP2, e.id, "escalar", { ...FAB, motivo, fabrica_caso: "" }); ver("a la fábrica: lo sigue el especialista", s === 200 && r.nivel === "FABRICA" && r.estado === "EN_ATENCION" && r.atiende_nombre === "Nivel ESP2" && r.fabrica === "Fabricante SA" && !r.fabrica_caso && r.destinos.length === 0, r);
for (const x of ["N1", "N2", "N3"]) ver(`${x} no registra la respuesta de la fábrica`, (await E(T[x], e.id, "fabrica", { texto: "respondió" }))[0] === 403);
for (const [que, d] of [["escalar", pase("N2")], ["devolver", { texto: "falta algo" }], ["liberar"]]) ver("en la fábrica no se puede " + que, (await E(T.ESPECIALISTA, e.id, que, d))[0] === 409);
ver("ni vacío", (await E(T.ESPECIALISTA, e.id, "fabrica", { texto: "  " }))[0] === 422); [, r] = await E(T.ESPECIALISTA, e.id, "fabrica", { caso: "TAC-77" }); ver("número del caso con la fábrica", r.nivel === "FABRICA" && r.fabrica_caso === "TAC-77", r);
[, r] = await E(T.ESPECIALISTA, e.id, "fabrica", { texto: "Se corrige en la versión 7.4.5" }); ver("la respuesta vuelve a especialistas", r.nivel === "ESPECIALISTA" && r.estado === "EN_ATENCION" && r.atiende_nombre === "Nivel ESPECIALISTA" && r.escala_nombre === "Nivel ESPECIALISTA" && r.notas.at(-1).tipo === "fabrica", r); ver("y fuera de la fábrica no se registra", (await E(T.ESPECIALISTA, e.id, "fabrica", { texto: "otra vez" }))[0] === 409);
[s, r] = await E(T.ESPECIALISTA, e.id, "resolver", { texto: "Actualizar a 7.4.5" }); ver("el recorrido queda completo", s === 200 && r.notas.filter((x) => x.a).map((x) => `${x.de}>${x.a}`).join() === "N1>N3,N3>N2,N2>ESPECIALISTA,ESPECIALISTA>ESPECIALISTA,ESPECIALISTA>FABRICA,FABRICA>ESPECIALISTA", r.notas.map((x) => [x.de, x.a]));
for (const x of ["N1", "N2", "N3", "ESP2"]) ver(`resuelto: lo sabe ${x}`, (await nov(T[x], e.id)) === "resuelto"); ver("menos quien lo resolvió", (await nov(T.ESPECIALISTA, e.id)) === null); ver("con el nombre de quien lo hizo", (await pend(T.N1)).novedades.find((x) => x.id === e.id).por === "Nivel ESPECIALISTA");
const seg = (await j(T.N1, "/casos/" + w.id))[1].seguimientos.map((x) => x.comentario).join("|"); ver("la alerta guarda los pasos", ["pasó de N3 a N2", "pasó de N2 a Especialistas", "a Fábrica (Fabricante SA)", "respondió la fábrica"].every((x) => seg.includes(x)), seg.slice(0, 900));
[s, r] = await E(T.N1, e.id, "reabrir", { texto: "El cliente dice que sigue" }); ver("se reabre en el nivel que lo resolvió", s === 200 && r.nivel === "ESPECIALISTA" && r.estado === "PENDIENTE" && r.reaperturas === 1, r);
e = (await crear(T.ESPECIALISTA, { ...FAB, fabrica_caso: "TAC-1" }))[1]; [, r] = await E(T.LIDER, e.id, "resolver", { texto: "Lo cerró la fábrica" }); ver("el Líder actúa en cualquier nivel", r.estado === "RESUELTO", r); [, r] = await E(T.N1, e.id, "reabrir", { texto: "Sigue igual" }); ver("resuelto en la fábrica: se reabre en Especialistas", r.nivel === "ESPECIALISTA" && r.estado === "PENDIENTE", r);

// ---------- el N1 también recibe
e = (await crear(T.N2, { nivel: "N1", para_id: U.N1.id }))[1]; await abrir(T.N1, e.id); const antes = (await pend(T.N1)).escalamientos; [, r] = await E(T.N1, e.id, "tomar"); ver("el N1 toma lo que le escalan", r.estado === "EN_ATENCION" && (await pend(T.N1)).escalamientos === antes - 1, r); ver("y lo resuelve", (await E(T.N1, e.id, "resolver", { texto: "Confirmado con el cliente" }))[1].estado === "RESUELTO");

// ---------- dos a la vez
e = (await crear(T.N1, { nivel: "ESPECIALISTA" }))[1]; const v = await Promise.all([E(T.ESPECIALISTA, e.id, "escalar", pase("N2")), E(T.ESP2, e.id, "escalar", pase("N3"))]); ver("dos lo pasan a la vez: vale uno", v.map((x) => x[0]).sort().join() === "200,403" && (await abrir(T.N1, e.id)).notas.filter((x) => x.a).length === 2, v.map((x) => x[0]));

// ---------- qué puede y qué no un especialista
const yo = (await j(T.ESPECIALISTA, "/auth/yo"))[1]; ver("permisos del especialista", yo.permisos.join() === "escalamientos.ver,kb.ver", yo.permisos);
for (const [u, m, d] of [["/casos", "POST", {}], ["/tablero", "GET"], ["/tablero/sla", "GET"], ["/informes", "GET"], ["/usuarios", "GET"], ["/config", "GET"], ["/gerencial", "GET"], [`/clientes/${c.id}/contrato`, "GET"], [`/casos/${w.id}/anular`, "POST", { motivo: "no debería poder" }], [`/casos/${w.id}/estado`, "POST", {}], [`/escalamientos/${e.id}/respuesta`, "GET"], [`/escalamientos/${e.id}/reabrir`, "POST", { texto: "no debería" }]]) { [s] = await j(T.ESPECIALISTA, u, m, d); ver(`el especialista no: ${m} ${u.replace(/\d+/, "#")}`, s === 403 || s === 422 && m === "POST" && u.endsWith("/estado"), s); }
const fd = new FormData(); fd.append("archivos", new Blob(["hallazgo"]), "hallazgo.txt"); const sub = await fetch(`${B}/escalamientos/${e.id}/adjuntos`, { method: "POST", headers: { Authorization: "Bearer " + T.ESPECIALISTA }, body: fd }), ad = (await sub.json()).adjuntos[0]; ver("adjunta archivos", sub.status === 201 && ad.nombre === "hallazgo.txt"); ver("pero no decide lo que va al cliente", (await j(T.ESPECIALISTA, `/escalamientos/${e.id}/adjuntos/${ad.id}`, "PATCH", { incluir: true }))[0] === 403 && (await j(T.N1, `/escalamientos/${e.id}/adjuntos/${ad.id}`, "PATCH", { incluir: true }))[0] === 200);

// ---------- resumen por nivel
[, r] = await j(T.LIDER, "/escalamientos?tamano=200"); const suma = Object.values(r.resumen.por_nivel).flatMap((x) => Object.values(x)).reduce((a, b) => a + b, 0); ver("los niveles suman lo abierto", suma === r.total && r.nivel === null, [suma, r.total]);
for (const x of TODOS) { const [, l] = await j(T.LIDER, "/escalamientos?tamano=200&nivel=" + x); ver("filtro por " + x, l.items.every((y) => y.nivel === x) && l.total === Object.values(r.resumen.por_nivel[x]).reduce((a, b) => a + b, 0), l.total); }
r = (await j(T.ESPECIALISTA, "/escalamientos?vista=bandeja&tamano=200"))[1]; ver("la bandeja del especialista incluye la fábrica", r.items.some((x) => x.nivel === "FABRICA") && r.items.some((x) => x.nivel === "ESPECIALISTA") && r.total === r.resumen.bandeja, r.resumen);

// ---------- con GLPI: un grupo por nivel, estados y título
[s, r] = await conf({ glpi_url: "http://sim:9000/apirest.php", glpi_app_token: "app-bueno", glpi_user_token: "user-bueno", glpi_sync_minutos: 0, glpi_escal_activo: true, glpi_escal_texto: "Escalamiento N2", glpi_escal_minutos: 60, glpi_escal_grupo_id: 42, glpi_escal_grupo_n3: 43, glpi_escal_grupo_especialista: 44, glpi_escal_grupo_fabrica: 45 }); ver("grupos por nivel", s === 200, r); sim("/_poner/varios/si");
const grupos = (tid) => (glpi().grupos[tid] || []).map((x) => x.groups_id).sort().join(), estado = (tid) => glpi().propios[tid].status;
let g = (await crear(T.N1, { nivel: "N3" }))[1]; const tid = g.glpi_ticket_id; ver("el ticket nace en el grupo y con el título de su nivel", grupos(tid) === "43" && glpi().propios[tid].name.startsWith(`Escalamiento N3 ${g.numero} [${w.numero}]`), [grupos(tid), glpi().propios[tid]?.name]);
[, r] = await E(T.N3, g.id, "escalar", pase("ESPECIALISTA")); ver("al pasar cambia de grupo", !r.glpi_error && grupos(tid) === "44" && !r.notas.some((x) => x.por_publicar), [grupos(tid), r.glpi_error]); ver("y queda escrito en el ticket", pets("/ITILFollowup").at(-1).cuerpo.includes("Escalado de N3 a Especialistas"), pets("/ITILFollowup").at(-1));
await E(T.ESPECIALISTA, g.id, "tomar"); [, r] = await E(T.ESPECIALISTA, g.id, "escalar", { ...FAB, motivo }); ver("en la fábrica: en espera", !r.glpi_error && estado(tid) === 4 && grupos(tid) === "45", [estado(tid), r.glpi_error]); await j(T.N1, "/escalamientos/traer", "POST"); r = await abrir(T.N1, g.id); ver("sincronizar no lo cambia", r.nivel === "FABRICA" && r.estado === "EN_ATENCION", r);
[, r] = await E(T.ESPECIALISTA, g.id, "fabrica", { texto: "Es un error conocido" }); ver("al responder vuelve a en curso", estado(tid) === 2 && grupos(tid) === "44" && pets("/ITILFollowup").at(-1).cuerpo.includes("Respuesta de la fábrica"), [estado(tid), grupos(tid)]);
[, r] = await E(T.ESPECIALISTA, g.id, "escalar", pase("N1")); ver("nivel sin grupo configurado: no se cambia", !r.glpi_error && grupos(tid) === "44", grupos(tid));
sim(`/_ticket/9501/531/3/1/30/${encodeURIComponent(`Escalamiento N3 [${w.numero}] creado allá`)}`); sim(`/_ticket/9502/531/3/1/30/${encodeURIComponent(`Escalamiento Especialista ${w.numero}`)}`); sim(`/_ticket/9503/531/3/1/30/${encodeURIComponent(`Escalamiento N2 ${w.numero}`)}`); sim(`/_ticket/9504/531/3/1/30/${encodeURIComponent("Escalamiento de privilegios SIEM")}`);
[s, r] = await j(T.N1, "/escalamientos/traer", "POST"); const L = Object.fromEntries((await j(T.N1, "/escalamientos?vista=todos&tamano=200"))[1].items.map((x) => [x.glpi_ticket_id, x])); ver("los creados en GLPI llegan al nivel de su título", r.nuevos === 3 && L[9501].nivel === "N3" && L[9502].nivel === "ESPECIALISTA" && L[9503].nivel === "N2", [r, L[9501]?.nivel, L[9502]?.nivel]); ver("una alerta «Escalamiento de privilegios» no se confunde", !L[9504]);
enGlpi("tecnico", 9503, 10); await j(T.N1, "/escalamientos/traer", "POST"); r = await abrir(T.N1, L[9503].id); ver("si en GLPI lo asignan a un N3, pasa a N3", r.nivel === "N3" && r.estado === "EN_ATENCION" && r.atiende_nombre === "Nivel N3" && r.notas.some((x) => x.a === "N3" && x.de === "N2"), r);
sim("/_poner/glpi/no"); g = (await E(T.N3, r.id, "escalar", pase("ESPECIALISTA")))[1]; ver("GLPI caído: el paso se guarda", g.nivel === "ESPECIALISTA" && g.glpi_error, g); sim("/_poner/glpi/si"); [, r] = await E(T.N1, g.id, "glpi"); ver("y se publica al reintentar", !r.glpi_error && !r.notas.some((x) => x.por_publicar) && grupos(9503) === "44", [r.glpi_error, grupos(9503)]);

// ---------- avisos por correo y usuarios
const av = sql("select coalesce(string_agg(asunto || cuerpo || para::text, ' '), '') from avisos where tipo='escalamiento'"); ver("los avisos no llevan el texto ni la fábrica", !/validar el origen|7\\.4\\.5|SRV-9|Fabricante SA/.test(av), av.slice(0, 300));
ver("un usuario con escalamientos dirigidos no se elimina", (await j(A, "/usuarios/" + U.ESP2.id, "DELETE"))[0] === 409); ver("otros roles no válidos", (await j(A, "/usuarios", "POST", { usuario: "ev.x", nombre: "x x", rol: "FABRICA", password: P }))[0] === 422);
sim("/_poner/varios/no"); await conf({ glpi_escal_activo: false, glpi_escal_grupo_id: null, glpi_escal_grupo_n3: null, glpi_escal_grupo_especialista: null, glpi_escal_grupo_fabrica: null });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
process.exit(f ? 1 : 0);
