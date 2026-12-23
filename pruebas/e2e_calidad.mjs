// Gestión de calidad: evaluación del N2 sobre los casos del N1, quién la ve, cómo cuenta por analista y cómo se retira.
// Uso: node e2e_calidad.mjs <puerto> <ruta .env> <bitácora.xlsx>
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env, XLSX] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const py = (c, ...args) => execFileSync("docker", ["exec", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-c", c, ...args], { encoding: "utf8" }).trim().split("\n").pop();
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 500)); } };

const A = await ent("admin", pw), T = { ADMIN: A }, U = {};
for (const [k, rol] of [["N1", "N1"], ["N1B", "N1"], ["N2", "N2"], ["N3", "N3"], ["LIDER", "LIDER"], ["CISO", "CISO"]]) {
  U[k] = (await j(A, "/usuarios", "POST", { usuario: "cal." + k.toLowerCase(), nombre: "Calidad " + k, rol, password: P, email: k === "N1" ? "cal.n1@wexler.com.co" : null }))[1]; T[k] = await ent("cal." + k.toLowerCase(), P);
}
const cli = (await j(A, "/clientes", "POST", { codigo: "CAL", nombre: "Cliente calidad", dia_corte: 1 }))[1], cli2 = (await j(A, "/clientes", "POST", { codigo: "CAL2", nombre: "Cliente calidad 2", dia_corte: 1 }))[1];
const datos = { servicio: "SOC", cliente_id: cli.id, alerta: "PRUEBA calidad", criticidad: "Baja", analisis: "original", fecha_evento: new Date(Date.now() - 600e3).toISOString() };
const nuevo = async (k = "N1", x = {}) => (await j(T[k], "/casos", "POST", { ...datos, ...x }))[1];
const ev = (k, c, d) => j(T[k], `/casos/${c.id}/revision`, "POST", { resultado: "REVISADO", ...d });
const evs = async (k, c) => (await j(T[k], `/casos/${c.id}/evaluaciones`))[1];
const cal = async (k, q = "") => (await j(T[k], "/calidad?" + q))[1];
const de = (d, k) => d.por_analista.find(a => a.id === U[k].id);
const SECRETO = "Texto-privado-7731";

// ---------- validaciones
const c1 = await nuevo();
ver("N1 no evalúa", (await ev("N1B", c1, { evaluacion: "CONFORME" }))[0] === 403); ver("CISO no evalúa", (await ev("CISO", c1, { evaluacion: "CONFORME" }))[0] === 403);
ver("nivel inexistente", (await ev("N2", c1, { evaluacion: "GRAVE" }))[0] === 422);
ver("sin comentario", (await ev("N2", c1, { evaluacion: "MEJORA", motivo: "ANALISIS", observacion: "   " }))[0] === 422);
ver("sin motivo", (await ev("N2", c1, { evaluacion: "MEJORA", observacion: "Falta detalle" }))[0] === 422);
ver("devolver sin evaluación", (await ev("N2", c1, { resultado: "OBSERVADO", observacion: "Falta detalle" }))[0] === 422);
ver("conforme no se devuelve", (await ev("N2", c1, { resultado: "OBSERVADO", evaluacion: "CONFORME", observacion: "Falta detalle" }))[0] === 422);
ver("nada quedó guardado", (await evs("N2", c1)).length === 0 && (await j(T.N2, "/casos/" + c1.id))[1].revision === "PENDIENTE");

