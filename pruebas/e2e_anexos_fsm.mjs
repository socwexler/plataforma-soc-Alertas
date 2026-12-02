// Anexos de FortiSIEM con otros formatos: disponibilidad del SIEM (fuentes) y EPS del periodo en una sola columna.
// Datos inventados con las mismas columnas de los exportes. Argumentos: puerto, .env
import fs from "fs";
const [puerto, env] = process.argv.slice(2); const B = `http://127.0.0.1:${puerto}/api`;
const pw = /^ADMIN_PASSWORD=(.*)$/m.exec(fs.readFileSync(env, "utf8"))[1].trim();
const A = (await (await fetch(B + "/auth/login", { method: "POST", body: new URLSearchParams({ username: "admin", password: pw }) })).json()).access_token;
const j = async (u, m = "GET", d) => { const r = await fetch(B + u, { method: m, headers: { Authorization: "Bearer " + A, ...(d ? { "Content-Type": "application/json" } : {}) }, body: d ? JSON.stringify(d) : undefined }); return [r.status, await r.json().catch(() => null)]; };
let f = 0, n = 0; const ver = (t, ok, x = "") => { n++; if (!ok) { f++; console.log("  [X] ", t, JSON.stringify(x)?.slice(0, 500)); } };
const subir = async (iid, archivos) => {
  const fd = new FormData(); for (const [nom, txt] of archivos) fd.append("archivos", new Blob([txt]), nom);
  const r = await fetch(`${B}/informes/${iid}/anexos`, { method: "POST", headers: { Authorization: "Bearer " + A }, body: fd }); return [r.status, await r.json().catch(() => null)];
};
const ENC = '"Dispositivo";"Dirección IP";"Fabricante";"Modelo";"Protocolos";"Último evento";"Estado FortiSIEM";"Enviando logs (SI/NO)";"Detalle"';
const fila = (d, ip, fab, mod, est, env, det) => `"${d}";"${ip}";"${fab}";"${mod}";"Syslog";"14:10:43, Mon, Jul 27 2026";"${est}";"${env}";"${det}"`;
const DISP = [ENC,
  fila("fw-prueba-1", "10.9.0.1", "Fortinet", "FortiOS", "Critical", "NO", "No envía logs desde hace 5 días"),
  fila("ap-prueba-1", "10.9.0.2", "Ubiquiti", "UniFi AP", "Critical", "NO", "No envía logs desde hace 99 días"),
  fila("fw-prueba-2", "10.9.0.3", "Fortinet", "FortiOS", "Normal", "SI", "Enviando logs de manera correcta"),
  fila("siem-prueba", "10.9.0.4", "Fortinet", "FortiSIEM", "Warning", "SI", "Enviando logs de manera correcta"),
  '"Servicio sin estado";"192.0.2.10";"";"";"";"";"Sin estado";"NA";"Requiere revisión manual"', ""].join("\n");
const EPS = '"AVG(Incoming Event Rate)"\n513.68\n\n\n';
let s, r;

const cl = (await j("/clientes", "POST", { codigo: "AFS", nombre: "Cliente anexos FSM", eps_contratados: 1000 }))[1];
const inf = (await j("/informes", "POST", { cliente_id: cl.id, anio: 2026, mes: 10 }))[1];
[s, r] = await subir(inf.id, [["disponibilidad_SIEM 1.csv", DISP], ["EPS.csv", EPS]]);
ver("los dos archivos se reconocen", s === 200 && r.errores.length === 0 && r.resultados.length === 2, r?.errores);
const tabla = (nom) => r.resultados.find(x => x.archivo === nom)?.tablas[0];
ver("disponibilidad = fuentes integradas", tabla("disponibilidad_SIEM 1.csv")?.tipo === "fuentes" && tabla("disponibilidad_SIEM 1.csv")?.filas === 5, tabla("disponibilidad_SIEM 1.csv"));
ver("resumen de fuentes", tabla("disponibilidad_SIEM 1.csv")?.resumen === "5 fuentes, 3 tipos; 2 envían logs y 2 no, 1 sin dato", tabla("disponibilidad_SIEM 1.csv")?.resumen);
ver("EPS del periodo", tabla("EPS.csv")?.tipo === "eps_actual" && tabla("EPS.csv")?.nombre === "EPS del periodo" && tabla("EPS.csv")?.resumen === "promedio del periodo: 513,68 EPS", tabla("EPS.csv"));
ver("promedio de EPS del informe", r.informe.eps_promedio === 513.68, r.informe.eps_promedio);
ver("total de fuentes", r.informe.fuentes_integradas === 5, r.informe.fuentes_integradas);
const fu = (await j(`/informes/${inf.id}`))[1];
ver("no crea histórico de EPS falso", !(fu.eps_historico || []).length && !JSON.stringify(fu.anexos_resumen || {}).includes("eps_actual"), [fu.eps_historico, fu.anexos_resumen]);

