// Fuente de los anexos por cliente (FortiSIEM, Wazuh, Securonix) y lectura de las tablas de Wazuh.
// Datos inventados con las mismas columnas de los exportes («data.x: Descending» y «Count»). Argumentos: puerto, .env
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const sql = (q) => execFileSync("docker", ["exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`], { encoding: "utf8" }).trim();
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 500)); } };
const A = await ent("admin", pw), T = {};
for (const r of ["N2", "LIDER"]) { const u = "wzh." + r.toLowerCase(); await j(A, "/usuarios", "POST", { usuario: u, nombre: "WZH " + r, rol: r, password: P }); T[r] = await ent(u, P); }
const subir = async (iid, ...archivos) => {
  const fd = new FormData(); for (const [nom, txt] of archivos) fd.append("archivos", new Blob([txt]), nom);
  const r = await fetch(`${B}/informes/${iid}/anexos`, { method: "POST", headers: { Authorization: "Bearer " + T.N2 }, body: fd }); return [r.status, await r.json().catch(() => null)];
};
const csv = (cols, ...filas) => "\ufeff" + [[...cols.map((c) => `"data.${c}: Descending"`), "Count"].join(","), ...filas.map((x) => x.map((v) => (/[, ]/.test(v) ? `"${v}"` : v)).join(","))].join("\n") + "\n";
const informe = async (id) => JSON.parse(sql(`select anexos from informes where id=${id}`) || "{}");
let s, r;

// ---------- fuente del cliente: solo Líder y Admin
const cl = (await j(A, "/clientes", "POST", { codigo: "WZH", nombre: "Cliente Wazuh" }))[1];
ver("por defecto, FortiSIEM", cl.fuente_siem === "FORTISIEM", cl);
[s] = await j(T.N2, `/clientes/${cl.id}`, "PUT", { ...cl, fuente_siem: "WAZUH" }); ver("N2 no cambia la fuente", s === 403, s);
[s] = await j(A, `/clientes/${cl.id}`, "PUT", { ...cl, fuente_siem: "OTRA" }); ver("fuente no válida", s === 422, s);
const inf = (await j(A, "/informes", "POST", { cliente_id: cl.id, anio: 2026, mes: 10 }))[1], I = inf.id;

const PE = csv(["srccountry", "srcintfrole", "action"], ["United States", "wan", "accept", "5,274"], ["Canada", "wan", "close", "1,106"],
  ["Colombia", "wan", "accept", "9,000"], ["Canada", "wan", "deny", "700"], ["Reserved", "wan", "accept", "50"]);
[s, r] = await subir(I, ["paises.csv", PE]);
ver("Wazuh en un cliente de FortiSIEM: se rechaza y dice por qué", s === 200 && r.resultados.length === 0 && /es un exporte de Wazuh y la fuente de este cliente es FortiSIEM/.test(r.errores[0]), r);
[s, r] = await j(T.LIDER, `/clientes/${cl.id}`, "PUT", { ...cl, fuente_siem: "WAZUH" });
ver("el Líder la cambia", s === 200 && r.fuente_siem === "WAZUH", r);
ver("queda en la auditoría", /fuente de los anexos: FORTISIEM → WAZUH/.test(sql("select detalle from auditoria where objeto like 'el cliente WZH%' order by id desc limit 1")));
[s, r] = await j(T.N2, `/clientes/${cl.id}`, "PUT", { codigo: "WZH", nombre: "Cliente Wazuh S.A." }); ver("N2 edita sin enviarla: se conserva", s === 200 && r.fuente_siem === "WAZUH", r);
[s, r] = await j(T.LIDER, `/clientes/${cl.id}`, "PUT", { codigo: "WZH", nombre: "Cliente Wazuh S.A." }); ver("el Líder, sin enviarla, tampoco la borra", s === 200 && r.fuente_siem === "WAZUH", r);
[s, r] = await j(T.N2, `/informes/${I}`); ver("el informe dice su fuente", r.fuente_siem?.nombre === "Wazuh", r.fuente_siem);

// ---------- países
[s, r] = await subir(I, ["paises.csv", PE]);
let an = await informe(I), tb = r.resultados[0]?.tablas[0];
ver("países entrantes por la interfaz wan", tb?.tipo === "paises_entrantes" && an.paises_entrantes?.map((x) => [x.pais, x.total]).join("|") === "Estados Unidos,5274|Canadá,1106", [r, an.paises_entrantes]);
ver("avisa lo bloqueado que no contó", tb?.avisos?.some((a) => /700 eventos bloqueados/.test(a)), tb);
[s, r] = await subir(I, ["trafico.csv", csv(["srcip", "dstcountry", "action", "srccountry", "srcintfrole"], ["10.1.1.1", "United States", "accept", "Reserved", "lan", "1,447,825"],
  ["10.1.1.2", "Ireland", "client-rst", "Reserved", "lan", "300"], ["10.1.1.2", "Ireland", "ip-conn", "Reserved", "lan", "40"], ["10.1.1.2", "Ireland", "dns", "Reserved", "lan", "2"],
  ["10.1.1.3", "Reserved", "accept", "Reserved", "lan", "77"], ["10.1.1.3", "Colombia", "accept", "Reserved", "lan", "88"])]);
