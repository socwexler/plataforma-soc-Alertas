// Bitácora Excel de respaldo (bitacora.py): formato de la bitácora, ida y vuelta con la importación, anulados, texto que
// parece fórmula, permisos, descarga y envío a SharePoint (carpeta sincronizada y Graph con el simulador).
// Va después de e2e_sp_envio (usa la carpeta de prueba). Argumentos: puerto, .env, carpeta montada (datos/sharepoint de la copia)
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
for (const r of ["N1", "N2", "LIDER", "CISO"]) { const u = "bit." + r.toLowerCase(); await j(A, "/usuarios", "POST", { usuario: u, nombre: "BIT " + r, rol: r, password: P }); T[r] = await ent(u, P); }
const put = (valores, borrar = []) => j(T.LIDER, "/config/sharepoint", "PUT", { valores, borrar });
let s, r;

// ---------- casos de prueba (mes actual): uno con texto que parece fórmula y caracteres de control, otro que se anula
const cl = (await j(A, "/clientes", "POST", { codigo: "BIT", nombre: "Cliente bitácora" }))[1];
const base = { servicio: "SOC", cliente_id: cl.id, criticidad: "Alta", tecnica: "T1110 Brute Force", fecha_evento: new Date(Date.now() - 900e3).toISOString() };
const FORMULA = '=HYPERLINK("http://malo.example","clic")';
const c1 = (await j(T.N1, "/casos", "POST", { ...base, alerta: "BIT alerta uno", log_evento: FORMULA + "\u0007 fin", resumen_ejecutivo: "+resumen\ncon salto" }))[1];
const c2 = (await j(T.N2, "/casos", "POST", { ...base, alerta: "BIT alerta anulada", criticidad: "Baja" }))[1];
ver("casos creados", c1?.numero && c2?.numero, [c1, c2]);
await j(T.N2, `/casos/${c1.id}/seguimientos`, "POST", { comentario: "Revisado por N2" });
await j(T.N2, `/casos/${c2.id}/anular`, "POST", { motivo: "Duplicado de prueba" });
const mes = sql(`select to_char(fecha_bitacora, 'YYYY-MM') from casos where id=${c1.id}`);

// ---------- permisos
for (const r of ["N1", "N2", "CISO"]) ver(`${r} no ve la bitácora de respaldo`, (await j(T[r], "/bitacora"))[0] === 403);
[s, r] = await j(T.LIDER, "/bitacora");
ver("Líder ve el estado", s === 200 && r.activo === false && r.meses.some(m => m.mes === mes), r);
ver("sin SharePoint no se envía", (await j(T.LIDER, "/bitacora/respaldar", "POST"))[0] === 400);
const bajar = async (t, m) => { const x = await fetch(`${B}/bitacora/${m}.xlsx`, { headers: { Authorization: "Bearer " + t } }); return [x.status, x.headers.get("content-type"), Buffer.from(await x.arrayBuffer())]; };
ver("N2 no descarga", (await bajar(T.N2, mes))[0] === 403);
ver("mes no válido", (await bajar(T.LIDER, "2026-13"))[0] === 422 && (await bajar(T.LIDER, "x"))[0] === 422);
const [sd, ct, xlsx] = await bajar(T.LIDER, mes);
ver("descarga el Excel del mes", sd === 200 && /spreadsheetml/.test(ct) && xlsx.subarray(0, 2).toString() === "PK", [sd, ct]);
ver("la descarga queda en la auditoría", sql(`select count(*) from auditoria where accion='descargar' and objeto='bitácora ${mes}'`) === "1");

