import { useEffect, useRef, useState } from "react";
import { api, token } from "../api";

export const TIPOS = ".png,.jpg,.jpeg,.pdf,.docx,.xlsx,.pptx,.txt,.log,.csv,.json,.zip";
export const TIPOS_GESTION = `.eml,.msg,${TIPOS}`;
export const peso = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** De quién son los archivos: el número de un caso o la ruta de otro registro («/api/escalamientos/3»). */
const base = (de) => (String(de).startsWith("/") ? de : `/api/casos/${de}`);

export async function subirAdjuntos(de, archivos, tipo, descripciones = []) {
  const fd = new FormData();
  [...archivos].forEach((a, i) => { fd.append("archivos", a); fd.append("descripciones", descripciones[i] || ""); });
  if (tipo) fd.append("tipo", tipo);
  const r = await fetch(`${base(de)}/adjuntos`, { method: "POST", headers: { Authorization: `Bearer ${token.get()}` }, body: fd });
  const c = await r.json().catch(() => null);
  if (!r.ok) throw new Error(typeof c?.detail === "string" ? c.detail : `Error ${r.status} al subir el archivo`);
  return c;
}

/** Imágenes del portapapeles (Ctrl+V de un recorte de pantalla), con nombre por fecha. */
export function imagenesPegadas(e) {
  const imgs = [...(e.clipboardData?.files || [])].filter((f) => ["image/png", "image/jpeg"].includes(f.type));
  const sello = new Date().toISOString().slice(0, 19).replace(/\D/g, "");
  return imgs.map((f, i) => new File([f], `captura_${sello}${i ? `_${i}` : ""}.${f.type === "image/png" ? "png" : "jpg"}`, { type: f.type }));
}

/** Cambia el estado (o solo agrega soporte, con el mismo estado). archivos: correos, imágenes o documentos. */
export async function enviarEstado(casoId, estado, comentario, archivos) {
  const fd = new FormData();
  fd.append("estado", estado);
  fd.append("comentario", comentario);
  archivos.forEach((a) => fd.append("archivos", a));
  const r = await fetch(`/api/casos/${casoId}/estado`, { method: "POST", headers: { Authorization: `Bearer ${token.get()}` }, body: fd });
  const c = await r.json().catch(() => null);
  if (!r.ok) throw new Error(typeof c?.detail === "string" ? c.detail : `Error ${r.status} al cambiar el estado`);
  return c;
}

async function traer(de, a) {
  const r = await fetch(`${base(de)}/adjuntos/${a.id}`, { headers: { Authorization: `Bearer ${token.get()}` } });
  if (!r.ok) throw new Error(`No se pudo abrir ${a.nombre}`);
  return URL.createObjectURL(await r.blob());
}

export async function descargar(casoId, a) {
  const url = await traer(casoId, a);
  const l = document.createElement("a"); l.href = url; l.download = a.nombre; l.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function Miniatura({ casoId, a }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let url; let vivo = true;
    traer(casoId, a).then((u) => { url = u; if (vivo) setSrc(u); else URL.revokeObjectURL(u); }).catch(() => {});
    return () => { vivo = false; if (url) URL.revokeObjectURL(url); };
  }, [casoId, a.id]);
  return src ? <img className="mini" src={src} alt={a.nombre} /> : <span className="mini" />;
}

/** Qué muestra la imagen: va debajo de ella en la plantilla, el correo y GLPI. */
export function CampoDescripcion({ valor, onCambio, disabled }) {
  return <input className="descripcion-evidencia" maxLength={300} value={valor} disabled={disabled} onChange={(e) => onCambio(e.target.value)}
    placeholder="¿Qué muestra la imagen? (va debajo de ella en la plantilla)" aria-label="Descripción de la imagen" />;
}

function Descripcion({ caso, a, editable, hacer, ocupado }) {
  const [v, setV] = useState(a.descripcion || "");
  useEffect(() => setV(a.descripcion || ""), [a.descripcion]);
  if (!editable) return a.descripcion ? <div style={{ fontSize: 13 }}>{a.descripcion}</div> : null;
  const cambio = v.trim() !== (a.descripcion || "");
  return (
    <div className="acciones" style={{ marginTop: 4, flexWrap: "nowrap" }}>
      <CampoDescripcion valor={v} onCambio={setV} disabled={ocupado} />
      {cambio && <button className="btn chico" disabled={ocupado} onClick={() => hacer(() => api(`/casos/${caso.id}/adjuntos/${a.id}`, { metodo: "PATCH", datos: { descripcion: v } }))}>Guardar</button>}
    </div>
  );
}

const ETIQUETA = { EVIDENCIA: "Evidencia (en la plantilla)", ADJUNTO: "Adjunto (archivo aparte)", GESTION: "Cambio de estado (interno)" };