an = await informe(I); tb = r.resultados[0]?.tablas[0];
ver("países salientes: destino público y origen privado", an.paises_salientes?.map((x) => [x.pais, x.total]).join("|") === "Estados Unidos,1447825|Irlanda,300", an.paises_salientes);
ver("avisa lo interno y lo fallido", tb?.avisos?.some((a) => /77 eventos entre direcciones privadas/.test(a) && /42 eventos de conexiones fallidas/.test(a)), tb);
ver("los entrantes siguen", an.paises_entrantes?.length === 2);
[s, r] = await subir(I, ["raro.csv", csv(["srccountry"], ["Chile", "5.274"], ["Peru", "12"])]);
an = await informe(I);
ver("sin rol: origen público = entrante; miles con punto; avisa que no trae la acción", an.paises_entrantes[0].total === 5274 && r.resultados[0].tablas[0].avisos.some((a) => /no trae data\.action/.test(a)), [r, an.paises_entrantes]);
await subir(I, ["paises.csv", PE]);
[s, r] = await subir(I, ["diez.csv", csv(["srccountry", "srcintfrole", "action"], ...["Chile", "Peru", "Mexico", "Brazil", "Spain", "Italy", "France", "Japan", "China", "India"].map((p, i) => [p, "wan", "accept", String(100 - i)]))]);
ver("avisa si puede estar recortado", r.resultados[0].tablas[0].avisos.some((a) => /justo 10 valores en «País de origen»/.test(a)), r.resultados[0]);

// ---------- puertos: dos archivos
[s, r] = await subir(I, ["puertos entrantes mal.csv", csv(["dstport", "direction", "service", "dstcountry", "action", "srccountry"], ["443", "outgoing", "udp/443", "Reserved", "pass", "Reserved", "6,021"])]);
ver("tráfico entre privadas: se rechaza y dice qué filtro usar", r.resultados.length === 0 && /entre direcciones privadas/.test(r.errores[0]) && /data\.srcintfrole: wan/.test(r.errores[0]), r);
const COLS = ["srcip", "dstcountry", "action", "srccountry", "srcintfrole", "dstport", "dstintfrole", "service"];
[s, r] = await subir(I, ["puertos_s.csv", csv(COLS, ["10.1.1.1", "Germany", "pass", "Reserved", "lan", "3478", "wan", "MMS", "1,770"], ["10.1.1.1", "Germany", "pass", "Reserved", "lan", "443", "wan", "SSL", "9,000"],
  ["10.1.1.2", "Spain", "pass", "Reserved", "lan", "3478", "wan", "MMS", "230"], ["10.1.1.2", "Spain", "dropped", "Reserved", "lan", "8888", "wan", "SSL", "5"])],
  ["puertos_e.csv", csv(COLS, ["203.0.113.5", "Reserved", "accept", "Chile", "wan", "10443", "lan", "SSL", "15"])]);
an = await informe(I);
ver("puertos salientes: suma por puerto, sin los comunes ni los bloqueados", an.puertos.salientes.map((x) => [x.puerto, x.servicio, x.total]).join("|") === "3478,MMS,2000", an.puertos);
ver("puertos entrantes en otro archivo", an.puertos.entrantes.map((x) => [x.puerto, x.servicio, x.total]).join("|") === "10443,SSL,15", an.puertos);
const env2 = Object.fromEntries(r.informe.envio_sharepoint.map((x) => [x.tipo, x.destino]));
ver("se guardan los dos originales, con su nombre para SharePoint", /_entrantes\.csv$/.test(env2.puertos_entrantes) && /_salientes\.csv$/.test(env2.puertos_salientes) && !env2.puertos, env2);
ver("ninguno queda como «sin archivo»", !r.informe.envio_sin_archivo.some((x) => x.tipo.startsWith("puertos")), r.informe.envio_sin_archivo);

