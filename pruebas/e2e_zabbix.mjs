// Zabbix por API (simulador), anexo de inicios de sesión VPN y anexo Excel del informe.
// Zabbix: configuración y prueba, grupo por cliente (solo Líder/Admin), «Traer de Zabbix» con eventos NOC de tres periodos,
// Top 10, disponibilidad de portales web, agentes, versiones con y sin «auth», errores; secciones nuevas en las salidas.
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const dk = (...a) => execFileSync("docker", a, { encoding: "utf8" });
const sql = (q) => dk("exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`).trim();
const py = (c, ...args) => dk("exec", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-c", c, ...args).trim().split("\n").pop();
const sim = (r) => dk("exec", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-c", `import httpx;print(httpx.get('http://sim:9000${r}').text)`).trim();
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 400)); } };
const A = await ent("admin", pw), T = {};
for (const r of ["N1", "N2", "LIDER", "CISO"]) { const u = "zbx." + r.toLowerCase(); await j(A, "/usuarios", "POST", { usuario: u, nombre: "ZBX " + r, rol: r, password: P }); T[r] = await ent(u, P); }
const put = (valores, borrar = []) => j(T.LIDER, "/config/zabbix", "PUT", { valores, borrar });
let s, r;

// ---------- configuración y prueba de la conexión
for (const x of ["N1", "N2", "CISO"]) ver(`${x} no prueba Zabbix`, (await j(T[x], "/config/zabbix/probar", "POST"))[0] === 403);
[s, r] = await j(T.LIDER, "/config/zabbix/probar", "POST"); ver("sin configurar", s === 400, r);
[s, r] = await put({ zabbix_url: "http://sim:9000/zabbix/api_jsonrpc.php", zabbix_token: "zbx-malo" }); ver("guarda", s === 200, r);
[s, r] = await j(T.LIDER, "/config/zabbix/probar", "POST"); ver("token malo", s === 502 && /rechazó el token/.test(r.detail), r);
[s, r] = await put({ zabbix_token: "zbx-bueno" });
[s, r] = await j(T.LIDER, "/config/zabbix/probar", "POST"); ver("prueba correcta", s === 200 && r.version === "7.0" && r.grupos === 3, r);
let pz = JSON.parse(sim("/_ver")).peticiones.filter(x => x.ruta === "/zabbix/api_jsonrpc.php");
ver("6.4+: token en la cabecera, no en el cuerpo", pz.at(-1).auth === "Bearer zbx-bueno" && !pz.at(-1).cuerpo.includes("zbx-bueno"), pz.at(-1));
const cfg = (await j(T.LIDER, "/config"))[1].find(g => g.grupo === "zabbix");
ver("el token no se devuelve", cfg && !JSON.stringify(cfg).includes("zbx-bueno"), cfg);

// ---------- cliente con grupo de Zabbix (solo Líder/Admin)
const cl = (await j(A, "/clientes", "POST", { codigo: "ZBX", nombre: "Cliente Zabbix", servicio_noc: true, zabbix_grupo: "  Grupo  Prueba NOC " }))[1];
ver("grupo normalizado", cl.zabbix_grupo === "Grupo Prueba NOC", cl);
[s] = await j(T.N2, `/clientes/${cl.id}`, "PUT", { ...cl, zabbix_grupo: "Otro" }); ver("N2 no cambia el grupo", s === 403);
[s, r] = await j(T.N2, `/clientes/${cl.id}`, "PUT", { codigo: cl.codigo, nombre: "Cliente Zabbix S.A.", servicio_noc: true, dia_corte: 1 });
ver("N2 edita sin tocar el grupo: se conserva", s === 200 && r.zabbix_grupo === "Grupo Prueba NOC", r);
const inf = (await j(A, "/informes", "POST", { cliente_id: cl.id, anio: 2026, mes: 10 }))[1], I = inf.id;
ver("el informe dice que hay Zabbix", inf.zabbix?.activo === true && inf.zabbix.grupo === "Grupo Prueba NOC", inf.zabbix);

