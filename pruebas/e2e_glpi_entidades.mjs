// scripts/glpi_entidades.py contra el simulador de GLPI: crea una entidad por cliente y anota su ID.
// El simulador trae «Cliente Existente» (40) en la raíz y «Cliente Nieto» (42) bajo «Otra madre» (41).
// Argumentos: puerto, .env
import fs from "fs";
import { spawnSync, execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim();
const A = (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: "admin", password: pw }) })).json()).access_token;
const j = async (u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + A, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const sql = (q) => execFileSync("docker", ["exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`], { encoding: "utf8" }).trim();
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 600)); } };
const URL = "http://sim:9000/apirest.php";
const correr = (args, user = "user-bueno", app = "app-bueno") => {
  const r = spawnSync("docker", ["exec", "-i", "soc-prueba-api-1", "python", "-m", "scripts.glpi_entidades", ...args],
    { input: `${URL}\n${app}\n${user}\n`, encoding: "utf8" });
  return { cod: r.status, sal: r.stdout + r.stderr };
};
const entidades = () => JSON.parse(execFileSync("docker", ["exec", "soc-prueba-api-1", "python", "-c",
  "import urllib.request;print(urllib.request.urlopen('http://sim:9000/_entidades').read().decode())"], { encoding: "utf8" }));
const ent = async (codigo) => (await j("/clientes"))[1].find((c) => c.codigo === codigo)?.glpi_entidad_id ?? null;

for (const [codigo, nombre] of [["GEA", "Cliente Existente"], ["GEB", "Cliente Nuevo GLPI"], ["GEC", "Cliente Nieto"], ["GED", "Cliente Existente"], ["GEE", "Cliente Nieto"]])
  ver("crea " + codigo, (await j("/clientes", "POST", { codigo, nombre }))[0] === 201);
const antes = Object.keys(entidades()).length;

// sin --aplicar: solo muestra
let r = correr(["--codigos", "GEA,GEB,GEC"]);
ver("simulación termina bien", r.cod === 0, r.sal);
ver("propone usar la existente", /GEA .*usa la entidad existente 40 \(se asignaría\)/.test(r.sal), r.sal);
ver("propone crear", /GEB .*se crearía la entidad «Cliente Nuevo GLPI»/.test(r.sal) && /GEC .*se crearía/.test(r.sal), r.sal);
ver("avisa que no cambió nada", /No se cambió nada/.test(r.sal), r.sal);
ver("simulación no crea entidades", Object.keys(entidades()).length === antes);
ver("simulación no asigna", (await ent("GEA")) === null && (await ent("GEB")) === null);
ver("no muestra los tokens", !/user-bueno|app-bueno/.test(r.sal), r.sal);

// fallas
r = correr(["--codigos", "GEA"], "user-malo"); ver("token malo: se detiene", r.cod === 1 && /No se pudo iniciar sesión/.test(r.sal) && !/user-malo/.test(r.sal), r.sal);
r = correr(["--codigos", "NOEXISTE"]); ver("sin clientes", r.cod === 1 && /No hay clientes/.test(r.sal), r.sal);
r = correr(["--codigos", "GEA", "--padre", "77"]); ver("madre inexistente", r.cod === 1 && /madre 77 no existe/.test(r.sal), r.sal);
ver("nada asignado tras las fallas", (await ent("GEA")) === null);

// --aplicar
r = correr(["--aplicar", "--codigos", "GEA,GEB,GEC,GED"]);
ver("aplicar termina bien", r.cod === 0, r.sal);
const e = entidades();
const nueva = (nombre) => Object.values(e).find((x) => x.name === nombre && x.entities_id === 0 && x.id >= 43);
ver("GEA usa la 40", (await ent("GEA")) === 40, r.sal);
ver("GEB creada en la raíz", nueva("Cliente Nuevo GLPI") && (await ent("GEB")) === nueva("Cliente Nuevo GLPI").id, e);
ver("comentario con el código", nueva("Cliente Nuevo GLPI")?.comment === "Cliente GEB de la plataforma SOC", e);
ver("GEC: la de otra madre no sirve, crea una en la raíz", nueva("Cliente Nieto") && (await ent("GEC")) === nueva("Cliente Nieto").id, e);
ver("GED no toma la entidad de GEA", (await ent("GED")) === null && /GED .*ya es de GEA: revísela a mano/.test(r.sal), r.sal);
ver("resumen", /Listo: 2 entidades creadas y 3 clientes/.test(r.sal), r.sal);
ver("auditoría", sql("SELECT count(*) FROM auditoria WHERE usuario = 'script glpi_entidades' AND objeto LIKE 'el cliente GE%'") === "3");
ver("auditoría con el ID", sql("SELECT detalle FROM auditoria WHERE usuario = 'script glpi_entidades' AND objeto LIKE 'el cliente GEA%'") === "entidad de GLPI: vacío → 40");

// repetir no duplica ni cambia
const total = Object.keys(entidades()).length;
r = correr(["--aplicar", "--codigos", "GEA,GEB,GEC"]);
ver("repetir no crea nada", r.cod === 0 && Object.keys(entidades()).length === total && /Listo: 0 entidades creadas y 0 clientes/.test(r.sal), r.sal);
ver("repetir informa lo asignado", /GEA .*ya tiene la entidad 40 \(Cliente Existente\)/.test(r.sal), r.sal);
await j(`/clientes/${(await j("/clientes"))[1].find((c) => c.codigo === "GEB").id}`, "PUT", { codigo: "GEB", nombre: "Cliente Nuevo GLPI", glpi_entidad_id: 999 });
r = correr(["--aplicar", "--codigos", "GEB"]); ver("ID que no existe en GLPI: no lo cambia", (await ent("GEB")) === 999 && /GEB .*no existe en GLPI/.test(r.sal), r.sal);

// otra madre
r = correr(["--aplicar", "--codigos", "GEE", "--padre", "41"]);
ver("con --padre usa la hija de esa madre", r.cod === 0 && (await ent("GEE")) === 42, r.sal);

for (const c of (await j("/clientes"))[1].filter((c) => /^GE[A-E]$/.test(c.codigo))) await j(`/clientes/${c.id}/estado`, "PATCH", { activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