// ---------- quién la ve
let [s, c] = await ev("N2", c1, { resultado: "OBSERVADO", evaluacion: "NO_CONFORMIDAD", motivo: "CRITICIDAD", observacion: SECRETO });
ver("no conformidad y devuelto", s === 200 && c.revision === "OBSERVADO", c);
ver("contador del N1", (await j(T.N1, "/casos/pendientes"))[1].mi_calidad === 1); ver("contador ajeno", (await j(T.N1B, "/casos/pendientes"))[1].mi_calidad === 0);
for (const k of ["N2", "N3", "LIDER", "ADMIN"]) { const x = await evs(k, c1); ver("la ve " + k, x.length === 1 && x[0].comentario === SECRETO && x[0].evaluador_nombre === "Calidad N2" && x[0].vista_en === null, x); }
for (const k of ["N1B", "CISO"]) ver("no la ve " + k, (await evs(k, c1)).length === 0);
for (const k of ["N1B", "CISO", "N1", "N2"]) { const t = JSON.stringify((await j(T[k], "/casos/" + c1.id))[1]); ver("el caso no trae la evaluación · " + k, !t.includes(SECRETO) && !/NO_CONFORMIDAD|onformidad/.test(t)); }
ver("tampoco la lista, el correo ni la notificación", !JSON.stringify([await j(T.N1B, "/casos?tamano=50"), await j(T.N1B, `/casos/${c1.id}/notificacion`), await j(T.N2, `/casos/${c1.id}/correo`)]).includes(SECRETO));
let x = await evs("N1", c1); ver("el dueño la ve", x.length === 1 && x[0].comentario === SECRETO, x);
ver("queda vista", (await evs("N2", c1))[0].vista_en !== null && (await j(T.N1, "/casos/pendientes"))[1].mi_calidad === 0);
ver("CISO sin sección", (await j(T.CISO, "/calidad"))[0] === 403);
let d = await cal("N1B", "analista_id=" + U.N1.id); ver("un N1 no ve a otro aunque lo pida", d.propio && d.resumen.evaluados === 0 && d.evaluaciones.length === 0 && d.por_analista.length === 0 && d.por_motivo.length === 0, d);
d = await cal("N1"); ver("el N1 ve lo suyo", d.propio && d.resumen.NO_CONFORMIDAD === 1 && d.evaluaciones.length === 1 && d.por_analista.length === 0, d);

// ---------- corregir no borra: el caso cuenta una vez con la más seria
[s, c] = await j(T.N1, "/casos/" + c1.id, "PUT", { ...c, cliente_id: cli.id, analisis: "corregido" }); ver("corregido vuelve a revisar", c.revision === "PENDIENTE", c);
await ev("N3", c1, { evaluacion: "CONFORME" });
d = await cal("N2", "cliente_id=" + cli.id); let a = de(d, "N1");
ver("sigue como no conformidad y una sola vez", a.evaluados === 1 && a.NO_CONFORMIDAD === 1 && a.CONFORME === 0 && a.reportados === 1 && a.motivo === "CRITICIDAD", a);
ver("se ve corregido", d.evaluaciones.length === 1 && d.evaluaciones[0].corregido === true && d.evaluaciones[0].devuelto === true, d.evaluaciones);
ver("quedan las dos en el caso", (await evs("N2", c1)).filter(e => !e.retirada_en).length === 2);

// ---------- evaluar otra vez sin corrección reemplaza
const c2 = await nuevo(); await ev("N2", c2, { evaluacion: "NO_CONFORMIDAD", motivo: "OTRO", observacion: "Error del revisor" });
await ev("N2", c2, { evaluacion: "ACOMPANAMIENTO", motivo: "REDACCION", observacion: "Mejorar la redacción" });
x = await evs("N2", c2); ver("la anterior no cuenta y se conserva", x.length === 2 && x[0].nivel === "ACOMPANAMIENTO" && !x[0].retirada_en && x[1].retirada_en && /Reemplazada/.test(x[1].retirada_motivo), x);
ver("el N1 solo ve la vigente", (await evs("N1", c2)).length === 1);
a = de(await cal("N2", "cliente_id=" + cli.id), "N1"); ver("cuenta la nueva", a.evaluados === 2 && a.NO_CONFORMIDAD === 1 && a.ACOMPANAMIENTO === 1, a);

