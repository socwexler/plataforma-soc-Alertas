// Envío a SharePoint de los anexos cargados a mano: carpeta sincronizada y Microsoft Graph (simulador). Va después de e2e_sharepoint,
// que deja armada la carpeta de prueba. Argumentos: puerto, .env, carpeta montada (datos/sharepoint de la copia)
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
const [puerto, env, SPDIR] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });
const sql = (q) => dk("exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`).trim();
const py = (c) => dk("exec", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-c", c).trim();
const sim = (r) => py(`import httpx;print(httpx.get('http://sim:9000${r}').text)`);
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 400)); } };
const A = await ent("admin", pw), T = {};
for (const r of ["N1", "N2", "LIDER", "CISO"]) { const u = "spe." + r.toLowerCase(); await j(A, "/usuarios", "POST", { usuario: u, nombre: "SPE " + r, rol: r, password: P }); T[r] = await ent(u, P); }
const put = (valores, borrar = []) => j(T.LIDER, "/config/sharepoint", "PUT", { valores, borrar });
const subir = async (t, iid, archivos) => {
  const fd = new FormData(); for (const [nom, txt] of archivos) fd.append("archivos", new Blob([txt]), nom);
  const r = await fetch(`${B}/informes/${iid}/anexos`, { method: "POST", headers: { Authorization: "Bearer " + t }, body: fd }); return [r.status, await r.json().catch(() => null)];
};
const enviar = (t, iid, tipos) => j(t, `/informes/${iid}/sharepoint/enviar`, "POST", tipos ? { tipos } : {});
const envios = async (iid) => (await j(A, `/informes/${iid}`))[1].envio_sharepoint;
let s, r;

const BASE = "01 Gestión SOC NOC", raiz = path.join(SPDIR, BASE);
const C = { eps: "04 WX - Promedio Mensual EPS", fuentes: "07 WX - Consolidado dispositivos y su estado", paises_entrantes: "10 WX - Eventos de paises diferentes a Colombia entrantes permitidos",
  ips: "15 WX - IPS Ataques PermitidosBloqueados" };
const ARCH = {
  "entrantes.csv": "Pais de Origen;Total\nUnited States;10\nBrazil;4\n",
  "fuentes.csv": "Nombre;IP;Tipo;Estado;Envia logs\nfw-1;10.0.0.1;Firewall;Aprobado;Sí\n",
  "fuentes_NOC.csv": "Nombre;IP;Tipo;Estado\nrt-1;10.1.0.1;Router;Aprobado\n",
  "EPS.csv": '"AVG(Incoming Event Rate)"\n513.68\n',
  "ataques.csv": "Attack Name;Firewall Action;Severity;Total\nSQL Injection;Drop;High;5\n",
};
const ce = (await j(A, "/clientes", "POST", { codigo: "SPE", nombre: "Cliente envío SharePoint", servicio_noc: true }))[1];
const inf = (await j(A, "/informes", "POST", { cliente_id: ce.id, anio: 2026, mes: 10 }))[1], I = inf.id;
const PAT = "SPE_2026-10";

// ---------- se guarda el original de cada anexo cargado a mano
[s, r] = await subir(T.N2, I, Object.entries(ARCH));
ver("carga los 5 anexos", s === 200 && r.errores.length === 0 && r.resultados.length === 5, r?.errores);
let e = r.informe.envio_sharepoint;
ver("5 pendientes de envío", e.length === 5 && e.every(x => !x.enviado_en && !x.ruta), e);
const d = (t) => e.find(x => x.tipo === t);
ver("nombre del periodo", d("paises_entrantes").destino === `${PAT}.csv` && d("fuentes_noc").destino === `${PAT}_NOC.csv` && d("eps").destino === `${PAT}.csv`, e.map(x => [x.tipo, x.destino]));
ver("EPS de una columna va a la carpeta de EPS", d("eps").archivo === "EPS.csv");
[s, r] = await subir(T.N2, I, [["boletines.csv", "Nombre amenaza;Tipo;Fecha;Resumen\nAmenaza X;Malware;2026-10-02;texto\n"]]);
ver("lo que no es de las carpetas no se guarda", s === 200 && r.resultados[0].sharepoint?.startsWith("no se envía") && (await envios(I)).length === 5, r?.resultados);