// ---------- traer de Zabbix
ver("N1 no trae", (await j(T.N1, `/informes/${I}/zabbix`, "POST"))[0] === 403);
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST");
ver("trae", s === 200 && r.resumen.length === 3, r);
const an = JSON.parse(sql(`select anexos from informes where id=${I}`));
const z = an.noc_zabbix;
ver("tres periodos: 2, 4 y 7 eventos (el de las 23:30 del 31 cuenta en octubre)", z.periodos.map(p => p.total).join() === "2,4,7", z.periodos);
ver("por criticidad", ["Crítica", "Alta", "Media", "Baja"].map(c => z.periodos[2].criticidad[c]).join() === "1,4,2,0", z.periodos[2]);
ver("top: host y alerta", z.top[0].host === "srv-linux-1" && z.top[0].total === 3 && /reinició/.test(z.top[0].alerta) && z.top[0].criticidad === "Alta" && z.alertas_distintas === 4, z.top);
ver("cuenta las notificaciones (una por evento) y no el problema sin notificar", z.criterio === "notificaciones" && !z.eventos.some(e => /CPU/.test(e.alerta)), z.eventos.map(e => e.alerta));
ver("lista del periodo con recuperación", z.eventos.length === 7 && z.eventos.filter(e => e.estado === "EN PROBLEMA").length === 1 && z.eventos[0].fecha === "2026-10-03 08:00:00", z.eventos.slice(0, 2));
const pwb = an.portales_web;
ver("portales: tres disparadores, del menos disponible al más", pwb.portales.map(x => `${x.nombre}=${x.disponibilidad}`).join("|") === "Portal Clientes (externo)=99.6|Intranet (externo)=99.73|Portal Clientes (interno)=100", pwb.portales);
ver("la caída que empezó en septiembre cuenta solo desde octubre", pwb.portales[1].tiempo_caido === "2h" && pwb.portales[0].tiempo_caido === "3h" && pwb.promedio === 99.78, pwb.portales);
ver("detalle de indisponibilidad", pwb.indisponibilidad.length === 2 && pwb.indisponibilidad.every(x => x.estado === "RESOLVED"), pwb.indisponibilidad);
const ag = an.agentes_noc;
ver("agentes", ag.total === 4 && ag.activos === 2 && ag.lista[0].estado !== "Activo", ag);
ver("plataformas", JSON.stringify(Object.fromEntries(ag.lista.map(x => [x.host, x.tipo]))) === JSON.stringify({ "Portales WEB Prueba": "Portales", "srv-win-1": "Windows", "fw-1": "Fortinet", "srv-linux-1": "Linux" }), ag.lista);
ver("estado por el último dato del agente", ag.lista.find(x => x.host === "srv-linux-1").estado === "Activo" && ag.lista.find(x => x.host === "srv-linux-1").horas < 1
  && /Sin datos desde hace 7\d h; Get value/.test(ag.lista.find(x => x.host === "srv-win-1").detalle) && ag.lista.find(x => x.host === "fw-1").estado === "Activo", ag.lista);
ver("sin agente y sin datos", ag.lista.find(x => x.host === "srv-win-1").estado === "Sin datos del agente" && /cannot connect/.test(ag.lista.find(x => x.host === "srv-win-1").detalle)
  && ag.lista.find(x => x.host === "Portales WEB Prueba").estado === "Sin agente", ag.lista);
ver("resúmenes en el editor", /7 eventos/.test(r.informe.anexos_resumen.noc_zabbix) && /3 portales/.test(r.informe.anexos_resumen.portales_web) && /4 hosts, 2/.test(r.informe.anexos_resumen.agentes_noc), r.informe.anexos_resumen);
ver("en el historial y la auditoría", r.informe.archivos.at(-1).origen === "Zabbix" && sql(`select count(*) from auditoria where accion='traer' and objeto like 'datos de Zabbix del informe ZBX%'`) === "1");

