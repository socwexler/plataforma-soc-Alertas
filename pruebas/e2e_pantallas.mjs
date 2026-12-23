// Pantallas del SOC: enlace de solo lectura, modo visitas (nada sensible en la respuesta), cifras iguales al tablero y alertas críticas.
// Uso: node e2e_pantallas.mjs <puerto> <ruta .env>. Va después de e2e_alertas (usa la bandeja de GLPI si está activa).
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const W = `http://127.0.0.1:${puerto}`, B = W + "/api";
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const tv = async (enlace, q = "") => { const r = await fetch(B + "/pantalla/datos" + q, { headers: enlace ? { "X-Pantalla": enlace } : {} }); return [r.status, await r.json().catch(() => null)]; };
const sql = (q) => execFileSync("docker", ["exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`], { encoding: "utf8" }).trim();
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 400)); } };
const A = await ent("admin", pw), T = {};
for (const r of ["N1", "N2", "LIDER", "CISO"]) { await j(A, "/usuarios", "POST", { usuario: "pan." + r.toLowerCase(), nombre: "Pantallas " + r, rol: r, password: P }); T[r] = await ent("pan." + r.toLowerCase(), P); }
const cli = (await j(A, "/clientes", "POST", { codigo: "PNT", nombre: "Cliente Zafiro Pantallas", dia_corte: 1 }))[1];
const base = { nombre: "Sala SOC", vistas: ["pulso", "mapa"] };
let s, r;

// ---------- administración
for (const k of ["N1", "N2", "CISO"]) ver("no administra " + k, (await j(T[k], "/pantallas"))[0] === 403 && (await j(T[k], "/pantallas", "POST", base))[0] === 403);
ver("sin sesión", (await fetch(B + "/pantallas")).status === 401);
for (const [t, d] of [["sin vistas", { vistas: [] }], ["vista inexistente", { vistas: ["otra"] }], ["muy rápida", { segundos: 5 }], ["sin nombre", { nombre: "  " }], ["cliente inexistente", { cliente_id: 999999 }]]) ver(t, (await j(T.LIDER, "/pantallas", "POST", { ...base, ...d }))[0] === 422);
[s, r] = await j(T.LIDER, "/pantallas", "POST", base); const p1 = r, e1 = r?.enlace;
ver("crea y entrega el enlace", s === 201 && /^pan_[\w-]{40,}$/.test(e1) && r.segundos === 25 && r.visitas === false && r.alerta_critica === true, r); ver("las vistas quedan en el orden elegido", r.vistas.join() === "pulso,mapa", r.vistas);
[s, r] = await j(A, "/pantallas"); ver("la lista no trae el enlace", s === 200 && r.length === 1 && !JSON.stringify(r).includes("pan_") && !JSON.stringify(r).includes("huella") && r[0].ultimo_uso === null, r);
ver("solo se guarda la huella", sql("select count(*) from pantallas where huella like 'pan_%'") === "0" && sql("select length(huella) from pantallas") === "64");
ver("queda en cambios, sin el enlace", sql("select count(*) from auditoria where objeto='la pantalla Sala SOC' and accion='crear'") === "1" && sql(`select count(*) from auditoria where coalesce(detalle,'')||objeto like '%${e1.slice(4, 20)}%'`) === "0");

// ---------- el enlace solo sirve para su pantalla
ver("sin enlace", (await tv(""))[0] === 401); ver("enlace inventado", (await tv("pan_" + "x".repeat(43)))[0] === 401); ver("clave de API no sirve", (await tv("soc_" + "x".repeat(43)))[0] === 401);
ver("no abre el resto de la API", (await j(e1, "/casos"))[0] === 401 && (await fetch(B + "/casos", { headers: { "X-Pantalla": e1 } })).status === 401 && (await fetch(B + "/externo/casos", { headers: { "X-Api-Key": e1 } })).status === 401);
[s, r] = await tv(e1); ver("entrega los datos", s === 200 && r.pantalla.vistas.join() === "pulso,mapa" && !("portales" in r) && !("noc" in r) && !("cartera" in r) && r.visitas === false && r.mapa && r.operacion && r.pulso, r);
ver("queda la última conexión", (await j(A, "/pantallas"))[1][0].ultimo_uso !== null);

