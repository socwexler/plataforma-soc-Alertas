// Presentación gerencial: quién la abre, qué no lleva y que sus cifras sean las mismas del tablero y de Gestión de calidad.
// Uso: node e2e_gerencial.mjs <puerto> <ruta .env> <frontend/src/gerencial/calculo.js>
import fs from "fs";
import { pathToFileURL } from "url";
const [puerto, env, CALC] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`, C = await import(pathToFileURL(CALC));
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { ...(t ? { Authorization: "Bearer " + t } : {}), ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null), r.headers]; };
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 500)); } };

// ---------- solo Líder y Administrador
const A = await ent("admin", pw), T = { ADMIN: A };
for (const rol of ["N1", "N2", "N3", "LIDER", "CISO"]) { await j(A, "/usuarios", "POST", { usuario: "ger." + rol.toLowerCase(), nombre: "Gerencial " + rol, rol, password: P }); T[rol] = await ent("ger." + rol.toLowerCase(), P); }
for (const rol of ["N1", "N2", "N3", "CISO"]) { const [s, d] = await j(T[rol], "/gerencial"); ver("no la abre " + rol, s === 403 && !d?.casos, [s]); ver("sin el permiso " + rol, !(await j(T[rol], "/auth/yo"))[1].permisos.includes("gerencial.ver")); }
for (const rol of ["LIDER", "ADMIN"]) { ver("la abre " + rol, (await j(T[rol], "/gerencial"))[0] === 200); ver("con el permiso " + rol, (await j(T[rol], "/auth/yo"))[1].permisos.includes("gerencial.ver")); }
ver("sin sesión", (await j(null, "/gerencial"))[0] === 401);

// ---------- casos propios de la prueba: alta fuera del objetivo, anulado y evaluado
const cli = (await j(A, "/clientes", "POST", { codigo: "GER", nombre: "Cliente gerencial", dia_corte: 1, servicio_noc: true }))[1], hace = (m) => new Date(Date.now() - m * 6e4).toISOString();
const nuevo = async (x) => (await j(T.N1, "/casos", "POST", { servicio: "SOC", cliente_id: cli.id, alerta: "Alerta gerencial 203.0.113.77", criticidad: "Baja", analisis: "Analisis-privado-5512", fecha_evento: hace(5), ...x }))[1];
const c1 = await nuevo({ criticidad: "Alta", fecha_evento: hace(200) }), c2 = await nuevo({}), c3 = await nuevo({ alerta: "Alerta anulada gerencial" }), c4 = await nuevo({ servicio: "NOC" });
ver("casos creados", [c1, c2, c3, c4].every((c) => c?.id), c1);
ver("anular", (await j(A, `/casos/${c3.id}/anular`, "POST", { motivo: "Prueba de la presentación" }))[0] < 300);
ver("evaluar", (await j(T.N2, `/casos/${c1.id}/revision`, "POST", { resultado: "REVISADO", evaluacion: "MEJORA", motivo: "ANALISIS", observacion: "Comentario-privado-9921" }))[0] === 200);

const [, crudo, cab] = await j(T.LIDER, "/gerencial"), txt = JSON.stringify(crudo), D = C.preparar(crudo);
ver("no se guarda en caché", /no-store/.test(cab.get("cache-control")), cab.get("cache-control"));
for (const [que, s] of [["análisis", "Analisis-privado-5512"], ["comentario de calidad", "Comentario-privado-9921"], ["analista", "Gerencial N1"], ["usuario", "ger.n1"], ["número del caso", c1.numero || c1.codigo || "WX" + c1.id], ["IP del nombre de la alerta", "203.0.113.77"], ["anulado", "Alerta anulada gerencial"]]) ver("no lleva " + que, !txt.includes(s));
const nombres = (await j(A, "/usuarios"))[1].map((u) => u.nombre).filter((x) => x.length > 6); ver("ningún nombre del equipo", nombres.every((x) => !txt.includes(x)), nombres.filter((x) => txt.includes(x)));
ver("ninguna IP", !/\b\d{1,3}(\.\d{1,3}){3}\b/.test(txt));

// ---------- las mismas cifras del tablero, en meses, trimestres y años, con cliente y con servicio
const clientes = (await j(A, "/clientes"))[1], iso = (d) => { const x = C.fechaDe(D, d); return `${x.a}-${String(x.m + 1).padStart(2, "0")}-${String(x.d).padStart(2, "0")}`; };
const m1 = C.inicial(D), hoyM = C.mesDe(D, D.hoy), por = C.agrupar(D.casos, [], (c) => c.cli), grande = por[0].id, mio = D.clientes.findIndex((c) => c.codigo === "GER");
let comparados = 0;
for (const [tipo, mes, c, serv] of [["mes", hoyM, null, null], ["mes", m1, null, null], ["mes", m1 - 1, null, null], ["mes", m1 - 2, grande, null], ["mes", hoyM, mio, null], ["mes", hoyM, mio, 1], ["trimestre", m1, null, null], ["trimestre", m1 - 3, grande, 0], ["anio", hoyM, null, null], ["anio", hoyM - 12, null, null]]) {
  const p = C.periodo(D, tipo, mes); if (p.fin < 0 || p.ini < 0) continue;
  const q = `desde=${iso(p.ini)}&hasta=${iso(p.fin)}` + (c === null ? "" : `&cliente_id=${clientes.find((x) => x.codigo === D.clientes[c].codigo).id}`) + (serv === null ? "" : `&servicio=${serv ? "NOC" : "SOC"}`), t = `${p.nombre} ${c ?? "todos"} ${serv ?? ""}`;
  const fil = C.entre(C.filtrar(D, { cli: c, serv }), p), r = C.resumen(fil), b = (await j(A, "/tablero?" + q))[1], i = b.indicadores; comparados += i.total;
  ver("total · " + t, r.total === i.total, [r.total, i.total]); ver("con respuesta · " + t, r.retro === i.con_retro, [r.retro, i.con_retro]); ver("altas y críticas · " + t, r.alta === i.alta_critica, [r.alta, i.alta_critica]);
  ver("SLA · " + t, r.conTiempo === i.con_tiempo && r.dentro === i.dentro_sla, [r, i]); ver("mediana · " + t, r.mediana === null ? i.mediana_minutos === null : Math.abs(r.mediana - i.mediana_minutos) <= 1, [r.mediana, i.mediana_minutos]);
  ver("personas · " + t, r.personas === b.por_analista.filter((x) => x.total).length, [r.personas, b.por_analista.length]);
  ver("por día o semana suma igual · " + t, C.serie(D, fil, p).reduce((s, x) => s + x.alta + x.resto, 0) === r.total); ver("franjas suman igual · " + t, C.franjas(fil).reduce((s, x) => s + x.r.total, 0) === fil.filter((x) => x.hora !== null).length);
  const top = C.agrupar(fil, [], (x) => x.al)[0]; if (top && b.top_alertas?.length) ver("primera alerta · " + t, top.n === b.top_alertas[0].total, [top.n, b.top_alertas[0]]);
}
ver("se comparó con datos reales", comparados > 1000, comparados);
const mios = C.entre(C.filtrar(D, { cli: mio }), C.periodo(D, "mes", hoyM)); ver("el anulado no cuenta", mios.length === 3, mios); ver("la alta fuera del objetivo", C.resumen(mios).fuera === 1);
ver("evaluación del caso", D.calidad.some((x) => x.cli === mio && D.niveles[x.nivel] === "MEJORA"), D.calidad);

// ---------- periodos (con una fecha fija: 28 de marzo de 2026)
const X = { base0: Date.UTC(2024, 0, 1) / 864e5, primero: 0 }, dia = (a, m, d) => Date.UTC(a, m - 1, d) / 864e5 - X.base0, mes = (a, m) => a * 12 + m - 1; X.hoy = dia(2026, 3, 28);
const es = (p, i, h, ai, ah) => p.ini === dia(...i) && p.fin === dia(...h) && p.antes?.ini === dia(...ai) && p.antes?.fin === dia(...ah);
ver("mes cerrado", es(C.periodo(X, "mes", mes(2026, 1)), [2026, 1, 1], [2026, 1, 31], [2025, 12, 1], [2025, 12, 31]));
ver("mes en curso contra los mismos días", es(C.periodo(X, "mes", mes(2026, 3)), [2026, 3, 1], [2026, 3, 28], [2026, 2, 1], [2026, 2, 28])); ver("se avisa que va en curso", C.periodo(X, "mes", mes(2026, 3)).hasta === "hasta el 28 mar");
ver("no se pasa al mes actual", es(C.periodo({ ...X, hoy: dia(2026, 3, 30) }, "mes", mes(2026, 3)), [2026, 3, 1], [2026, 3, 30], [2026, 2, 1], [2026, 2, 28]));
ver("trimestre", es(C.periodo(X, "trimestre", mes(2025, 11)), [2025, 10, 1], [2025, 12, 31], [2025, 7, 1], [2025, 9, 30])); ver("año en curso", es(C.periodo(X, "anio", mes(2026, 3)), [2026, 1, 1], [2026, 3, 28], [2025, 1, 1], [2025, 3, 28]));
ver("sin datos del periodo anterior no compara", C.periodo({ ...X, primero: dia(2025, 12, 5) }, "mes", mes(2026, 1)).antes === null); ver("abre en el último mes cerrado", C.inicial(X) === mes(2026, 2));

// ---------- redondeos y puntos de atención
ver("porcentajes", C.txtPct(99.6) === "99 %" && C.txtPct(0.4) === "< 1 %" && C.txtPct(100) === "100 %" && C.txtPct(0) === "0 %" && C.txtPct(null) === "—"); ver("tiempos", C.txtMin(54.2) === "54 min" && C.txtMin(120) === "2 h" && C.txtMin(72.4) === "1 h 12 min");
const fila = (k, x) => ({ dia: X.hoy, cli: 0, noc: 0, crit: 2, tac: 0, al: k % 40, min: 10, ok: 1, retro: 1, hora: k % 168, paises: [], quien: 0, ...x }), M = { ...X, clientes: [{ codigo: "AAA", activo: true, contrato_fin: X.hoy + 900 }], alertas: Array(41).fill("x"), aviso_contrato: 60, escalamientos: [] };
const muchos = (k, x) => Array.from({ length: k }, (_, i) => fila(i, x)), pm = C.periodo(X, "mes", mes(2026, 3));
ver("con pocos casos no concluye", C.puntos(M, muchos(10), [], pm).length === 0); ver("todo bien, sin puntos", C.puntos(M, muchos(100), muchos(100), pm).length === 0, C.puntos(M, muchos(100), muchos(100), pm));
const mal = C.puntos(M, [...muchos(80), ...muchos(30, { crit: 1, ok: 0 })], muchos(110), pm); ver("graves fuera del SLA, entre los primeros", mal.slice(0, 2).some((x) => x.nivel === "riesgo" && /graves/.test(x.titulo)), mal); ver("nunca más de seis", mal.length <= 6);
ver("contrato vencido", C.puntos({ ...M, clientes: [{ codigo: "AAA", activo: true, contrato_fin: X.hoy - 1 }] }, muchos(100), muchos(100), pm).some((x) => x.nivel === "riesgo" && /contrato/.test(x.titulo)));

console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN (${n} comprobaciones)`); process.exit(f ? 1 : 0);