// textos del informe
[s, r] = await j(`/informes/${inf.id}/textos/regenerar`, "POST", { claves: ["fuentes", "eps"] });
const tx = r?.textos || {};
ver("texto: proveedor principal = fabricante", /Fortinet es el proveedor con mayor cantidad de fuentes integradas \(3\), seguido por Ubiquiti \(1\)/.test(tx.fuentes || ""), tx.fuentes);
ver("texto: envío de logs y sin dato", /2 se encuentran en estado Envía Logs y 2 en estado No Envía Logs\. Sin dato de envío en el SIEM: 1\./.test(tx.fuentes || ""), tx.fuentes);
ver("texto: EPS frente a lo contratado", /promedio de 514 eventos por segundo \(EPS\), frente a 1\.000 EPS contratados/.test(tx.eps || ""), tx.eps);

// otro archivo reemplaza el dato del periodo y el total que vino del archivo anterior
[s, r] = await subir(inf.id, [["EPS2.csv", '"AVG(Incoming Event Rate)"\n600\n'], ["disp2.csv", DISP.replace("Servicio sin estado", "otro-equipo").replace('"NA"', '"SI"') + fila("nuevo", "10.9.0.9", "Generic", "Unix", "Normal", "SI", "ok") + "\n"]]);
ver("el EPS se actualiza", s === 200 && r.informe.eps_promedio === 600, r?.informe?.eps_promedio);
ver("el total de fuentes se actualiza", r.informe.fuentes_integradas === 6, r?.informe?.fuentes_integradas);
// un total escrito a mano se respeta
const det = (await j(`/informes/${inf.id}`))[1];
[s] = await j(`/informes/${inf.id}`, "PUT", { eps_promedio: det.eps_promedio, fuentes_integradas: 40, boletines_enviados: det.boletines_enviados, boletines: [], textos: {} });
[s, r] = await subir(inf.id, [["disp3.csv", DISP]]);
ver("el total escrito a mano no se pisa", s === 200 && r.informe.fuentes_integradas === 40, r?.informe?.fuentes_integradas);

// casos que no deben reconocerse como EPS
[s, r] = await subir(inf.id, [["vacio.csv", '"AVG(Incoming Event Rate)"\n\n']]);
ver("EPS sin valor: error claro", r.errores.length === 1 && /no trae el valor/.test(r.errores[0]), r?.errores);
[s, r] = await subir(inf.id, [["otra.csv", '"Columna cualquiera"\n12\n']]);
ver("columna sin relación: no se reconoce", r.errores.length === 1 && /No se reconoció el contenido de otra\.csv.*EPS/.test(r.errores[0]), r?.errores);
// el formato de siempre sigue funcionando
[s, r] = await subir(inf.id, [["fuentes.csv", "Nombre;IP;Tipo;Estado;Envia logs\nfw-1;10.0.0.1;Firewall;Aprobado;Sí\nsrv-1;10.0.0.2;Windows;Aprobado;No\n"], ["eps_hist.csv", "Mes Periodo;Cantidad\nAgosto 2026;1200\nSeptiembre 2026;1300\n"]]);
ver("formato de la plantilla de fuentes", s === 200 && r.errores.length === 0 && r.resultados[0].tablas[0].resumen === "2 fuentes, 2 tipos; 1 envían logs y 1 no", r?.resultados?.[0]?.tablas);
ver("histórico de EPS de siempre", r.resultados[1].tablas[0].tipo === "eps" && r.informe.eps_historico?.length === 2, r?.informe?.eps_historico);
ver("el histórico sale como cargado en la tabla", /^Agosto 2026: 1200(\.0)?, Septiembre 2026: 1300(\.0)?$/.test(r.informe.anexos_resumen.eps || ""), r?.informe?.anexos_resumen);
const [sh, sig] = await j("/informes", "POST", { cliente_id: cl.id, anio: 2026, mes: 11 });
const resSig = (await j(`/informes/${sig?.id}`))[1]?.anexos_resumen?.eps || "";
ver("el informe siguiente hereda el histórico con el EPS de este periodo", sh === 201 && /Septiembre 2026: 1300(\.0)?, Octubre: 600(\.0)?$/.test(resSig), [sh, resSig]);

await j(`/clientes/${cl.id}/estado`, "PATCH", { activo: false });
console.log(f ? `FALLOS: ${f} de ${n}` : `TODO BIEN: ${n} comprobaciones`);