// ---------- casos: países, tácticas, críticas y anulados
const crea = async (x) => (await j(T.N2, "/casos", "POST", { servicio: "SOC", cliente_id: cli.id, alerta: "Alerta de Cliente Zafiro Pantallas en PNT desde 203.0.113.9", criticidad: "Alta", analisis: "ANALISIS-SECRETO-551", reporting_ip: "198.51.100.77", log_evento: "LOG-SECRETO-552", fecha_evento: new Date(Date.now() - 600e3).toISOString(), ...x }))[1];
const q = "?cliente=" + cli.id, de = async (x = q, e = e1) => (await tv(e, x))[1]; const antes = await de();
ver("cliente sin casos", antes.mapa.total === 0 && antes.mapa.recientes.length === 0 && antes.operacion.por_dia.length === 30 && antes.operacion.sla.con_tiempo === 0 && antes.pulso.alertas.length === 0 && antes.pulso.tacticas.length === 14, antes);
const c1 = await crea({ geolocalizacion: "Holanda / Estados Unidos", tactica_id: "TA0001" }), c2 = await crea({ geolocalizacion: "Colombia", tactica_id: "TA0001" }), c3 = await crea({ geolocalizacion: "N/A" }), c4 = await crea({ geolocalizacion: "Holanda - Paises Bajos", alerta: "Otra alerta" }), c5 = await crea({ geolocalizacion: "Múltiples ubicaciones", alerta: "Por anular" });
r = await de(); const pais = Object.fromEntries(r.mapa.paises.map((p) => [p.pais, p.total]));
ver("países: Holanda es Países Bajos y cada caso cuenta una vez por país", pais["Países Bajos"] === 2 && pais["Estados Unidos"] === 1 && Object.keys(pais).length === 2, pais);
ver("fuera de Colombia", r.mapa.total === 5 && r.mapa.fuera === 2 && r.mapa.recientes.length === 2 && r.mapa.recientes[0].id === c4.id, r.mapa);
ver("el país lleva su ubicación", r.mapa.paises.every((p) => Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180) && r.mapa.recientes[1].paises.length === 2);
ver("hoy y últimos", r.operacion.hoy === 5 && r.operacion.por_dia.at(-1).total === 5 && r.operacion.ultimos.length === 5 && r.operacion.criticidad.Alta === 5, r.operacion);
ver("SLA", r.operacion.sla.con_tiempo === 5 && r.operacion.sla.dentro === 5, r.operacion.sla);
ver("tácticas y alertas", r.pulso.tacticas.find((t) => t.nombre === "Acceso inicial").actual === 2 && r.pulso.alertas[0].actual === 3 && r.pulso.alertas[0].anterior === 0 && r.pulso.alertas[0].tacticas.length === 1, r.pulso);
await j(T.N2, `/casos/${c5.id}/anular`, "POST", { motivo: "Prueba de pantallas" }); r = await de(); ver("el anulado no cuenta", r.mapa.total === 4 && r.operacion.hoy === 4 && !r.operacion.ultimos.some((c) => c.id === c5.id), r.operacion);
let txt = JSON.stringify(r); ver("sin IP, análisis, log ni analista", !/203\.0\.113|198\.51\.100|ANALISIS-SECRETO|LOG-SECRETO|Pantallas N2|pan\.n2/.test(txt), txt); ver("modo SOC con el código del cliente", r.operacion.ultimos[0].cliente === "PNT");
ver("sin críticas", r.criticas.length === 0); const c6 = await crea({ criticidad: "Crítica", geolocalizacion: "Rusia", alerta: "Cifrado masivo" }); r = await de();
ver("la crítica se anuncia", r.criticas.length === 1 && r.criticas[0].id === "c" + c6.id && r.criticas[0].titulo === "Cifrado masivo" && r.criticas[0].pais === "Rusia" && r.criticas[0].tipo === "caso", r.criticas);
sql(`update casos set creado_en = now() - interval '11 minutes' where id = ${c6.id}`); ver("solo si acaba de entrar", (await de()).criticas.length === 0);

