// Endurecimiento: límite de intentos fallidos de ingreso, cabeceras y CSP de nginx, API sin root.
// Va al final de correr.sh: bloquea la IP de las pruebas (correr.sh reinicia la API después).
import fs from "fs";
import { execSync } from "child_process";
const [puerto, env, contenedor = "soc-prueba-api-1"] = process.argv.slice(2);
const W = `http://127.0.0.1:${puerto}`, B = W + "/api";
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const login = async (u, p) => { const r = await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) }); return [r.status, await r.json().catch(() => null)]; };
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)); } };
const A = (await login("admin", pw))[1].access_token; let s, r;
for (const u of ["s.uno", "s.dos"]) await j(A, "/usuarios", "POST", { usuario: u, nombre: "Seguridad " + u, rol: "N1", password: P });

// Límite de intentos: 5 fallos del mismo usuario y la misma IP bloquean ese usuario
for (let i = 1; i <= 5; i++) { [s] = await login("s.uno", "mala-" + i); ver(`fallo ${i} es 401`, s === 401, s); }
[s, r] = await login("s.uno", "mala-6"); ver("sexto intento bloqueado", s === 429 && /Espere \d+ min/.test(r?.detail), r);
[s] = await login("S.Uno ", P); ver("bloqueado aun con la clave correcta (sin importar mayúsculas)", s === 429, s);
[s] = await login("s.dos", P); ver("otro usuario de la misma IP sí ingresa", s === 200, s);
[s] = await login("no.existe", "x"); ver("usuario inexistente: 401 igual que clave mala", s === 401, s);
// un ingreso correcto reinicia el conteo de ese usuario
for (let i = 0; i < 4; i++) await login("s.dos", "mala");
[s] = await login("s.dos", P); ver("ingresa tras 4 fallos", s === 200, s);
for (let i = 0; i < 4; i++) await login("s.dos", "mala");
[s] = await login("s.dos", P); ver("el conteo se reinició al ingresar", s === 200, s);
// tiempo parecido con usuario existente o inexistente (no revela qué usuarios existen)
const medir = async (u) => { const t0 = performance.now(); await login(u, "mala-tiempo"); return performance.now() - t0; };
const ex = await medir("admin"), inex = await medir("nadie.aqui"); ver("tiempo similar existente/inexistente", inex > ex * 0.4, { ex, inex });
// la IP en total: 10 × 5 fallos
let bloq = 0; for (let i = 0; i < 60 && !bloq; i++) { [s] = await login("azar." + i, "x"); if (s === 429) bloq = i; }
ver("la IP se bloquea tras muchos fallos con usuarios distintos", bloq > 0, bloq);
[s] = await login("admin", pw); ver("IP bloqueada: tampoco ingresa el administrador", s === 429, s);
ver("las sesiones abiertas siguen funcionando", (await j(A, "/auth/yo"))[0] === 200);

// Cabeceras y CSP
const h = async (u) => (await fetch(W + u)).headers;
let x = await h("/"); const csp = x.get("content-security-policy") || "";
const scr = /script-src ([^;]*)/.exec(csp)?.[1] || "";
ver("CSP en la aplicación", scr.trim() === "'self'" && csp.includes("object-src 'none'") && csp.includes("frame-ancestors 'none'"), csp);
ver("cabeceras en la aplicación", x.get("x-frame-options") === "DENY" && x.get("x-content-type-options") === "nosniff" && x.get("referrer-policy") === "same-origin");
ver("nginx no muestra su versión", !/\d/.test(x.get("server") || ""), x.get("server"));
const html = await (await fetch(W + "/casos")).text();
ver("sin scripts en línea en index.html", !/<script(?![^>]*\bsrc=)[^>]*>/.test(html), html.slice(0, 300));
const asset = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
x = await h(asset); ver("cabeceras también en /assets", !!asset && x.get("x-content-type-options") === "nosniff" && x.get("x-frame-options") === "DENY" && (x.get("cache-control") || "").includes("immutable"), asset);
const tema = await fetch(W + "/tema-inicial.js"); ver("tema-inicial.js", tema.status === 200 && (await tema.text()).includes("soc_tema"));
x = await h("/informes/12/presentacion"); const cp = x.get("content-security-policy") || "";
ver("presentación con CSP mínima", cp.includes("object-src 'none'") && !cp.includes("script-src") && x.get("x-frame-options") === "DENY", cp);
x = await h("/informes/12/presentacionx"); ver("solo esa ruta tiene la CSP mínima", (x.get("content-security-policy") || "").includes("script-src"));
x = await h("/api/salud"); ver("API: cabeceras sin CSP", x.get("x-content-type-options") === "nosniff" && !x.get("content-security-policy"));

// API sin root, y puede leer /datos y escribir en /tmp
const ex1 = (c) => execSync(`docker exec ${contenedor} sh -c "${c}"`, { encoding: "utf8" }).trim();
ver("API corre sin root", ex1("id -u") === "10001", ex1("id"));
ver("API lee /datos", ex1("test -r /datos && test -x /datos && echo si") === "si");
ver("API escribe en /tmp y no en /srv", ex1("touch /tmp/p && echo si") === "si" && ex1("touch /srv/p 2>/dev/null || echo no") === "no");

console.log(f ? `FALLOS ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