// ---------- segundo analista, filtros y sumas
const c3 = await nuevo("N1B"), c4 = await nuevo("N1B", { cliente_id: cli2.id }), c5 = await nuevo("N1B"); await nuevo("N1B"); await nuevo("N2");
await ev("N2", c3, { evaluacion: "MEJORA", motivo: "EVIDENCIA", observacion: "Falta la captura" }); await ev("N2", c4, { evaluacion: "MEJORA", motivo: "EVIDENCIA", observacion: "Falta la captura" });
await ev("N2", c5);   // sin evaluación: conforme
const q = `cliente_id=${cli.id}`; d = await cal("LIDER", q); a = de(d, "N1B");
ver("N1B: reportados, evaluados y pendientes", a.reportados === 3 && a.evaluados === 2 && a.MEJORA === 1 && a.CONFORME === 1 && a.pendientes === 1, a);
ver("el caso del N2 no entra", !de(d, "N2") && d.resumen.reportados === 5, d.resumen);
ver("el resumen es la suma de los analistas", ["reportados", "evaluados", "CONFORME", "ACOMPANAMIENTO", "MEJORA", "NO_CONFORMIDAD", "pendientes"].every(k => d.resumen[k] === d.por_analista.reduce((t, y) => t + y[k], 0)), d);
ver("cada caso cuenta una vez", d.por_analista.every(y => y.CONFORME + y.ACOMPANAMIENTO + y.MEJORA + y.NO_CONFORMIDAD === y.evaluados));
ver("orden: primero la no conformidad", d.por_analista[0].id === U.N1.id, d.por_analista.map(y => y.nombre));
d = await cal("LIDER", `analista_id=${U.N1B.id}`); ver("detalle de un analista con los dos clientes", d.resumen.MEJORA === 2 && d.evaluaciones.every(e => e.analista === "Calidad N1B") && d.por_motivo.length === 1 && d.por_motivo[0].total === 2, d);
ver("filtro por nivel", (await cal("N2", q + "&nivel=MEJORA")).evaluaciones.map(e => e.caso_id).join() === String(c3.id)); ver("nivel conforme no se lista", (await j(T.N2, "/calidad?nivel=CONFORME"))[0] === 422);
ver("fuera del periodo no cuenta", (await cal("N2", q + "&desde=2025-01-01&hasta=2025-01-31")).resumen.reportados === 0);
await j(T.N2, `/casos/${c3.id}/anular`, "POST", { motivo: "Prueba de anulación" }); ver("un caso anulado no cuenta", de(await cal("N2", q), "N1B").MEJORA === 0); await j(T.N2, `/casos/${c3.id}/restaurar`, "POST", { motivo: "Prueba de anulación" });

// ---------- retirar
const e4 = (await evs("N2", c4))[0], ret = (k, id, motivo = "Se registró por error") => j(T[k], `/calidad/evaluaciones/${id}/retirar`, "POST", { motivo });
ver("N1 no retira", (await ret("N1B", e4.id))[0] === 403); ver("otro revisor no retira", (await ret("N3", e4.id))[0] === 403); ver("exige motivo", (await ret("N2", e4.id, "corto"))[0] === 422); ver("no existe", (await ret("N2", 999999))[0] === 404);
ver("el Líder la retira", (await ret("LIDER", e4.id))[0] === 204); ver("dos veces no", (await ret("LIDER", e4.id))[0] === 409);
c = (await j(T.N2, "/casos/" + c4.id))[1]; ver("vuelve a quedar por revisar", c.revision === "PENDIENTE" && c.revisado_por === null, c); ver("ya no cuenta", de(await cal("N2"), "N1B").MEJORA === 1);
ver("queda en la auditoría sin el comentario", (await j(A, "/usuarios/cambios?q=calidad"))[1].items.some(i => i.accion === "retirar" && i.objeto.includes(c4.numero) && !/captura/.test(i.detalle)));
const e1 = (await evs("N2", c1)).find(e => e.nivel === "NO_CONFORMIDAD"); await ret("N2", e1.id); c = (await j(T.N2, "/casos/" + c1.id))[1];
ver("retirar una anterior no reabre el caso", c.revision === "REVISADO" && de(await cal("N2", q), "N1").CONFORME === 1, c.revision);
await j(A, "/usuarios/" + U.N1B.id, "PUT", { usuario: "cal.n1b", nombre: "Calidad N1B", rol: "LIDER", activo: true });   // ascendido: conserva su historial y no lo toca
ver("no retira la de un caso propio", (await ret("N1B", (await evs("N2", c3))[0].id))[0] === 403); ver("sigue en los resultados", de(await cal("N2", q), "N1B")?.MEJORA === 1);