// ---------- cifras iguales al tablero
const dia = (d) => new Date(Date.now() - 5 * 36e5 - d * 864e5).toISOString().slice(0, 10);
for (const x of ["", cli.id]) {
  const tb = (await j(T.N2, `/tablero?desde=${dia(29)}&hasta=${dia(0)}${x ? "&cliente_id=" + x : ""}`))[1], d = await de(x ? "?cliente=" + x : "");
  ver("igual al tablero " + (x || "todos"), d.mapa.total === tb.indicadores.total && d.operacion.sla.dentro === tb.indicadores.dentro_sla && d.operacion.sla.con_tiempo === tb.indicadores.con_tiempo && d.operacion.por_dia.reduce((a, y) => a + y.total, 0) === tb.indicadores.total && d.pulso.alertas.length <= 20 && d.pulso.alertas[0].actual === tb.top_alertas[0].total, [d.mapa.total, tb.indicadores]);
}

// ---------- alertas por tratar
if (r.operacion.bandeja) {
  sql(`insert into alertas (glpi_ticket_id, cliente_id, titulo, criticidad, fecha_alerta, estado) values (990001, ${cli.id}, 'SIEM ALERTA-RESERVADA 203.0.113.50', 'Crítica', now(), 'POR_REPORTAR')`);
  r = await de(); const a = r.operacion.pendientes[0]; ver("alerta por tratar con su reloj", r.operacion.por_tratar === 1 && a.titulo === "SIEM ALERTA-RESERVADA IP" && Date.parse(a.vence) > Date.now() && a.minutos > 0 && a.en_gestion === false, a);
  ver("alerta crítica por reportar", r.criticas.length === 1 && r.criticas[0].tipo === "alerta" && r.criticas[0].titulo.includes("ALERTA-RESERVADA"), r.criticas);
  r = await de(q + "&visitas=true"); ver("en visitas no van sus títulos ni tiempos", r.operacion.pendientes === null && r.operacion.por_tratar === 1 && r.criticas[0].titulo === null && !JSON.stringify(r).includes("RESERVADA"), r.criticas);
} else console.log("  (sin la bandeja de GLPI: no se probaron los relojes)");