// ---------- permisos y activación
ver("N1 no envía", (await enviar(T.N1, I))[0] === 403); ver("CISO no envía", (await enviar(T.CISO, I))[0] === 403);
[s, r] = await enviar(T.N2, I); ver("sin SharePoint activo", s === 400 && /no está activada/.test(r.detail), r);

// ---------- carpeta sincronizada
await put({ sharepoint_modo: "carpeta", sharepoint_ruta: BASE });
ver("no existe la carpeta del cliente", !fs.existsSync(path.join(raiz, C.eps, "SPE")));
[s, r] = await enviar(T.N2, I);
ver("envía los 5", s === 200 && r.enviados === 5 && r.errores.length === 0, r);
const leer = (tipo, nombre) => { try { return fs.readFileSync(path.join(raiz, C[tipo], "SPE", nombre), "utf8"); } catch { return null; } };
ver("crea la carpeta del cliente y guarda el archivo tal cual", leer("paises_entrantes", `${PAT}.csv`) === ARCH["entrantes.csv"] && leer("eps", `${PAT}.csv`) === ARCH["EPS.csv"]);
ver("fuentes y NOC en la carpeta de fuentes", leer("fuentes", `${PAT}.csv`) === ARCH["fuentes.csv"] && leer("fuentes", `${PAT}_NOC.csv`) === ARCH["fuentes_NOC.csv"]);
e = r.informe.envio_sharepoint;
ver("queda enviado con su ruta", e.every(x => x.enviado_en && x.enviado_por === "SPE N2" && x.ruta?.endsWith(x.destino) && x.ruta.includes("/SPE/")), e);
ver("en la auditoría", sql("select count(*) from auditoria where accion='enviar' and objeto like 'anexos del informe SPE%'") === "1");
[s, r] = await enviar(T.N2, I); ver("sin pendientes", s === 422 && /No hay anexos por enviar/.test(r.detail), r);
// otro archivo del mismo anexo: reemplaza
const nuevoEps = '"AVG(Incoming Event Rate)"\n600\n';
[s, r] = await subir(T.N2, I, [["EPS nuevo.csv", nuevoEps]]);
ver("el nuevo queda pendiente", r.informe.envio_sharepoint.filter(x => !x.enviado_en).map(x => x.tipo).join() === "eps", r.informe.envio_sharepoint);
[s, r] = await enviar(T.N2, I); ver("reemplaza el del mes", s === 200 && r.enviados === 1 && leer("eps", `${PAT}.csv`) === nuevoEps);
ver("sin temporales en la carpeta", !fs.readdirSync(path.join(raiz, C.eps, "SPE")).some(x => x.startsWith("~$")), fs.readdirSync(path.join(raiz, C.eps, "SPE")));
[s, r] = await enviar(T.N2, I, ["ips"]); ver("reenviar uno", s === 200 && r.enviados === 1);
// quitar el anexo no borra en SharePoint
[s, r] = await j(T.N2, `/informes/${I}/anexos/ips`, "DELETE");
ver("quitar: sale de la lista", s === 200 && !r.envio_sharepoint.some(x => x.tipo === "ips"));
ver("quitar: no borra en SharePoint", leer("ips", `${PAT}.csv`) === ARCH["ataques.csv"]);
// lo traído de SharePoint ya está allá: no queda pendiente
[s, r] = await j(T.N2, `/informes/${I}/sharepoint`, "POST", { archivos: [{ tipo: "paises_entrantes", nombre: `${PAT}.csv` }] });
ver("traer de SharePoint quita el pendiente de ese anexo", s === 200 && r.resultados.length === 1 && !r.informe.envio_sharepoint.some(x => x.tipo === "paises_entrantes"), r?.informe?.envio_sharepoint);
let sa = r.informe.envio_sin_archivo;
ver("sin archivo: el traído dice que ya está allá", sa.length === 1 && sa[0].tipo === "paises_entrantes" && sa[0].motivo === "sharepoint", sa);
// anexo cargado antes de la 0018 (sin original guardado): pide volver a cargarlo; uno quitado no aparece
sql(`delete from informe_anexos_archivo where informe_id=${I} and tipo='fuentes'`);
sa = (await j(A, `/informes/${I}`))[1].envio_sin_archivo;
ver("sin archivo: cargado antes pide volver a cargarlo", sa.some(x => x.tipo === "fuentes" && x.motivo === "antes") && !sa.some(x => x.tipo === "ips"), sa);
await subir(T.N2, I, [["fuentes.csv", ARCH["fuentes.csv"]]]);
sa = (await j(A, `/informes/${I}`))[1].envio_sin_archivo;
ver("al volver a cargarlo sale de esa lista", !sa.some(x => x.tipo === "fuentes"), sa);
await enviar(T.N2, I, ["fuentes"]);
// informe final: se puede enviar (no cambia el informe)
await subir(T.N2, I, [["ataques.csv", ARCH["ataques.csv"]]]);
await j(A, `/informes/${I}/estado`, "POST", { estado: "FINAL" });
[s, r] = await enviar(T.N2, I); ver("con el informe final", s === 200 && r.enviados === 1, r);
await j(A, `/informes/${I}/estado`, "POST", { estado: "BORRADOR" });