// con «todos los problemas» cuenta también el que no se notificó
await put({ zabbix_eventos: "problemas" });
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST");
let z2 = JSON.parse(sql(`select anexos->'noc_zabbix' from informes where id=${I}`));
ver("todos los problemas: 8 en octubre", s === 200 && z2.criterio === "problemas" && z2.periodos[2].total === 8, z2.periodos);
await put({ zabbix_eventos: "notificaciones" });
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST");
z2 = JSON.parse(sql(`select anexos->'noc_zabbix' from informes where id=${I}`));
ver("de vuelta a notificaciones: 7", z2.periodos[2].total === 7, z2.periodos);

// ---------- textos y salidas
[s, r] = await j(T.N2, `/informes/${I}/textos/regenerar`, "POST", { claves: ["noc_zabbix", "portales", "fuentes_noc", "recomendaciones"] });
ver("textos", /7 eventos/.test(r.textos.noc_zabbix) && /99,78 %/.test(r.textos.portales) && /4 fuentes integradas al monitoreo NOC/.test(r.textos.fuentes_noc), [r.textos.noc_zabbix, r.textos.portales]);
ver("recomendaciones de portales y agentes", /indisponibilidades de los portales/.test(r.textos.recomendaciones) && /fuentes NOC cuyo agente/.test(r.textos.recomendaciones));
const html = async (e) => (await (await fetch(`${B}/informes/${I}/presentacion?estilo=${e}`, { headers: { Authorization: "Bearer " + T.N2 } })).text());
for (const e of ["interactiva", "ejecutiva"]) {
  const h = await html(e);
  ver(`presentación ${e}: secciones nuevas`, h.includes("Eventos NOC · Zabbix") && h.includes("Disponibilidad de portales web") && h.includes("Fuentes NOC") && h.includes("srv-linux-1 · El host se reinició"), e);
  ver(`presentación ${e}: disponibilidad con coma`, h.includes("99,60 %") && h.includes("100,00 %"), e);
  // portales: un panel por tipo con su «Ver todos», y la lista completa en los datos de la página
  ver(`presentación ${e}: portales externos e internos`, h.includes("Portales externos") && h.includes("Portales internos")
    && h.includes('data-portales="externo"') && h.includes('data-portales="interno"'), e);
  const D = JSON.parse(/<script type="application\/json" id="datos">([\s\S]*?)<\/script>/.exec(h)[1]);
  ver(`presentación ${e}: lista completa de portales sin «(externo)» en el nombre`,
    D.portales.map(x => `${x.k}:${x.n}:${x.d}`).join("|") === "externo:Portal Clientes:99.6|externo:Intranet:99.73|interno:Portal Clientes:100", D.portales);
  ver(`presentación ${e}: el JS abre la lista de portales`, h.includes("verPortales") && h.includes("Buscar portal"), e);
}
// top 15 por tipo, del menos disponible al más; el tipo sale del disparador o, si no lo dice, del nombre
const TOP = `
import json
from app.informes.contenido import grupos_portales
pw = {"portales": [{"nombre": f"Ext {i:02d}", "disparador": 'MONITOREO EXTERNO - Indisponibilidad del servicio web - "x"', "disponibilidad": 100 - i / 10} for i in range(20)]
      + [{"nombre": f"Int {i} (interno)", "disparador": "Indisponibilidad del servicio web", "disponibilidad": 99.0 + i / 10} for i in range(3)]
      + [{"nombre": "Suelto", "disparador": "Indisponibilidad del servicio web", "disponibilidad": 50.0}]}
g = grupos_portales(pw)
s = grupos_portales({"portales": [{"nombre": "Solo", "disparador": "", "disponibilidad": 99.5}]})
print(json.dumps([[x["clave"], x["titulo"], x["total"], len(x["top"]), x["top"][0]["corto"], x["top"][-1]["corto"]] for x in g] + [s[0]["titulo"], grupos_portales(None)], separators=(",", ":")))`;
ver("portales: top 15 por tipo, del menos disponible al más", py(TOP) === JSON.stringify([
  ["externo", "Portales externos", 20, 15, "Ext 19", "Ext 05"], ["interno", "Portales internos", 3, 3, "Int 0", "Int 2"],
  ["otro", "Sin clasificar", 1, 1, "Suelto", "Suelto"], "Portales web", []]), py(TOP));
