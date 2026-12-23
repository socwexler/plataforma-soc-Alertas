// Pantallas del SOC con Zabbix (simulador, «Grupo Prueba Vivo»): portales web, equipos NOC, modo visitas y fallas.
// También la disponibilidad del informe cuando el portal está caído desde antes del periodo. Va después de e2e_zabbix.
import fs from "fs";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim();
const A = (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: "admin", password: pw }) })).json()).access_token;
const j = async (u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + A, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const py = (c) => execFileSync("docker", ["exec", "-i", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-"], { encoding: "utf8", input: c }).trim().split("\n").pop();
let f = 0, n = 0, r, s; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 500)); } };
const cerca = (a, b, m = 0.06) => Math.abs(a - b) <= m;

[s, r] = await j("/config/zabbix", "PUT", { valores: { zabbix_url: "http://sim:9000/zabbix/api_jsonrpc.php", zabbix_token: "zbx-bueno" }, borrar: [] }); ver("configura Zabbix", s === 200, r);
const cl = (await j("/clientes", "POST", { codigo: "PVZ", nombre: "Cliente Vivo Zabbix", servicio_noc: true, zabbix_grupo: "Grupo Prueba Vivo" }))[1];
const otro = (await j("/clientes", "POST", { codigo: "PVS", nombre: "Cliente Sin Zabbix" }))[1];
const p = (await j("/pantallas", "POST", { nombre: "NOC vivo", vistas: ["portales", "noc"] }))[1];
const tv = async (q = "") => (await fetch(B + "/pantalla/datos" + q, { headers: { "X-Pantalla": p.enlace } })).json(), Q = "?cliente=" + cl.id;
const t0 = Date.now(); r = await tv(Q); ver("la primera respuesta no espera a Zabbix", Date.now() - t0 < 3000 && ["cargando", "listo"].includes(r.portales.estado), r.portales);
for (let i = 0; i < 40 && r.portales.estado === "cargando"; i++) { await new Promise((x) => setTimeout(x, 500)); r = await tv(Q); }

// ---------- portales
const P = Object.fromEntries(r.portales.lista.map((x) => [x.nombre, x])), hoy0 = Date.parse(new Date(Date.now() - 5 * 36e5).toISOString().slice(0, 10) + "T00:00:00-05:00"), largo = (Date.now() - hoy0) / 36e5 + 29 * 24;
ver("todos los del grupo, con su tipo", r.portales.estado === "listo" && r.portales.lista.length === 4 && P["Vivo Viejo"]?.tipo === "interno" && P["Vivo Uno"]?.tipo === "externo" && P["Vivo Uno"].cliente === "PVZ", r.portales);
ver("caída de 24 h ya recuperada", !P["Vivo Uno"].caido && P["Vivo Uno"].caidas === 1 && cerca(P["Vivo Uno"].disponibilidad, 100 - 2400 / largo) && P["Vivo Uno"].desde === null, P["Vivo Uno"]);
ver("por día", P["Vivo Uno"].por_dia.length === 30 && cerca(P["Vivo Uno"].por_dia.reduce((a, b) => a + 100 - b, 0), 100, 0.2) && P["Vivo Uno"].por_dia.at(-1) === 100, P["Vivo Uno"].por_dia);
ver("caído ahora, desde hace 2 h", P["Vivo Dos"].caido && !P["Vivo Dos"].prolongada && cerca((Date.now() - Date.parse(P["Vivo Dos"].desde)) / 36e5, 2, 0.6) && P["Vivo Dos"].disponibilidad < 100 && P["Vivo Dos"].disponibilidad > 99, P["Vivo Dos"]);
for (const k of ["Vivo Viejo", "Vivo Largo"]) ver(`${k}: caído todo el periodo`, P[k].caido && P[k].prolongada && P[k].disponibilidad === 0 && P[k].por_dia.every((x) => x === 0), P[k]);
const inf = JSON.parse(py(`
import json
from datetime import date, timedelta
from app import configuracion, zabbix
from app.db import SessionLocal
with SessionLocal() as db: configuracion.cargar(db)
h = date.today()
print(json.dumps({x["nombre"]: x["disponibilidad"] for x in zabbix.traer("Grupo Prueba Vivo", [(h - timedelta(days=30), h - timedelta(days=1), "x")], noc=False)["portales_web"]["portales"]}))`));
ver("el informe tampoco los da por disponibles", inf["Vivo Viejo (interno)"] === 0 && inf["Vivo Largo (externo)"] === 0 && inf["Vivo Uno (externo)"] > 96 && inf["Vivo Uno (externo)"] < 97, inf);