// ---------- IPS
[s, r] = await subir(I, ["IPS.csv", csv(["devname", "srcip", "attack", "action"], ["fw", "203.0.113.1", "udp_flood", "clear_session", "14"], ["fw", "203.0.113.2", "udp_flood", "clear_session", "6"],
  ["fw", "203.0.113.2", "Prueba.Ataque", "dropped", "9"], ["fw", "203.0.113.3", "Otro.Ataque", "pass", "3"])]);
an = await informe(I);
ver("IPS: clear_session y dropped son bloqueados; pass, permitido", JSON.stringify(an.ips.bloqueados.map((x) => [x.ataque, x.total])) === '[["udp_flood",20],["Prueba.Ataque",9]]' && an.ips.permitidos[0]?.total === 3, an.ips);
[s, r] = await subir(I, ["nada.csv", csv(["rule.id"], ["5710", "3"])]); ver("columnas de Wazuh desconocidas: error claro", /no se reconocieron las columnas de Wazuh/.test(r.errores[0]), r);

// ---------- el formato general sigue sirviendo para lo que Wazuh no exporta
[s, r] = await subir(I, ["fuentes.csv", "Nombre;IP;Tipo;Estado;Envia logs\nfw-1;10.0.0.1;Firewall;Aprobado;Sí\nsrv-1;10.0.0.2;Windows;Aprobado;No\n"]);
ver("fuentes y EPS por el formato general, sin aviso", r.errores.length === 0 && !r.resultados[0].tablas[0].avisos, r);
const otro = (await j(A, "/informes", "POST", { cliente_id: cl.id, anio: 2026, mes: 9 }))[1];
[s, r] = await subir(otro.id, ["forti.csv", "Dispositivo que Reporta,Pais de Origen,Total\nfw,Chile,5\n"]);
ver("un archivo de FortiSIEM en un cliente de Wazuh se carga con aviso", r.resultados[0]?.tablas[0].avisos?.some((a) => /no tiene las columnas de Wazuh/.test(a)), r);

// ---------- textos, presentación y anexo Excel
[s, r] = await j(T.N2, `/informes/${I}/textos/regenerar`, "POST", { claves: ["fuentes"] });
ver("el texto nombra a Wazuh", /en la herramienta Wazuh/.test(r.textos.fuentes) && !/FortiSIEM/.test(r.textos.fuentes), r.textos.fuentes);
const pres = async () => (await fetch(`${B}/informes/${I}/presentacion`, { headers: { Authorization: "Bearer " + T.N2 } })).text();
ver("la presentación nombra a Wazuh", /en Wazuh/.test(await pres()));
const xl = Buffer.from(await (await fetch(`${B}/informes/${I}/anexo.xlsx`, { headers: { Authorization: "Bearer " + T.N2 } })).arrayBuffer());
const hojas = JSON.parse(execFileSync("docker", ["exec", "-i", "soc-prueba-api-1", "python", "-c",
  "import sys,io,json,openpyxl;w=openpyxl.load_workbook(io.BytesIO(sys.stdin.buffer.read()));print(json.dumps({s.title:[[c for c in r] for r in s.iter_rows(min_row=7,values_only=True)] for s in w}))"], { input: xl, encoding: "utf8" }));
const texto = (h) => JSON.stringify(hojas[h]);
ver("Excel: encabezados en español y países traducidos", /País de origen/.test(texto("Paises entrantes")) && !/data\./.test(texto("Paises entrantes")), hojas["Paises entrantes"]);
ver("Excel: puertos entrantes y salientes, sin los bloqueados", /Entrantes/.test(texto("Puertos")) && /Salientes/.test(texto("Puertos")) && /10443/.test(texto("Puertos")) && /3478/.test(texto("Puertos")) && !/8888/.test(texto("Puertos")), hojas.Puertos);
ver("Excel: ataques", /udp_flood/.test(texto("Tipos de ataques")), Object.keys(hojas));

// ---------- el informe final no cambia de fuente; quitar puertos quita los dos originales
[s] = await j(A, `/informes/${I}/estado`, "POST", { estado: "FINAL" });
[s] = await j(A, `/clientes/${cl.id}`, "PUT", { ...cl, fuente_siem: "SECURONIX" });
ver("el final sigue diciendo Wazuh", s === 200 && /en Wazuh/.test(await pres()));
await j(A, `/informes/${I}/estado`, "POST", { estado: "BORRADOR" });
ver("en borrador dice la fuente actual", /en Securonix/.test(await pres()));
[s, r] = await j(T.N2, `/informes/${I}/anexos/puertos`, "DELETE");
ver("quitar los puertos", s === 200 && sql(`select count(*) from informe_anexos_archivo where informe_id=${I} and tipo like 'puertos%'`) === "0");

await j(A, `/clientes/${cl.id}/estado`, "PATCH", { activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