const W = `
import io, sys
from docx import Document
from app.db import SessionLocal
from app.models import Informe
from app.informes import word, metricas
from app.informes.contenido import armar
with SessionLocal() as db:
    i = db.get(Informe, int(sys.argv[1]))
    d, _ = word.generar(armar(i, metricas.calcular(db, i.cliente, i.periodo_inicio)))
    t = "\\n".join(p.text for p in Document(io.BytesIO(d)).paragraphs)
    print("|".join(str(x in t) for x in ("Gestión de eventos de NOC (Zabbix)", "Fuentes NOC", "Disponibilidad de portales web", "Inicios de sesión VPN fuera de Colombia")))`;
ver("Word: secciones de Zabbix (VPN aún no)", py(W, String(I)) === "True|True|True|False", py(W, String(I)));

// ---------- VPN: se detecta, se guarda el original (sin envío a SharePoint) y aparece en las salidas
const VPN = "receivedtime,message,sourceaddress,eventcountry,accountname,subtype,deviceaction,count\n" +
  "2026-10-04 15:40:07,IPsec connection status change,46.37.84.229,Spain,ENT_A,vpn,tunnel-up,1\n" +
  "2026-10-05 10:00:00,IPsec connection status change,172.61.1.2,United States,USR_B,vpn,tunnel-up,1\n" +
  "2026-10-06 10:00:00,IPsec connection status change,172.61.1.2,United States,USR_B,vpn,tunnel-up,2\n" +
  "2026-10-07 10:00:00,IPsec connection status change,190.1.1.1,Colombia,USR_C,vpn,tunnel-up,1\n" +
  "2026-10-08 10:00:00,IPsec connection status change,177.1.1.1,Brazil,=cmd|' /C calc'!A0,vpn,tunnel-up,1\n";
const fd = new FormData(); fd.append("archivos", new Blob([VPN]), "vpn_octubre.csv");
r = await (await fetch(`${B}/informes/${I}/anexos`, { method: "POST", headers: { Authorization: "Bearer " + T.N2 }, body: fd })).json();
const v = r.informe ? JSON.parse(sql(`select anexos->'vpn' from informes where id=${I}`)) : null;
ver("VPN reconocida", r.errores?.length === 0 && r.resultados[0].tablas[0].tipo === "vpn" && /no tiene carpeta en SharePoint/.test(r.resultados[0].sharepoint), r);
ver("VPN: fuera de Colombia por país y usuario", v.total === 5 && v.usuarios === 3 && v.paises.map(x => `${x.pais}=${x.total}`).join() === "Estados Unidos=3,España=1,Brasil=1" && v.por_usuario[0].usuario === "USR_B", v);
ver("VPN: original guardado y no se ofrece para SharePoint", sql(`select count(*) from informe_anexos_archivo where informe_id=${I} and tipo='vpn' and origen='manual'`) === "1"
  && !r.informe.envio_sharepoint.some(x => x.tipo === "vpn") && !r.informe.envio_sin_archivo.some(x => x.tipo === "vpn"), r.informe.envio_sharepoint);
ver("VPN en el Word", py(W, String(I)).endsWith("True"));
ver("VPN en la presentación", (await html("ejecutiva")).includes("VPN fuera de Colombia") && (await html("interactiva")).includes("Inicios de sesión VPN"));

