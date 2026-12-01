import { useEffect, useState } from "react";
import { api, token } from "../api";
import { peso } from "./Adjuntos";
import { Campo, Confirmar, Modal, MsgError } from "./Ui";
import { fechaHora } from "../util";

export const TIPOS_DOC = { CONTRATO: "Contrato", OTROSI: "Otrosí", PRORROGA: "Prórroga", ACTA: "Acta", OTRO: "Otro" };
const EXT = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg";
const VACIO = { numero: "", inicio: "", fin: "", pmo_nombre: "", pmo_correo: "", pmo_telefono: "" };
// Las fechas del contrato son días (sin hora): se muestran tal cual, sin pasar por la zona horaria
const dia = (d) => (d ? d.split("-").reverse().join("/") : "—");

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

async function descargar(cid, d) {
  const r = await fetch(`/api/clientes/${cid}/contrato/documentos/${d.id}`, { headers: { Authorization: `Bearer ${token.get()}` } });
  if (!r.ok) throw new Error(`No se pudo descargar ${d.nombre}`);
  const url = URL.createObjectURL(await r.blob());
  const l = document.createElement("a"); l.href = url; l.download = d.nombre; l.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function subir(cid, archivo, tipo, fechaDoc, descripcion) {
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

/** Contrato del cliente: fechas, PMO y documentos. editable: Líder y Admin; el CISO solo consulta. */
export function ModalContrato({ cliente, editable, onCerrar, onCambio }) {
  const [k, setK] = useState(null);          // contrato guardado
  const [f, setF] = useState(VACIO);         // formulario
  const [nuevo, setNuevo] = useState({ tipo: "CONTRATO", fecha: "", descripcion: "", archivo: null, clave: 0 });
  const [quitar, setQuitar] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const poner = (c) => { setK(c); setF(Object.fromEntries(Object.keys(VACIO).map((x) => [x, c[x] ?? ""]))); };
  useEffect(() => { api(`/clientes/${cliente.id}/contrato`).then(poner).catch(setError); }, [cliente.id]);
  const set = (x) => (e) => setF((v) => ({ ...v, [x]: e.target.value }));
  const cambiado = k && Object.keys(VACIO).some((x) => (k[x] ?? "") !== f[x]);

  const hacer = async (fn, texto) => {
    setOcupado(true); setError(null); setMsg(null);
    try { poner(await fn()); setMsg(texto); onCambio(); } catch (e) { setError(e); }
    setOcupado(false);
  };
  const guardar = () => hacer(() => api(`/clientes/${cliente.id}/contrato`, { metodo: "PUT", datos: Object.fromEntries(Object.entries(f).map(([x, v]) => [x, v === "" ? null : v])) }),
    "Datos del contrato guardados.");
  const cargar = () => hacer(async () => {
    const c = await subir(cliente.id, nuevo.archivo, nuevo.tipo, nuevo.fecha, nuevo.descripcion);
    setNuevo((v) => ({ ...v, fecha: "", descripcion: "", archivo: null, clave: v.clave + 1 }));
    return c;
  }, "Documento cargado.");

  return (
    <Modal titulo={`Contrato de ${cliente.codigo} - ${cliente.nombre}`} onCerrar={onCerrar} pie={<>
      {editable && <button className="btn" onClick={onCerrar}>Cerrar</button>}
      {editable ? <button className="btn primario" disabled={!cambiado || ocupado} onClick={guardar}>Guardar datos</button>
        : <button className="btn primario" onClick={onCerrar}>Cerrar</button>}
    </>}>
      <MsgError e={error} />
      {msg && <div className="alerta ok">{msg}</div>}
      {k && (
        <>
          <div className="grid g3">
            <Campo etiqueta="Número de contrato"><input value={f.numero} onChange={set("numero")} maxLength={60} disabled={!editable} /></Campo>
            <Campo etiqueta="Inicio"><input type="date" value={f.inicio} onChange={set("inicio")} disabled={!editable} /></Campo>
            <Campo etiqueta="Finalización" ayuda={k.estado ? undefined : `se marca «por vencer» ${k.aviso_dias} días antes`}>
              <input type="date" value={f.fin} min={f.inicio || undefined} onChange={set("fin")} disabled={!editable} /></Campo>
            <Campo etiqueta="PMO"><input value={f.pmo_nombre} onChange={set("pmo_nombre")} maxLength={120} placeholder="Nombre" disabled={!editable} /></Campo>
            <Campo etiqueta="Correo del PMO"><input type="email" value={f.pmo_correo} onChange={set("pmo_correo")} maxLength={160} disabled={!editable} /></Campo>
            <Campo etiqueta="Teléfono del PMO"><input value={f.pmo_telefono} onChange={set("pmo_telefono")} maxLength={40} placeholder="+57 300 000 0000" disabled={!editable} /></Campo>
          </div>
          <p style={{ margin: "10px 0 0" }}><Vigencia c={k} />{k.estado && k.fin && <span className="tenue"> · finaliza el {dia(k.fin)}{cambiado ? " (sin guardar los cambios)" : ""}</span>}</p>

          <h3 style={{ margin: "18px 0 8px" }}>Documentos</h3>
          {k.documentos.length ? (
            <div className="tabla-scroll">
              <table className="tabla">
                <thead><tr><th>Tipo</th><th>Archivo</th><th>Fecha</th><th>Descripción</th><th className="num">Tamaño</th><th>Cargado</th>{editable && <th />}</tr></thead>
                <tbody>
                  {k.documentos.map((d) => (
                    <tr key={d.id}>
                      <td>{TIPOS_DOC[d.tipo]}</td>
                      <td><button className="enlace" title="Descargar" onClick={() => descargar(cliente.id, d).catch(setError)}>{d.nombre}</button></td>
                      <td>{dia(d.fecha)}</td>
                      <td>{d.descripcion || <span className="tenue">—</span>}</td>
                      <td className="num">{peso(d.tamano)}</td>
                      <td className="tenue">{d.subido_por}, {fechaHora(d.creado_en)}</td>
                      {editable && <td><button className="btn chico peligro" disabled={ocupado} onClick={() => setQuitar(d)}>Quitar</button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="tenue" style={{ margin: 0 }}>No hay documentos cargados.</p>}

          {editable && (
            <div className="grid g4 carga-contrato">
              <Campo etiqueta="Tipo"><select value={nuevo.tipo} onChange={(e) => setNuevo((v) => ({ ...v, tipo: e.target.value }))}>
                {Object.entries(TIPOS_DOC).map(([x, t]) => <option key={x} value={x}>{t}</option>)}</select></Campo>
              <Campo etiqueta="Fecha del documento"><input type="date" value={nuevo.fecha} onChange={(e) => setNuevo((v) => ({ ...v, fecha: e.target.value }))} /></Campo>
              <Campo etiqueta="Descripción" className="span2"><input value={nuevo.descripcion} maxLength={300} placeholder="Opcional"
                onChange={(e) => setNuevo((v) => ({ ...v, descripcion: e.target.value }))} /></Campo>
              <Campo etiqueta="Archivo" ayuda="PDF, Word, Excel o imagen; hasta 30 MB" className="span-todo">
                <input key={nuevo.clave} type="file" accept={EXT} onChange={(e) => { const a = e.target.files[0] || null; setNuevo((v) => ({ ...v, archivo: a })); }} /></Campo>
              <div className="span-todo"><button className="btn" disabled={!nuevo.archivo || ocupado} onClick={cargar}>{ocupado ? "Procesando…" : "Cargar documento"}</button></div>
            </div>
          )}
          <p className="tenue" style={{ margin: "12px 0 0" }}>Lo ven N2, N3, el Líder SOC, el Administrador y el CISO (este solo consulta); el N1 no.</p>
        </>
      )}
      {quitar && (
        <Confirmar peligro titulo="Quitar documento" boton="Quitar" onCerrar={() => setQuitar(null)}
                   onAceptar={async () => { const d = quitar; setQuitar(null); await hacer(() => api(`/clientes/${cliente.id}/contrato/documentos/${d.id}`, { metodo: "DELETE" }), "Documento quitado."); }}>
          <p style={{ margin: 0 }}>Se elimina «{quitar.nombre}» de la plataforma y no se puede recuperar. Queda registrado en la auditoría.</p>
        </Confirmar>
      )}
    </Modal>
  );
}