// ---------- contenido: formato de la bitácora y vuelta con la importación (lectura de cada fila como lo hace «Importar bitácora»)
const REVISAR = `
import io, json, sys
from openpyxl import load_workbook
from sqlalchemy import select
from app import bitacora, importacion as im
from app.db import SessionLocal
from app.models import Caso, Cliente, CasoUso, Usuario
from app.normalizacion import clave
mes = bitacora._mes(sys.argv[1])
with SessionLocal() as db:
    datos, n = bitacora.generar(db, mes)
    wb = load_workbook(io.BytesIO(datos))
    ws = wb["BITACORA"]
    h, enc = im.buscar_encabezado(ws, "numero de reporte")
    m = im.mapear(enc)
    g = lambda r, k: (r[m[k]] if k in m and m[k] < len(r) else None)
    clientes = {c.codigo: c for c in db.scalars(select(Cliente))}
    analistas = {clave(u.nombre): u for u in db.scalars(select(Usuario))}
    kb = {clave(c.nombre): c for c in db.scalars(select(CasoUso))}
    res, crono = im._Resultado(), im.Cronologia()
    filas = [list(x) for x in ws.iter_rows(min_row=h + 2, values_only=True)]
    for r in filas: crono.agregar(im.texto(g(r, "numero")), im.a_fecha(g(r, "fecha")), im.a_hora(g(r, "hora_evento")), im.a_hora(g(r, "hora_reporte")))
    casos = {c.numero: c for c in db.scalars(select(Caso).where(Caso.fecha_bitacora >= mes, Caso.fecha_bitacora < bitacora._siguiente(mes)))}
    distintos, leidos = [], 0
    for i, r in enumerate(filas):
        x = im._leer_fila(r, g, m, "SOC", clientes, analistas, kb, res, h + 2 + i, crono)
        if not x: continue
        leidos += 1
        num, v, com = x
        c = casos[num]
        nombre = {u.id: clave(u.nombre) for u in db.scalars(select(Usuario))}
        norm = lambda k, x: (" ".join(x.split()) if k == "alerta" and x else nombre.get(x) if k == "analista_id" else (x or None) if isinstance(x, str) or x is None else x)
        for k in ("cliente_id", "alerta", "criticidad", "tecnica", "tactica_id", "fecha_bitacora", "estado", "analista_id", "log_evento", "resumen_ejecutivo"):
            if norm(k, getattr(c, k)) != norm(k, v[k]) and not (k == "log_evento" and num == sys.argv[2]): distintos.append([num, k, str(getattr(c, k))[:60], str(v[k])[:60]])
        if c.fecha_reporte and v["fecha_reporte"] and abs((c.fecha_reporte - v["fecha_reporte"]).total_seconds()) >= 1:
            distintos.append([num, "fecha_reporte", str(c.fecha_reporte), str(v["fecha_reporte"])])
    vig = sum(1 for c in casos.values() if c.anulado_en is None and c.servicio == "SOC")
    celda = lambda num, col: next((ws.cell(h + 2 + i, enc[col] + 1) for i, r in enumerate(filas) if r[m["numero"]] == num), None)
    cf, cc, cd = celda(sys.argv[2], "log del evento"), celda(sys.argv[2], "comentario n2"), celda(sys.argv[2], "fecha")
    print(json.dumps({"hojas": wb.sheetnames, "fila_enc": h + 1, "enc": [c.value for c in ws[h + 1]], "leidos": leidos, "vigentes": vig,
        "distintos": distintos[:5], "n_distintos": len(distintos), "anulados": [r[0] for r in wb["ANULADOS"].iter_rows(min_row=6, values_only=True)] if "ANULADOS" in wb.sheetnames else [],
        "f_tipo": cf and cf.data_type, "f_valor": cf and cf.value, "comentario": cc and cc.value, "fecha_fmt": cd and cd.number_format}, default=str))
`;
const rv = JSON.parse(dk("exec", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-c", REVISAR, mes, c1.numero).trim());
ver("hojas", rv.hojas.filter((x) => x !== "BITACORA NOC").join() === "BITACORA,ANULADOS", rv.hojas);   // la del NOC solo sale si otra prueba dejó casos NOC en el mes
ver("encabezado en la fila 5 con las columnas de la bitácora", rv.fila_enc === 5 && rv.enc[1] === "Numero de reporte" && rv.enc[19] === "Comentario N2" && rv.enc.length === 20, rv.enc);
ver("la importación lee todas las filas vigentes", rv.leidos === rv.vigentes && rv.leidos > 0, [rv.leidos, rv.vigentes]);
ver("ida y vuelta: los datos coinciden con la plataforma", rv.n_distintos === 0, rv.distintos);
ver("el anulado va solo en ANULADOS", rv.anulados.includes(c2.numero), rv.anulados);
ver("el texto que parece fórmula queda como texto", rv.f_tipo === "s" && rv.f_valor === FORMULA + " fin", [rv.f_tipo, rv.f_valor]);
ver("comentario del N2", rv.comentario === "BIT N2: Revisado por N2", rv.comentario);
ver("fecha con formato", rv.fecha_fmt === "dd/mm/yyyy", rv.fecha_fmt);
// con la bitácora real cargada: un mes completo se lee igual
const mesReal = sql("select to_char(fecha_bitacora, 'YYYY-MM') from casos where origen='migracion' group by 1 order by count(*) desc limit 1");
const rr = JSON.parse(dk("exec", "-e", "PYTHONPATH=/srv", "soc-prueba-api-1", "python", "-c", REVISAR, mesReal, "x").trim().split("\n").pop());
ver(`mes de la bitácora real (${mesReal}): se leen todas las filas`, rr.leidos === rr.vigentes && rr.leidos > 100, [rr.leidos, rr.vigentes]);
ver("mes de la bitácora real: sin diferencias", rr.n_distintos === 0, rr.distintos);

// ---------- envío por la carpeta sincronizada
const BASE = "01 Gestión SOC NOC", CARP = "Bitacora plataforma SOC", dir = path.join(SPDIR, BASE, CARP);
[s, r] = await put({ sharepoint_modo: "carpeta", sharepoint_ruta: BASE, bitacora_respaldo_minutos: 1440 });
ver("activa el respaldo", s === 200, r);
ver("no existe la carpeta del respaldo", !fs.existsSync(dir));
[s, r] = await j(T.N2, "/bitacora/respaldar", "POST"); ver("N2 no envía", s === 403);
[s, r] = await j(T.LIDER, "/bitacora/respaldar", "POST");
const meses = sql("select count(distinct date_trunc('month', fecha_bitacora)) from casos where fecha_bitacora is not null");
ver("envía todos los meses", s === 200 && r.errores.length === 0 && String(r.enviados.length) === meses, [r?.enviados, meses]);
const arch = `BITACORA_${mes}.xlsx`;
ver("crea la carpeta y guarda el Excel del mes", fs.existsSync(path.join(dir, arch)) && fs.readFileSync(path.join(dir, arch)).subarray(0, 2).toString() === "PK");
ver("sin temporales", !fs.readdirSync(dir).some(x => x.startsWith("~$")), fs.readdirSync(dir));
const em = r.estado.meses.find(m => m.mes === mes);
ver("estado: enviado con su ruta", em.enviado_en && !em.error && em.ruta === `${CARP}/${arch}`, em);
ver("en la auditoría", sql("select count(*) from auditoria where accion='enviar' and objeto='bitácora de respaldo a SharePoint'") === "1");
// ciclo normal (otro proceso, sin memoria): no reenvía lo que no cambió
const ciclo = () => JSON.parse(py("import json\nfrom app import bitacora, configuracion\nfrom app.db import SessionLocal\nwith SessionLocal() as db: configuracion.cargar(db)\nprint(json.dumps(bitacora.respaldar()))").split("\n").pop());
const mtime = () => fs.statSync(path.join(dir, arch)).mtimeMs;
let t0 = mtime(); r = ciclo();
ver("sin cambios no reenvía nada", r.enviados.length === 0 && r.errores.length === 0 && mtime() === t0, r);
// un cambio que no se ve en la bitácora (sincronización de GLPI): no reenvía
sql(`update casos set glpi_estado=2, glpi_sincronizado_en=now(), actualizado_en=now() where id=${c1.id}`);
r = ciclo(); ver("la sincronización de GLPI no reenvía", r.enviados.length === 0 && mtime() === t0, r);
// un cambio real: solo ese mes
await j(T.N2, `/casos/${c1.id}/seguimientos`, "POST", { comentario: "Segundo comentario" });
r = ciclo(); ver("un comentario nuevo reenvía solo su mes", r.enviados.length === 1 && r.enviados[0] === arch && mtime() !== t0, r);
t0 = mtime();
const fd = new FormData(); fd.append("estado", "CON_RETRO"); fd.append("comentario", "El cliente respondió");
await fetch(`${B}/casos/${c1.id}/estado`, { method: "POST", headers: { Authorization: "Bearer " + T.N2 }, body: fd });
r = ciclo(); ver("el cambio de estado reenvía su mes", r.enviados.length === 1 && mtime() !== t0, r);
const est = JSON.parse(py(`import io,json;from openpyxl import load_workbook;ws=load_workbook('/sharepoint/${BASE}/${CARP}/${arch}')['BITACORA'];print(json.dumps([r[17] for r in ws.iter_rows(min_row=6, values_only=True) if r[1]=='${c1.numero}']))`).split("\n").pop());
ver("el archivo enviado tiene el estado nuevo", est[0] === "CON RETROALIMENTACIÓN", est);
await j(T.LIDER, "/bitacora/respaldar", "POST");
ver("enviar ahora reemplaza sin borrar nada", fs.readdirSync(dir).filter(x => x.endsWith(".xlsx")).length === Number(meses), fs.readdirSync(dir));

// ---------- Microsoft Graph (simulador)
const G = { sharepoint_modo: "graph", sharepoint_sitio: "https://empresa.sharepoint.com/sites/SOC", sharepoint_tenant: "tenant-prueba", sharepoint_cliente_id: "cid-bueno",
  sharepoint_login_url: "http://sim:9000", sharepoint_graph_url: "http://sim:9000/v1.0", sharepoint_ruta: BASE, sharepoint_secreto: "secreto-bueno",
  sharepoint_carpeta_bitacora: "Respaldo/Bitacora" };
ver("guarda graph", (await put(G))[0] === 200);
sim("/_poner/sp_lectura/si");
[s, r] = await j(T.LIDER, "/bitacora/respaldar", "POST");
ver("sin rol write: avisa y no marca enviado", s === 200 && r.enviados.length === 0 && /rol «write»/.test(r.errores[0] || "") && /rol «write»/.test(r.estado.meses[0].error || ""), r?.errores);
sim("/_poner/sp_lectura/no");
r = ciclo(); ver("el ciclo reintenta los que fallaron", r.enviados.length === Number(meses) && r.errores.length === 0, r);
const sb = JSON.parse(sim("/_subidos"));
const rutaG = `${BASE}/Respaldo/Bitacora/${arch}`;
ver("crea las carpetas anidadas", sb.carpetas.includes(`${BASE}/Respaldo`) && sb.carpetas.includes(`${BASE}/Respaldo/Bitacora`), sb.carpetas);
ver("sube el Excel del mes", sb.archivos[rutaG]?.tamano > 1000, Object.keys(sb.archivos).filter(x => x.includes("Bitacora")));
const puts = JSON.parse(sim("/_ver")).peticiones.filter(x => x.metodo === "PUT" && x.ruta.includes("Bitacora"));
ver("con el token solo hacia Graph", puts.length > 0 && puts.every(x => x.auth === "Bearer tok-sp" && x.ruta.startsWith("/v1.0/")), puts.map(x => x.ruta));
[s, r] = await j(T.LIDER, "/bitacora");
ver("estado: todos enviados", r.activo && r.meses.every(m => m.enviado_en && !m.error && m.ruta.startsWith("Respaldo/Bitacora/")), r.meses.slice(0, 2));

// ---------- apagado
[s] = await put({ bitacora_respaldo_minutos: 0 });
ver("0 minutos apaga el respaldo", s === 200 && (await j(T.LIDER, "/bitacora/respaldar", "POST"))[0] === 400 && (await j(T.LIDER, "/bitacora"))[1].activo === false);
await put({ sharepoint_modo: "no" });
await j(A, `/clientes/${cl.id}/estado`, "PATCH", { activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