// ---------- anexo Excel
const bx = await fetch(`${B}/informes/${I}/anexo.xlsx`, { headers: { Authorization: "Bearer " + T.CISO } });
const xbuf = Buffer.from(await bx.arrayBuffer());
ver("CISO descarga el anexo", bx.status === 200 && /spreadsheetml/.test(bx.headers.get("content-type")) && /Anexo_Informe_ZBX/.test(bx.headers.get("content-disposition")), [bx.status, bx.headers.get("content-disposition")]);
const LEER = `
import io, json, sys, httpx
from openpyxl import load_workbook
d = httpx.get(f"http://localhost:8000/api/informes/{sys.argv[1]}/anexo.xlsx", headers={"Authorization": "Bearer " + sys.argv[2]}).content
wb = load_workbook(io.BytesIO(d))
r = {"hojas": wb.sheetnames, "titulo": wb[wb.sheetnames[0]]["A3"].value}
ws = wb["Eventos_NOC"]; r["noc_enc"] = [c.value for c in ws[8] if c.value]; r["noc_filas"] = sum(1 for x in ws.iter_rows(min_row=9, values_only=True) if any(x))
r["noc_zbx_titulo"] = [c.value for c in ws[7] if c.value]
ws = wb["Inicio de sesion VPN"]; r["vpn_enc"] = [c.value for c in ws[8] if c.value]; filas = list(ws.iter_rows(min_row=9))
r["vpn_filas"] = len(filas); r["vpn_formula"] = [(c.value, c.data_type) for c in filas[4] if c.value and str(c.value).startswith("=")]
r["vpn_num"] = filas[2][7].value
r["disp"] = [[c.value for c in x][:4] for x in wb["Disponibilidad"].iter_rows(min_row=9)]
r["indisp"] = sum(1 for x in wb["Indisponibilidad"].iter_rows(min_row=9, values_only=True) if any(x))
r["disp_noc"] = sum(1 for x in wb["Dispositivos_NOC"].iter_rows(min_row=9, values_only=True) if any(x))
print(json.dumps(r, default=str))`;
const ax = JSON.parse(py(LEER, String(I), T.CISO));
ver("hojas del anexo", ax.hojas.join() === "Eventos_SOC,Eventos_NOC,Dispositivos_NOC,Inicio de sesion VPN,Disponibilidad,Indisponibilidad", ax.hojas);
ver("encabezado de Wexler con el cliente y el periodo", /ANEXO INFORME MENSUAL/.test(ax.titulo) && /ZBX - Cliente Zabbix S\.A\./.test(ax.titulo), ax.titulo);
ver("eventos de Zabbix", ax.noc_filas === 7 && ax.noc_enc.join() === "Fecha,Host,Alerta,Severidad,Estado,Recuperación" && /Zabbix \(7\)/.test(ax.noc_zbx_titulo[0]), ax);
ver("VPN: filas del archivo original", ax.vpn_enc[0] === "receivedtime" && ax.vpn_filas === 5 && ax.vpn_num === 2, ax);
ver("un texto que parece fórmula queda como texto", ax.vpn_formula.length === 1 && ax.vpn_formula[0][1] === "s", ax.vpn_formula);
ver("disponibilidad e indisponibilidad", ax.disp.length === 3 && ax.disp[0][0] === "Portal Clientes (externo)" && ax.disp[0][3] === 99.6 && ax.indisp === 2 && ax.disp_noc === 4, ax.disp);

// ---------- quitar, versiones anteriores y errores
[s, r] = await j(T.N2, `/informes/${I}/anexos/noc_zabbix`, "DELETE");
ver("quitar los eventos NOC", s === 200 && !r.anexos_resumen.noc_zabbix && r.anexos_resumen.portales_web && r.zabbix.grupo, r.anexos_resumen);
sim("/_zabbix_version/6.0.30");
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST");
pz = JSON.parse(sim("/_ver")).peticiones.filter(x => x.ruta === "/zabbix/api_jsonrpc.php");
ver("Zabbix 6.0: el token va en «auth» y sin la cabecera", s === 200 && /"auth":\s*"zbx-bueno"/.test(pz.at(-1).cuerpo) && !pz.at(-1).auth && r.informe.anexos_resumen.noc_zabbix, pz.at(-1));
sim("/_zabbix_version/5.0.40");
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST");
ver("Zabbix 5.0: disponibilidad del agente en el host", s === 200 && JSON.parse(sql(`select anexos->'agentes_noc'->>'activos' from informes where id=${I}`)) === 2, r);
sim("/_zabbix_version/7.0.5");
// cliente solo SOC (p. ej. un grupo con solo los portales): trae la disponibilidad, no eventos NOC ni agentes
await j(A, `/clientes/${cl.id}`, "PUT", { codigo: cl.codigo, nombre: "Cliente Zabbix S.A.", servicio_noc: false, dia_corte: 1, zabbix_grupo: "Grupo Prueba NOC" });
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST");
ver("sin servicio NOC: solo portales", s === 200 && r.resumen.length === 1 && r.informe.anexos_resumen.portales_web && !r.informe.anexos_resumen.noc_zabbix && !r.informe.anexos_resumen.agentes_noc, r.resumen);
pz = JSON.parse(sim("/_ver")).peticiones.filter(x => x.ruta === "/zabbix/api_jsonrpc.php").slice(-5).map(x => JSON.parse(x.cuerpo).method);
ver("sin servicio NOC no consulta hosts", !pz.includes("host.get"), pz);

