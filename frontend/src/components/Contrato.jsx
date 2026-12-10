// Contrato del cliente: vigencia, resumen para la lista y documentos. El formulario está en FichaCliente.jsx.
import { token } from "../api";

export const TIPOS_DOC = { CONTRATO: "Contrato", OTROSI: "Otrosí", PRORROGA: "Prórroga", ACTA: "Acta", OTRO: "Otro" };
// Las fechas del contrato son días (sin hora): se muestran tal cual, sin pasar por la zona horaria
export const dia = (d) => (d ? d.split("-").reverse().join("/") : "—");

/** Vigencia del contrato: por_iniciar | vigente | por_vencer | vencido. */
export function Vigencia({ c, corto = false }) {
  if (!c?.estado) return corto ? null : <span className="tenue">Sin fecha de finalización</span>;
  const d = c.dias;
  const texto = {
    por_iniciar: "Por iniciar",
    vigente: corto ? "Vigente" : `Vigente: faltan ${d} días`,
    por_vencer: d === 0 ? "Vence hoy" : `Vence en ${d} día${d === 1 ? "" : "s"}`,
    vencido: `Vencido hace ${-d} día${d === -1 ? "" : "s"}`,
  }[c.estado];
  return <span className={`badge contrato-${c.estado}`}>{texto}</span>;
}

/** Celda de la lista de clientes. */
export function ResumenContrato({ c }) {
  if (!c) return null;
  if (!c.fin && !c.inicio && !c.numero && !c.pmo_nombre && !c.documentos) return <span className="tenue">Sin datos</span>;
  return (
    <span className="resumen-contrato">
      {c.fin ? <span>Hasta {dia(c.fin)}</span> : <span className="tenue">Sin fecha de fin</span>}
      <Vigencia c={c} corto />
      {c.documentos > 0 && <span className="tenue">{c.documentos} doc.</span>}
    </span>
  );
}

export async function descargarDocumento(cid, d) {
  const r = await fetch(`/api/clientes/${cid}/contrato/documentos/${d.id}`, { headers: { Authorization: `Bearer ${token.get()}` } });
  if (!r.ok) throw new Error(`No se pudo descargar ${d.nombre}`);
  const url = URL.createObjectURL(await r.blob());
  const l = document.createElement("a"); l.href = url; l.download = d.nombre; l.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function subirDocumento(cid, archivo, tipo, fechaDoc, descripcion) {
  const fd = new FormData();
  fd.append("archivo", archivo);
  fd.append("tipo", tipo);
  if (fechaDoc) fd.append("fecha", fechaDoc);
  fd.append("descripcion", descripcion);
  const r = await fetch(`/api/clientes/${cid}/contrato/documentos`, { method: "POST", headers: { Authorization: `Bearer ${token.get()}` }, body: fd });
  const c = await r.json().catch(() => null);
  if (!r.ok) throw new Error(typeof c?.detail === "string" ? c.detail : `Error ${r.status} al subir el documento`);
  return c;
}
