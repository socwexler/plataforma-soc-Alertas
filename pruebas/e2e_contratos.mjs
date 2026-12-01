// Contrato del cliente: fechas, PMO, vigencia y documentos. Permisos: ven Líder, Admin y CISO; modifican Líder y Admin.
// Argumentos: puerto, .env
import fs from "fs";
import crypto from "crypto";
import { execFileSync } from "child_process";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim(), P = "Prueba-local-123";
const ent = async (u, p) => (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: u, password: p }) })).json()).access_token;
const j = async (t, u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + t, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
const sql = (q) => execFileSync("docker", ["exec", "soc-prueba-db-1", "sh", "-c", `psql -U $POSTGRES_USER -d $POSTGRES_DB -tAc "${q}"`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 300)); } };
const A = await ent("admin", pw), T = {};
for (const r of ["N1", "N2", "N3", "LIDER", "CISO"]) { const u = "ct." + r.toLowerCase(); await j(A, "/usuarios", "POST", { usuario: u, nombre: "CT " + r, rol: r, password: P }); T[r] = await ent(u, P); }
const subir = async (t, cid, nombre, datos, campos = {}) => {
  const fd = new FormData(); fd.append("archivo", new Blob([datos]), nombre);
  for (const [k, v] of Object.entries({ tipo: "CONTRATO", ...campos })) fd.append(k, v);
  const r = await fetch(`${B}/clientes/${cid}/contrato/documentos`, { method: "POST", headers: { Authorization: "Bearer " + t }, body: fd });
  return [r.status, await r.json().catch(() => null)];
};
const bajar = (t, cid, did) => fetch(`${B}/clientes/${cid}/contrato/documentos/${did}`, { headers: { Authorization: "Bearer " + t } });
const pdf = (extra = "") => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n${extra}\n%%EOF\n`);
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const mas = (d) => { const x = new Date(hoy + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
let s, r;

const cx = (await j(A, "/clientes", "POST", { codigo: "CTX", nombre: "Cliente contrato", dia_corte: 1 }))[1];
const cy = (await j(A, "/clientes", "POST", { codigo: "CTY", nombre: "Cliente sin contrato" }))[1];
const K = `/clientes/${cx.id}/contrato`;

// ---------- permisos
const yo = async (t) => (await j(t, "/auth/yo"))[1].permisos;
ver("CISO tiene contratos.ver", (await yo(T.CISO)).includes("contratos.ver"));
ver("LIDER tiene contratos.ver", (await yo(T.LIDER)).includes("contratos.ver"));
for (const x of ["N1", "N2", "N3"]) {
  ver(`${x} sin contratos.ver`, !(await yo(T[x])).includes("contratos.ver"));
  [s, r] = await j(T[x], "/clientes"); ver(`${x}: la lista no trae el contrato`, s === 200 && r.every((c) => c.contrato === null), r?.[0]);
  ver(`${x} no ve el contrato`, (await j(T[x], K))[0] === 403);
  ver(`${x} no modifica el contrato`, (await j(T[x], K, "PUT", { numero: "x" }))[0] === 403);
  ver(`${x} no sube documentos`, (await subir(T[x], cx.id, "c.pdf", pdf()))[0] === 403);
}
[s, r] = await j(T.CISO, "/clientes"); ver("CISO: la lista trae el resumen", s === 200 && r.find((c) => c.id === cx.id)?.contrato?.documentos === 0, r);
ver("CISO ve el contrato", (await j(T.CISO, K))[0] === 200);
ver("CISO no modifica", (await j(T.CISO, K, "PUT", { numero: "x" }))[0] === 403);
ver("CISO no sube", (await subir(T.CISO, cx.id, "c.pdf", pdf()))[0] === 403);
ver("CISO no ve los correos", (await j(T.CISO, `/clientes/${cx.id}/correos`))[0] === 403);
ver("CISO no edita el cliente", (await j(T.CISO, `/clientes/${cx.id}`, "PUT", { codigo: "CTX", nombre: "x" }))[0] === 403);
[s, r] = await j(T.LIDER, K); ver("contrato vacío", s === 200 && r.numero === null && r.fin === null && r.estado === null && r.documentos.length === 0 && r.aviso_dias === 60, r);

// ---------- datos y validación
const base = { numero: "  CT-2026-001 ", inicio: mas(-100), fin: mas(200), pmo_nombre: " Ana  Pérez ", pmo_correo: "Ana.Perez@Wexler.com.co", pmo_telefono: "+57 300 123 4567" };
[s, r] = await j(T.LIDER, K, "PUT", base);
ver("guarda el contrato", s === 200 && r.numero === "CT-2026-001" && r.pmo_nombre === "Ana Pérez" && r.pmo_correo === "ana.perez@wexler.com.co" && r.fin === mas(200), r);
ver("vigente", r.estado === "vigente" && r.dias === 200, r);
for (const [t, d] of [["fin antes del inicio", { inicio: mas(10), fin: mas(5) }], ["correo inválido", { pmo_correo: "ana@" }], ["correo con espacios", { pmo_correo: "a b@x.co" }],
  ["teléfono con letras", { pmo_telefono: "llamar al 300" }], ["control", { pmo_nombre: "Ana\u0001" }], ["fecha inválida", { fin: "2026-02-30" }], ["número largo", { numero: "x".repeat(61) }]]) {
  [s, r] = await j(T.LIDER, K, "PUT", { ...base, ...d }); ver("rechaza " + t, s === 422, [s, r]);
}
ver("teléfono con extensión", (await j(T.LIDER, K, "PUT", { ...base, pmo_telefono: "601 555 1234 ext. 12" }))[0] === 200);
[s, r] = await j(T.LIDER, K, "PUT", { ...base, numero: "", pmo_telefono: "  " }); ver("vacíos = sin dato", s === 200 && r.numero === null && r.pmo_telefono === null, r);
const est = async (d) => (await j(T.LIDER, K, "PUT", { ...base, ...d }))[1];
r = await est({ fin: mas(10) }); ver("por vencer en 10 días", r.estado === "por_vencer" && r.dias === 10, r);
r = await est({ fin: mas(60) }); ver("por vencer en el límite (60)", r.estado === "por_vencer" && r.dias === 60, r);
r = await est({ fin: mas(61) }); ver("vigente a 61 días", r.estado === "vigente", r);
r = await est({ fin: hoy }); ver("vence hoy", r.estado === "por_vencer" && r.dias === 0, r);
r = await est({ fin: mas(-1) }); ver("vencido ayer", r.estado === "vencido" && r.dias === -1, r);
r = await est({ inicio: mas(5), fin: mas(400) }); ver("por iniciar", r.estado === "por_iniciar", r);
r = await est({ inicio: null, fin: null }); ver("sin fecha de fin", r.estado === null && r.dias === null, r);
r = await est({ fin: mas(30) });
[s, r] = await j(T.CISO, "/clientes"); const res = r.find((c) => c.id === cx.id).contrato;
ver("resumen en la lista", res.estado === "por_vencer" && res.dias === 30 && res.fin === mas(30) && res.numero === "CT-2026-001" && res.pmo_nombre === "Ana Pérez" && res.pmo_correo === undefined, res);
ver("otro cliente sin datos", r.find((c) => c.id === cy.id).contrato.estado === null);
[s, r] = await j(A, `/clientes/${cx.id}`, "PUT", { codigo: "CTX", nombre: "Cliente contrato editado", dia_corte: 16 });
ver("editar el cliente no borra el contrato", s === 200 && (await j(A, K))[1].fin === mas(30));
let malo = false; try { sql(`UPDATE clientes SET contrato_inicio='2026-02-01', contrato_fin='2026-01-01' WHERE codigo='CTX'`); } catch { malo = true; }
ver("la base impide fin antes del inicio", malo);
ver("auditoría del contrato", Number(sql("SELECT count(*) FROM auditoria WHERE objeto = 'el contrato del cliente CTX - Cliente contrato editado' OR objeto = 'el contrato del cliente CTX - Cliente contrato'")) >= 10);
ver("auditoría con el cambio de fechas", sql("SELECT detalle FROM auditoria WHERE objeto LIKE 'el contrato del cliente CTX%' ORDER BY id DESC LIMIT 1").includes("fin del contrato"));

// ---------- documentos
const d1 = pdf("contrato firmado");
[s, r] = await subir(T.LIDER, cx.id, "Contrato firmado.pdf", d1, { fecha: "2026-01-15", descripcion: "  Contrato   marco " });
ver("sube el contrato", s === 201 && r.documentos.length === 1 && r.documentos[0].tipo === "CONTRATO" && r.documentos[0].fecha === "2026-01-15" && r.documentos[0].descripcion === "Contrato marco" && r.documentos[0].tamano === d1.length && r.documentos[0].subido_por === "CT LIDER", r);
const doc1 = r.documentos[0];
ver("no devuelve el contenido", !("contenido" in doc1) && !("sha256" in doc1));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
[s, r] = await subir(A, cx.id, "acta.png", png, { tipo: "ACTA" }); ver("sube un acta en imagen", s === 201 && r.documentos.length === 2, r);
const grande = Buffer.concat([pdf(), Buffer.alloc(20 * 1024 * 1024, 32)]);
[s, r] = await subir(A, cx.id, "escaneado.pdf", grande, { tipo: "OTROSI", fecha: "2026-06-01" }); ver("acepta 20 MB (más que un adjunto)", s === 201 && r.documentos.length === 3, [s, r?.detail]);
ver("orden: fecha más reciente primero", r.documentos.map((d) => d.tipo).join() === "OTROSI,CONTRATO,ACTA", r.documentos.map((d) => d.tipo));
[s, r] = await subir(A, cx.id, "enorme.pdf", Buffer.concat([pdf(), Buffer.alloc(30 * 1024 * 1024 + 10, 32)])); ver("rechaza más de 30 MB", s === 422 && /30 MB/.test(r.detail), [s, r]);
for (const [t, nombre, datos, campos] of [["PDF falso", "c.pdf", Buffer.from("hola"), {}], ["ejecutable", "c.exe", Buffer.from("MZ"), {}], ["texto", "c.txt", Buffer.from("hola"), {}],
  ["HTML", "c.html", Buffer.from("<script>"), {}], ["zip", "c.zip", Buffer.from("PK\x03\x04"), {}], ["eml", "c.eml", Buffer.from("From: a"), {}], ["sin nombre", "", pdf(), {}],
  ["tipo inválido", "c.pdf", pdf(), { tipo: "FACTURA" }], ["fecha inválida", "c.pdf", pdf(), { fecha: "15/01/2026" }], ["descripción larga", "c.pdf", pdf(), { descripcion: "x".repeat(301) }],
  ["imagen falsa", "c.png", Buffer.from("no es png"), {}], ["vacío", "c.pdf", Buffer.alloc(0), {}]]) {
  [s, r] = await subir(A, cx.id, nombre, datos, campos); ver("rechaza " + t, s === 422, [s, r]);
}
ver("el cliente no existe", (await subir(A, 999999, "c.pdf", pdf()))[0] === 404);
let resp = await bajar(T.CISO, cx.id, doc1.id); const b1 = Buffer.from(await resp.arrayBuffer());
ver("CISO descarga el mismo archivo", resp.status === 200 && sha(b1) === sha(d1), resp.status);
ver("descarga como adjunto", /attachment; filename\*=UTF-8''Contrato%20firmado\.pdf/.test(resp.headers.get("content-disposition")), resp.headers.get("content-disposition"));
ver("descarga con nosniff y sandbox", resp.headers.get("x-content-type-options") === "nosniff" && /sandbox/.test(resp.headers.get("content-security-policy")) && /no-store/.test(resp.headers.get("cache-control")));
ver("tipo PDF", resp.headers.get("content-type") === "application/pdf");
for (const x of ["N1", "N2", "N3"]) ver(`${x} no descarga`, (await bajar(T[x], cx.id, doc1.id)).status === 403);
ver("documento de otro cliente", (await bajar(A, cy.id, doc1.id)).status === 404);
ver("documento inexistente", (await bajar(A, cx.id, 999999)).status === 404);
[s, r] = await j(T.CISO, "/clientes"); ver("la lista cuenta 3 documentos", r.find((c) => c.id === cx.id).contrato.documentos === 3, r.find((c) => c.id === cx.id).contrato);
ver("guardado en la base con su sha256", sql(`SELECT sha256 FROM documentos_contrato WHERE id=${doc1.id}`) === sha(d1));

// ---------- quitar y eliminar el cliente
[s, r] = await j(A, `/clientes/${cx.id}`, "DELETE"); ver("no elimina un cliente con documentos", s === 409 && /documentos de contrato/.test(r.detail), [s, r]);
[s, r] = await j(A, "/clientes"); ver("la lista indica el uso", /3 documentos de contrato/.test(r.find((c) => c.id === cx.id).uso), r.find((c) => c.id === cx.id).uso);
ver("N2 no quita", (await j(T.N2, `${K}/documentos/${doc1.id}`, "DELETE"))[0] === 403);
ver("CISO no quita", (await j(T.CISO, `${K}/documentos/${doc1.id}`, "DELETE"))[0] === 403);
ver("no quita el de otro cliente", (await j(A, `/clientes/${cy.id}/contrato/documentos/${doc1.id}`, "DELETE"))[0] === 404);
[s, r] = await j(T.LIDER, `${K}/documentos/${doc1.id}`, "DELETE"); ver("Líder quita un documento", s === 200 && r.documentos.length === 2 && !r.documentos.some((d) => d.id === doc1.id), r);
ver("auditoría del documento", sql(`SELECT count(*) FROM auditoria WHERE objeto LIKE 'un documento del contrato del cliente CTX%'`) === "4");
ver("auditoría sin contenido del archivo", sql(`SELECT detalle FROM auditoria WHERE accion='eliminar' AND objeto LIKE 'un documento del contrato%'`).startsWith("contrato: Contrato firmado.pdf (sha256 "));
for (const d of r.documentos) await j(A, `${K}/documentos/${d.id}`, "DELETE");
ver("sin documentos se puede eliminar", (await j(A, `/clientes/${cy.id}`, "DELETE"))[0] === 204);
ver("cliente con contrato sin documentos se elimina", (await j(A, `/clientes/${cx.id}`, "DELETE"))[0] === 204);
ver("sin documentos huérfanos", sql("SELECT count(*) FROM documentos_contrato") === "0");

console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