// ---------- portales elegidos por cliente (menú Clientes, N2 o superior)
const D501 = 'MONITOREO EXTERNO - Indisponibilidad del servicio web - "Portal Clientes"', D502 = D501.replace("EXTERNO", "INTERNO");
const D503 = 'MONITOREO EXTERNO - Indisponibilidad del servicio web - "Intranet"';
for (const x of ["N1", "CISO"]) ver(`${x} no ve los portales del cliente`, (await j(T[x], `/clientes/${cl.id}/zabbix`))[0] === 403);
[s, r] = await j(T.N2, `/clientes/${cl.id}/zabbix`);
ver("portales del grupo: todos elegidos por defecto", s === 200 && r.todos && r.grupo === "Grupo Prueba NOC" && !r.error
  && r.portales.map(p => `${p.id}:${p.sugerido}:${p.elegido}`).join("|") === "503:Intranet (externo):true|501:Portal Clientes (externo):true|502:Portal Clientes (interno):true"
  && r.portales.every(p => p.en_zabbix && p.host === "Portales WEB Prueba"), r);
const ppz = (portales, t = T.N2) => j(t, `/clientes/${cl.id}/zabbix/portales`, "PUT", { portales });
ver("lista vacía: se rechaza", (await ppz([]))[0] === 400);
ver("id no válido: se rechaza", (await ppz([{ id: "1 OR 1", disparador: D501 }]))[0] === 422);
ver("sin disparador: se rechaza", (await ppz([{ id: "501", disparador: "   " }]))[0] === 422);
[s, r] = await ppz([{ id: "501", disparador: D501, nombre: "  Portal   de clientes " }, { id: "503", disparador: D503, nombre: "" }, { id: "501", disparador: D501 }]);
ver("N2 elige dos portales (sin repetir)", s === 200 && r.zabbix_portales_elegidos === 2, r);
ver("elección guardada con el nombre limpio", sql(`select zabbix_portales::text from clientes where id=${cl.id}`).includes('"nombre": "Portal de clientes"'), sql(`select zabbix_portales::text from clientes where id=${cl.id}`));
ver("queda en la auditoría", /portales de Zabbix: todos los del grupo → 2 elegidos/.test(sql(`select detalle from auditoria where objeto like '%ZBX%' order by id desc limit 1`)));
[s, r] = await j(T.N2, `/clientes/${cl.id}/zabbix`);
ver("la pantalla muestra la elección", !r.todos && r.portales.filter(p => p.elegido).map(p => p.id).sort().join() === "501,503"
  && r.portales.find(p => p.id === "501").nombre === "Portal de clientes" && r.portales.find(p => p.id === "503").nombre === "", r.portales);
ver("la lista de clientes dice cuántos", (await j(T.N2, "/clientes"))[1].find(c => c.id === cl.id).zabbix_portales_elegidos === 2);
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST");
let pw2 = JSON.parse(sql(`select anexos->'portales_web' from informes where id=${I}`));
ver("traer: solo los elegidos, con su nombre", s === 200 && pw2.portales.map(x => `${x.nombre}=${x.disponibilidad}`).join("|") === "Portal de clientes=99.6|Intranet (externo)=99.73"
  && pw2.filtro === true && pw2.en_zabbix === 3 && Math.abs(pw2.promedio - 99.665) < 0.006, pw2);