// ---------- casos importados de un N1: evaluación opcional
const sql = (x) => execFileSync("docker", ["exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${x}"`], { encoding: "utf8" }).trim();
const BUSCA = (rol) => sql(`select c.id, c.analista_id, c.fecha_bitacora from casos c join usuarios u on u.id=c.analista_id where c.origen='migracion' and c.anulado_en is null and c.revision is null and c.fecha_bitacora is not null and u.rol='${rol}' order by c.id desc limit 1`).split("|");
const [iid, orig, dia] = BUSCA("N1"), im = { id: +iid }, qi = `desde=${dia}&hasta=${dia}`;
const rev0 = (await j(T.N2, "/casos/pendientes"))[1].por_revisar, rep0 = (await cal("N2", qi)).resumen;
c = (await j(T.N2, "/casos/" + iid))[1]; ver("importado de N1: se puede evaluar y no está por revisar", c.origen === "migracion" && c.evaluable === true && c.revision === null, c);
ver("sin evaluar no cuenta", rep0.reportados === 0 && rep0.evaluados === 0, rep0);
c = (await j(T.N2, "/casos/" + c5.id))[1]; ver("creado por N1: evaluable", c.evaluable === true);
const adm = (await j(A, "/casos", "POST", datos))[1]; ver("creado por el administrador: no", adm.evaluable === false && (await ev("N2", adm, { evaluacion: "CONFORME" }))[0] === 409);
sql(`update usuarios set rol='N2' where id=${orig}`); ver("importado de quien no es N1: no", (await j(T.N2, "/casos/" + iid))[1].evaluable === false && (await ev("N2", im, { evaluacion: "CONFORME" }))[0] === 409); sql(`update usuarios set rol='N1' where id=${orig}`);
[s, c] = await ev("N2", im, { evaluacion: "MEJORA", motivo: "ANALISIS", observacion: "Falta el origen" }); ver("se evalúa", s === 200 && c.revision === "REVISADO", c);
d = await cal("N2", qi); ver("ahora cuenta solo ese", d.resumen.reportados === 1 && d.resumen.evaluados === 1 && d.resumen.MEJORA === 1 && d.por_analista[0]?.id === +orig, d.resumen);
ver("no cambia los pendientes", (await j(T.N2, "/casos/pendientes"))[1].por_revisar === rev0);
const up = new FormData(); up.append("archivo", new Blob([fs.readFileSync(XLSX)]), "b.xlsx"); const ar = await (await fetch(B + "/importaciones/archivo", { method: "POST", headers: { Authorization: "Bearer " + A }, body: up })).json();
[s, x] = await j(A, "/importaciones", "POST", { archivo_id: ar.archivo_id, hoja: "BITACORA", modo: "reemplazar", simular: false, cargar_catalogos: false }); ver("reemplazar bloqueado: se perdería", s === 422 && /evaluación de calidad/.test(x.detail) && (await evs("N2", im)).length === 1, x);
await ret("N2", (await evs("N2", im))[0].id); c = (await j(T.N2, "/casos/" + iid))[1]; ver("al retirarla vuelve a su estado inicial", c.revision === null && c.evaluable && (await cal("N2", qi)).resumen.reportados === 0 && (await j(T.N2, "/casos/pendientes"))[1].por_revisar === rev0, c.revision);
sql(`update casos set analista_id=${U.N1.id} where id=${iid}`);   // el dueño corrige un importado devuelto
[s, c] = await ev("N2", im, { resultado: "OBSERVADO", evaluacion: "NO_CONFORMIDAD", motivo: "CLIENTE", observacion: "Cliente equivocado" }); ver("importado devuelto", s === 200 && c.revision === "OBSERVADO", c);
[s, c] = await j(T.N1, "/casos/" + iid, "PUT", { ...c, analisis: "corregido por el N1" }); ver("el N1 lo corrige y queda por revisar", s === 200 && c.revision === "PENDIENTE", [s, c?.detail]);
await ev("N2", im, { evaluacion: "CONFORME" }); await ret("N2", (await evs("N2", im))[0].id); ver("con otra evaluación vigente queda por revisar", (await j(T.N2, "/casos/" + iid))[1].revision === "PENDIENTE");
await ret("N2", (await evs("N2", im)).find(e => !e.retirada_en).id); sql(`update casos set analista_id=${orig}, revision=null where id=${iid}`);

// ---------- avisos: la observación solo va al correo del propio analista
const AV = `
import json, sys
from app.db import SessionLocal
from app import avisos
from app.config import settings
from app.models import Aviso, Caso, Usuario
settings.avisos_activo, settings.aviso_devuelto, settings.smtp_servidor, settings.smtp_remitente, settings.correo_dominio_propio = True, True, "x", "soc@wexler.com.co", "wexler.com.co"
db = SessionLocal(); r = []
for cid in sys.argv[1:]:
    c = db.get(Caso, int(cid)); avisos.devuelto(db, c, db.query(Usuario).first(), "${SECRETO}"); avisos.evaluado(db, c)
    r.append([[a.para, "${SECRETO}" in a.cuerpo + a.asunto] for a in db.new if isinstance(a, Aviso)]); db.rollback()
print(json.dumps(r, separators=(",", ":")))`;
ver("avisos sin fugas", py(AV, String(c1.id), String(c5.id)) === '[[[["cal.n1@wexler.com.co"],true],[["cal.n1@wexler.com.co"],false]],[[[],false]]]', py(AV, String(c1.id), String(c5.id)));
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`); process.exit(f ? 1 : 0);