// ---------- equipos NOC
const E = Object.fromEntries(r.noc.equipos.map((x) => [x.nombre, x])); ver("equipos; el que se llama como su IP lleva su número", Object.keys(E).sort().join() === "Equipo 202 de Zabbix,Portales VIVO,srv-vivo", Object.keys(E));
ver("problemas por equipo, del más grave al menos", E["srv-vivo"].severidad === "Alta" && E["srv-vivo"].total === 1 && E["srv-vivo"].problemas[0].nombre === "CPU alta en IP" && E["Equipo 202 de Zabbix"].severidad === "Baja" && E["Equipo 202 de Zabbix"].total === 2 && E["Portales VIVO"].total === 3, E);
ver("sin datos del agente", E["Equipo 202 de Zabbix"].sin_datos && !E["srv-vivo"].sin_datos && !E["Portales VIVO"].sin_datos); ver("por severidad, las informativas aparte", r.noc.por_severidad.Alta === 4 && r.noc.por_severidad.Baja === 1 && r.noc.por_severidad.Informativa === 1 && r.noc.por_severidad["Crítica"] === 0, r.noc.por_severidad);
ver("recientes, sin informativas", r.noc.ultimos.length === 5 && r.noc.ultimos[0].nombre === "CPU alta en IP" && r.noc.ultimos[0].equipo === E["srv-vivo"].id, r.noc.ultimos);
ver("ninguna IP interna ni la dirección de Zabbix", !/10\.77\.|sim:9000|zbx-/.test(JSON.stringify(r)));

// ---------- elección de portales, visitas, filtro y servicio NOC
[s, r] = await j(`/clientes/${cl.id}/zabbix/portales`, "PUT", { portales: [{ id: "802", disparador: 'MONITOREO EXTERNO - Indisponibilidad del servicio web - "Vivo Dos"', nombre: "Portal principal" }] }); ver("elige portales", s === 200, r);
r = await tv(Q); ver("solo los elegidos, con el nombre del informe", r.portales.lista.length === 1 && r.portales.lista[0].nombre === "Portal principal", r.portales.lista);
r = await tv(Q + "&visitas=true"); const V = r.portales.lista[0];
ver("visitas: portales sin nombre ni hora de caída", V.nombre === "Portal 1" && V.id === "p1" && V.desde === null && V.caido === true, V);
ver("visitas: equipos sin nombre ni problemas", r.noc.ultimos === null && r.noc.equipos.every((x) => /^Equipo \d$/.test(x.nombre) && /^e\d$/.test(x.id) && !x.problemas.length), r.noc);
const seVe = /PVZ|Vivo|srv-|Portal principal|CPU|Reinicio|10\.77|"\d+-\d+"/.exec(JSON.stringify([r.portales, r.noc, r.cartera, r.clientes])); ver("visitas: nada que identifique", !seVe, seVe && [seVe[0], seVe.input.slice(seVe.index - 60, seVe.index + 60)]);
r = await tv("?cliente=" + otro.id); ver("cliente sin Zabbix: vacío", r.portales.lista.length === 0 && r.noc.equipos.length === 0 && r.portales.estado === "listo", r.portales);

// ---------- si Zabbix falla: queda lo último leído y desde cuándo falla; una sola lectura para muchas peticiones
r = JSON.parse(py(`
import json, time
from app import configuracion, zabbix, zabbix_vivo as v
from app.db import SessionLocal
with SessionLocal() as db: configuracion.cargar(db)
n, real = [0], v._consultar
def cuenta(*a):
    n[0] += 1
    return real(*a)
v._consultar = cuenta
def espera():
    while v._leyendo: time.sleep(.05)
G = {"Grupo Prueba Vivo": True}
for _ in range(20): v.leer(G)
espera(); a = v.leer(G)["Grupo Prueba Vivo"]; una = n[0]
v.CADA = 0; zabbix.settings.zabbix_token = "zbx-malo"; v.leer(G); espera(); v.CADA = 99
b = v.leer(G)["Grupo Prueba Vivo"]
print(json.dumps({"una": una, "a": [len(a["portales"]), a["falla_desde"]], "b": [len(b["portales"]), bool(b["falla_desde"]), b["leido"] == a["leido"]]}))`));
ver("una lectura para todos", r.una === 1 && r.a[0] === 4 && r.a[1] === null, r); ver("si falla, sigue lo último leído", r.b[0] === 4 && r.b[1] && r.b[2], r);
for (const x of [cl.id, otro.id]) await j("/clientes/" + x, "DELETE"); await j("/pantallas/" + p.id, "DELETE");
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
process.exit(f ? 1 : 0);