// ---------- modo visitas
const nombres = (await j(A, "/clientes"))[1].flatMap((c) => [c.codigo, c.nombre]).filter((x) => x.length > 2), sensible = (d) => { const t = JSON.stringify(d).replace(/"\w+":/g, "");   // solo los valores: un cliente puede llamarse como un campo
  return nombres.filter((x) => new RegExp("(?<![\\p{L}\\d_])" + x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\d_])", "iu").test(t)); };
r = await de("?visitas=true"); ver("visitas: ningún nombre de cliente", r.visitas && sensible(r).length === 0, sensible(r)); ver("visitas: sin SLA", r.operacion.sla === null && r.operacion.pendientes === null && !/vence|minutos|con_tiempo/.test(JSON.stringify(r)));
r = await de(q + "&visitas=true"); ver("visitas: el nombre tampoco sale en el título", r.pulso.alertas[0].alerta === "Alerta de cliente en cliente desde IP" && /^Cliente \d+$/.test(r.operacion.ultimos[0].cliente), r.pulso.alertas);
[s, r] = await j(T.LIDER, "/pantallas/" + p1.id, "PUT", { ...base, visitas: true }); ver("se activa desde la plataforma", s === 200 && r.visitas === true, r);
r = await de("?visitas=false"); ver("la pantalla no puede quitarlo", r.visitas === true && r.operacion.sla === null && sensible(r).length === 0 && r.pantalla.visitas === true);

// ---------- cliente fijo
[s, r] = await j(T.LIDER, "/pantallas", "POST", { nombre: "Solo PNT", vistas: ["operacion"], cliente_id: cli.id }); const p2 = r, e2 = r.enlace, otro = (await j(A, "/clientes"))[1].find((c) => c.id !== cli.id);
r = await de(otro ? "?cliente=" + otro.id : "", e2); ver("cliente fijo", r.cliente === cli.id && r.mapa.total === 5 && r.clientes.length === 1 && r.pantalla.cliente_fijo === true, [r.cliente, r.mapa.total, r.clientes]); ver("cliente inexistente", (await tv(e1, "?cliente=999999"))[0] === 422);

// ---------- ataques y puertos: lo que el analista escribe en el análisis
await j(T.LIDER, "/pantallas/" + p1.id, "PUT", { ...base, vistas: ["ataques", "mapa"] }); const a0 = (await de()).ataques;
ver("la vista se puede elegir y está vacía", (await de()).pantalla.vistas.join() === "ataques,mapa" && a0.con_datos === 0 && a0.flujo.length === 0 && a0.puertos.length === 0 && a0.ips.length === 0, a0);
const bloque = "DETALLES DEL EVENTO\n\nSOURCE IP: 192.168.128.131\nDESTINATION IP: 172.16.2.54\nDESTINATION PORT: 53\nFIREWALL ACTION: detected\nFIREWALL RULE: 693\nATTACK NAME: DNS.Undersized.Message\n\nSe evidenció tráfico DNS.";
await crea({ alerta: "Ataque A", geolocalizacion: "N/A", analisis: bloque });
await crea({ alerta: "Ataque B", geolocalizacion: "Brasil", reporting_ip: "9.9.9[.]9", analisis: "IP ORIGEN: 8.8.4[.]4 / 9.9.9.9\nIP DESTINO: 172.16.2[.]54\nPUERTO DESTINO: 445, 3389 (2 eventos)\nACCIÓN FIREWALL: DENY\nFIRMA IPS: Firma.Prueba (ID: 77)" });
await crea({ alerta: "Ataque C", geolocalizacion: "Brazil", analisis: "SOURCE IP / IP ORIGEN:\n8.8.4[.]4\n10.0.0[.]9\n\nDESTINATION TCP/UDP PORT: 445\nFIREWALL ACTION: DETECTED (PERMITIDO)\nATTACK NAME: firma.prueba" });
const x5 = await crea({ alerta: "Ataque anulado", geolocalizacion: "Brasil", analisis: "SOURCE IP: 8.8.4.4\nDESTINATION PORT: 21\nFIREWALL ACTION: allow" }); await j(T.N2, `/casos/${x5.id}/anular`, "POST", { motivo: "Prueba de pantallas" });
await crea({ alerta: "Sin datos", geolocalizacion: "N/A", analisis: "ACCIONES RECOMENDADAS: bloquear la IP\nUSUARIO: x" });
let q4 = (await de()).ataques; const fl = (o, p, a) => q4.flujo.find((x) => x.origen === o && x.puerto === p && x.accion === a)?.total;
ver("flujo: origen, puerto y acción", q4.con_datos === 3 && q4.flujo.length === 3 && fl("Red interna", "53", "detectado") === 1 && fl("Brasil", "445", "bloqueado") === 1 && fl("Brasil", "445", "permitido") === 1, q4.flujo);
ver("puertos con su servicio", q4.puertos.map((p) => `${p.puerto}:${p.actual}`).join() === "445:2,53:1,3389:1" && q4.puertos[0].servicio === "Archivos SMB" && q4.puertos[1].servicio === "DNS", q4.puertos);
ver("firmas sin importar mayúsculas ni el identificador", q4.firmas.length === 2 && q4.firmas[0].nombre.toLowerCase() === "firma.prueba" && q4.firmas[0].actual === 2 && q4.firmas[1].nombre === "DNS.Undersized.Message" && q4.firmas[1].accion === "detectado", q4.firmas);
ver("IP externa repetida, sin la del equipo que reporta", q4.ips.length === 1 && q4.ips[0].ip === "8.8.4.4" && q4.ips[0].casos === 2 && q4.ips[0].pais === "Brasil" && q4.ips[0].accion === "permitido", q4.ips);
const antesIp = (await de("")).ataques; ver("con un solo cliente no cruza", !antesIp.ips.some((x) => x.ip === "8.8.4.4"), antesIp.ips);
await crea({ cliente_id: otro.id, alerta: "Ataque D", analisis: "SOURCE IP: 8.8.4.4 y 9.9.9.9\nFIREWALL ACTION: allow" }); const todas = (await de("")).ataques;
ver("IP en varios clientes", todas.ips_total === antesIp.ips_total + 1 && todas.ips.length <= 6 && !todas.ips.some((x) => x.ip === "9.9.9.9") && todas.ips.every((x) => x.clientes.length > 1), todas.ips);
ver("nunca una IP interna", !/192\.168\.|172\.16\.|10\.0\.0/.test(JSON.stringify(await de(""))));
r = await de("?visitas=true"); ver("visitas: ninguna IP, solo cuántas", r.ataques.ips === null && r.ataques.ips_total === todas.ips_total && !/\d{1,3}(\.\d{1,3}){3}/.test(JSON.stringify(r)) && sensible(r).length === 0);

// ---------- clientes: suma lo mismo que el mapa; sin Zabbix configurado las otras dos lo dicen
[s, r] = await j(T.LIDER, "/pantallas/" + p1.id, "PUT", { ...base, vistas: ["clientes", "portales", "noc", "clientes"] }); ver("cambia el orden y quita repetidas", s === 200 && r.vistas.join() === "clientes,portales,noc", r.vistas);
r = await de(""); let mio = r.cartera.find((c) => c.id === cli.id); const suma = (l) => l.reduce((a, b) => a + b, 0);
ver("clientes: el total es el del mapa", suma(r.cartera.map((c) => c.total)) === r.mapa.total && r.cartera.every((c) => suma(c.dias) === c.total && suma(Object.values(c.criticidad)) === c.total && c.dias.length === 30), [suma(r.cartera.map((c) => c.total)), r.mapa.total]);
ver("clientes: detalle", mio.nombre === "PNT" && mio.hoy === mio.total && mio.sin_retro === mio.total && mio.alertas.length === 3 && mio.paises.includes("Países Bajos") && !/203\.0\.113/.test(JSON.stringify(mio)), mio);
ver("clientes: filtrado queda uno", (await de()).cartera.length === 1); r = await de("?visitas=true"); ver("clientes en visitas: sin nombres ni pendientes", r.cartera.every((c) => /^Cliente \d+$/.test(c.nombre) && c.sin_retro === null) && sensible(r).length === 0, sensible(r));
if (r.portales.estado === "sin_configurar") ver("sin Zabbix lo dice", r.portales.lista.length === 0 && r.noc.equipos.length === 0 && r.noc.estado === "sin_configurar", r.portales);

// ---------- vista previa, enlace nuevo, deshabilitar y eliminar
ver("vista previa del administrador", (await j(T.LIDER, `/pantallas/${p2.id}/datos`))[1].cliente === cli.id); for (const k of ["N1", "N2", "CISO"]) ver("vista previa vedada " + k, (await j(T[k], `/pantallas/${p2.id}/datos`))[0] === 403);
[s, r] = await j(T.LIDER, `/pantallas/${p2.id}/enlace`, "POST"); ver("enlace nuevo", s === 200 && r.enlace !== e2 && (await tv(e2))[0] === 401 && (await tv(r.enlace))[0] === 200); const e3 = r.enlace;
await j(T.LIDER, "/pantallas/" + p2.id, "PUT", { nombre: "Solo PNT", vistas: ["operacion"], cliente_id: cli.id, activa: false }); ver("deshabilitada", (await tv(e3))[0] === 401);
await j(T.LIDER, "/pantallas/" + p2.id, "PUT", { nombre: "Solo PNT", vistas: ["operacion"], cliente_id: cli.id }); ver("habilitada otra vez", (await tv(e3))[0] === 200);
ver("elimina", (await j(T.LIDER, "/pantallas/" + p2.id, "DELETE"))[0] === 204 && (await tv(e3))[0] === 401 && (await j(T.LIDER, "/pantallas/" + p2.id, "DELETE"))[0] === 404);

// ---------- la página
const h = await fetch(W + "/pantalla"), html = await h.text(), csp = h.headers.get("content-security-policy") || "";
ver("la página abre", h.status === 200 && html.includes("Pantalla SOC") && !html.includes('id="root"')); ver("con la política de seguridad", /script-src 'self'(;|$)/.test(csp) && /frame-ancestors 'none'/.test(csp) && !/<script(?![^>]*\bsrc=)/.test(html), csp);
for (const u of [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((x) => x[1])) ver("recurso " + u, (await fetch(W + u)).status === 200);
ver("la aplicación sigue igual", (await (await fetch(W + "/casos")).text()).includes('id="root"'));
await j(T.LIDER, "/pantallas/" + p1.id, "PUT", { ...base, vistas: ["mapa", "operacion", "pulso", "ataques", "portales", "noc", "clientes"] });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
process.exit(f ? 1 : 0);