// ---------- Microsoft Graph (simulador)
const G = { sharepoint_modo: "graph", sharepoint_sitio: "https://empresa.sharepoint.com/sites/SOC", sharepoint_tenant: "tenant-prueba", sharepoint_cliente_id: "cid-bueno",
  sharepoint_login_url: "http://sim:9000", sharepoint_graph_url: "http://sim:9000/v1.0", sharepoint_ruta: BASE, sharepoint_secreto: "secreto-bueno" };
ver("guarda graph", (await put(G))[0] === 200);
const cg = (await j(A, "/clientes", "POST", { codigo: "SPG", nombre: "Cliente Graph", sharepoint_carpeta: "SPG Carpeta" }))[1];
const ig = (await j(A, "/informes", "POST", { cliente_id: cg.id, anio: 2026, mes: 10 }))[1];
await subir(T.N2, ig.id, [["entrantes.csv", ARCH["entrantes.csv"]], ["EPS.csv", ARCH["EPS.csv"]]]);
const subidos = () => JSON.parse(sim("/_subidos"));
[s, r] = await enviar(T.N2, ig.id);
ver("graph envía", s === 200 && r.enviados === 2 && r.errores.length === 0, r);
let sb = subidos();
const rutaG = `${BASE}/${C.paises_entrantes}/SPG Carpeta/SPG_2026-10.csv`;
ver("crea la carpeta de la ficha del cliente", sb.carpetas.includes(`${BASE}/${C.paises_entrantes}/SPG Carpeta`) && sb.carpetas.includes(`${BASE}/${C.eps}/SPG Carpeta`), sb.carpetas);
ver("sube con el nombre del periodo", sb.archivos[rutaG]?.texto === ARCH["entrantes.csv"], Object.keys(sb.archivos));
const puts = JSON.parse(sim("/_ver")).peticiones.filter(x => x.metodo === "PUT" && x.ruta.includes("/drives/"));
ver("con el token solo hacia Graph", puts.length === 2 && puts.every(x => x.auth === "Bearer tok-sp" && x.ruta.startsWith("/v1.0/")), puts.map(x => x.ruta));
[s, r] = await enviar(T.N2, ig.id, ["paises_entrantes"]);
sb = subidos(); ver("reenviar: la carpeta ya existe (409) y reemplaza", s === 200 && r.enviados === 1 && sb.archivos[rutaG].veces === 2, [r, sb.archivos[rutaG]]);
sim("/_poner/sp_lectura/si");
await subir(T.N2, ig.id, [["EPS.csv", nuevoEps]]);
[s, r] = await enviar(T.N2, ig.id);
ver("sin rol write: avisa", s === 200 && r.enviados === 0 && /rol «write»/.test(r.errores[0] || ""), r);
e = r.informe.envio_sharepoint.find(x => x.tipo === "eps");
ver("queda sin enviar con el error", !e.enviado_en && /rol «write»/.test(e.error || ""), e);
sim("/_poner/sp_lectura/no");
[s, r] = await enviar(T.N2, ig.id); ver("al reintentar se envía y se limpia el error", s === 200 && r.enviados === 1 && !r.informe.envio_sharepoint.find(x => x.tipo === "eps").error);

await put({ sharepoint_modo: "no" });
for (const c of [ce, cg]) await j(A, `/clientes/${c.id}/estado`, "PATCH", { activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