export default function Adjuntos({ caso, editable, onCambio, onError }) {
  const ev = useRef(null), ad = useRef(null);
  const [ocupado, setOcupado] = useState(false);
  const [pendientes, setPendientes] = useState([]);   // evidencias elegidas: primero se describen, luego se cargan
  const hacer = async (fn) => {
    setOcupado(true); onError(null);
    try { onCambio(await fn()); } catch (e) { onError(e); }
    setOcupado(false);
    [ev, ad].forEach((x) => { if (x.current) x.current.value = ""; });
  };
  const subir = (archivos, tipo) => { if (archivos.length) hacer(() => subirAdjuntos(caso.id, archivos, tipo)); };
  const elegir = (lista) => { const n = [...lista].map((archivo) => ({ archivo, descripcion: "" })); if (ev.current) ev.current.value = ""; if (n.length) setPendientes((x) => [...x, ...n]); };
  const cargar = () => hacer(async () => {
    const r = await subirAdjuntos(caso.id, pendientes.map((x) => x.archivo), "EVIDENCIA", pendientes.map((x) => x.descripcion));
    setPendientes([]);
    return r;
  });
  const abrir = async (a) => {
    try { await descargar(caso.id, a); } catch (e) { onError(e); }
  };
  const total = caso.adjuntos.filter((a) => a.incluir).reduce((s, a) => s + a.tamano, 0);

  return (
    <div className="panel" tabIndex={editable ? 0 : undefined} onPaste={(e) => { if (!editable) return; const i = imagenesPegadas(e); if (i.length) { e.preventDefault(); elegir(i); } }}>
      <h2>Evidencias y adjuntos</h2>
      {editable && (
        <>
          <input ref={ev} type="file" multiple accept=".png,.jpg,.jpeg" hidden onChange={(e) => elegir(e.target.files)} />
          <input ref={ad} type="file" multiple accept={TIPOS} hidden onChange={(e) => subir([...e.target.files], "ADJUNTO")} />
          <div className="acciones" style={{ marginBottom: 10 }}>
            <button className="btn chico primario" disabled={ocupado} onClick={() => ev.current.click()}>+ Evidencia (imagen)</button>
            <button className="btn chico" disabled={ocupado} onClick={() => ad.current.click()}>+ Adjuntar archivo</button>
            <span className="tenue">{ocupado ? "Procesando…" : "o haga clic aquí y pegue un recorte con Ctrl+V"}</span>
          </div>
          {pendientes.length > 0 && (
            <div className="pendientes-evidencia">
              {pendientes.map((x, i) => (
                <div key={i} className="adjunto">
                  <span className="mini ext">{x.archivo.name.split(".").pop().toUpperCase()}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>{x.archivo.name} <span className="tenue" style={{ fontSize: 12 }}>· {peso(x.archivo.size)}</span>
                    <CampoDescripcion valor={x.descripcion} disabled={ocupado} onCambio={(v) => setPendientes((l) => l.map((y, k) => (k === i ? { ...y, descripcion: v } : y)))} /></div>
                  <button className="btn chico peligro" disabled={ocupado} onClick={() => setPendientes((l) => l.filter((_, k) => k !== i))}>Quitar</button>
                </div>
              ))}
              <div className="acciones">
                <button className="btn chico primario" disabled={ocupado} onClick={cargar}>Cargar {pendientes.length === 1 ? "la evidencia" : `las ${pendientes.length} evidencias`}</button>
                {caso.glpi_ticket_id && <span className="tenue">También se publican en el ticket GLPI {caso.glpi_ticket_id}.</span>}
              </div>
            </div>
          )}
        </>
      )}
      {!caso.adjuntos.length && <p className="tenue" style={{ margin: 0 }}>Sin archivos.</p>}
      {caso.adjuntos.map((a) => (
        <div key={a.id} className="adjunto">
          {a.mime.startsWith("image/") ? <Miniatura casoId={caso.id} a={a} /> : <span className="mini ext">{a.nombre.split(".").pop().toUpperCase()}</span>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <button className="enlace" onClick={() => abrir(a)}>{a.nombre}</button>
            <div className="tenue" style={{ fontSize: 12 }}>{ETIQUETA[a.tipo]} · {peso(a.tamano)} · {a.subido_por}{a.glpi_documento_id ? ` · en GLPI (documento ${a.glpi_documento_id})` : ""}</div>
            {a.tipo === "EVIDENCIA" && <Descripcion caso={caso} a={a} editable={editable} hacer={hacer} ocupado={ocupado} />}
          </div>
          {a.tipo !== "GESTION" && <label className="check" style={{ fontSize: 13 }}>
            <input type="checkbox" checked={a.incluir} disabled={!editable || ocupado} onChange={(e) => { const incluir = e.target.checked; hacer(() => api(`/casos/${caso.id}/adjuntos/${a.id}`, { metodo: "PATCH", datos: { incluir } })); }} /> En el correo
          </label>}
          {editable && <button className="btn chico peligro" disabled={ocupado} onClick={() => window.confirm(`¿Eliminar ${a.nombre}? No se puede recuperar.`) && hacer(() => api(`/casos/${caso.id}/adjuntos/${a.id}`, { metodo: "DELETE" }))}>Quitar</button>}
        </div>
      ))}
      {total > 0 && <p className="tenue" style={{ margin: "8px 0 0" }}>En el correo: {peso(total)}.</p>}
    </div>
  );
}