ver("el resumen dice que son elegidos", /2 portales \(elegidos de 3 en Zabbix\)/.test(r.informe.anexos_resumen.portales_web), r.informe.anexos_resumen);
pz = JSON.parse(sim("/_ver")).peticiones.filter(x => x.ruta === "/zabbix/api_jsonrpc.php").map(x => JSON.parse(x.cuerpo)).filter(x => x.method === "event.get" && x.params.objectids).at(-1);
ver("solo pide los eventos de los elegidos", pz && pz.params.objectids.sort().join() === "501,503", pz);
// disparador vuelto a crear en Zabbix (otro id, mismo texto) y uno que ya no existe
[s, r] = await ppz([{ id: "9999", disparador: D502, nombre: "Interno" }, { id: "8888", disparador: "MONITOREO EXTERNO - Indisponibilidad del servicio web - \"Borrado\"" }]);
[s, r] = await j(T.N2, `/clientes/${cl.id}/zabbix`);
ver("se reconoce por el texto; el que no está se muestra para quitarlo", r.portales.find(p => p.id === "502").elegido && r.portales.find(p => p.id === "502").nombre === "Interno"
  && r.portales.find(p => p.id === "8888")?.en_zabbix === false && r.portales.find(p => p.id === "8888").sugerido === "Borrado (externo)" && !r.portales.find(p => p.id === "501").elegido, r.portales);
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST");
pw2 = JSON.parse(sql(`select anexos->'portales_web' from informes where id=${I}`));
ver("traer: el vuelto a crear sale, el borrado no", s === 200 && pw2.portales.map(x => x.nombre).join() === "Interno", pw2.portales);
[s, r] = await ppz(null);
ver("volver a todos", s === 200 && r.zabbix_portales_elegidos === null && sql(`select zabbix_portales is null from clientes where id=${cl.id}`) === "t", r);
ver("auditoría de vuelta a todos", /2 elegidos → todos los del grupo/.test(sql(`select detalle from auditoria where objeto like '%ZBX%' order by id desc limit 1`)));
await ppz([{ id: "501", disparador: D501 }]);
[s, r] = await j(T.N2, `/clientes/${cl.id}`, "PUT", { codigo: cl.codigo, nombre: "Cliente Zabbix S.A.", servicio_noc: false, dia_corte: 1 });
ver("N2 edita el cliente: la elección se conserva", s === 200 && r.zabbix_portales_elegidos === 1, r);
await j(A, `/clientes/${cl.id}`, "PUT", { codigo: cl.codigo, nombre: "Cliente Zabbix S.A.", servicio_noc: true, dia_corte: 1, zabbix_grupo: "No existe" });
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST"); ver("grupo inexistente", s === 502 && /No existe el grupo/.test(r.detail), r);
ver("otro grupo: la elección de portales se borra", sql(`select zabbix_portales is null from clientes where id=${cl.id}`) === "t"
  && /portales de Zabbix: 1 elegidos → todos los del grupo/.test(sql(`select detalle from auditoria where objeto like '%ZBX%' order by id desc limit 1`)));
[s, r] = await j(T.N2, `/clientes/${cl.id}/zabbix`);
ver("pantalla con Zabbix sin el grupo: muestra el error", s === 200 && /No existe el grupo/.test(r.error) && r.portales.length === 0, r);
await j(A, `/clientes/${cl.id}`, "PUT", { codigo: cl.codigo, nombre: "Cliente Zabbix S.A.", servicio_noc: true, dia_corte: 1, zabbix_grupo: "" });
[s, r] = await j(T.N2, `/informes/${I}/zabbix`, "POST"); ver("cliente sin grupo", s === 400 && /no tiene grupo/.test(r.detail), r);
ver("sin grupo no se eligen portales", (await ppz(null))[0] === 400);
await j(A, `/informes/${I}/estado`, "POST", { estado: "FINAL" });
ver("informe final: no se trae", (await j(T.N2, `/informes/${I}/zabbix`, "POST"))[0] === 409);
await j(A, `/informes/${I}/estado`, "POST", { estado: "BORRADOR" });
await put({ zabbix_url: "" });
ver("sin URL se desactiva", (await j(T.LIDER, "/config/zabbix/probar", "POST"))[0] === 400);
await j(A, `/clientes/${cl.id}/estado`, "PATCH", { activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
