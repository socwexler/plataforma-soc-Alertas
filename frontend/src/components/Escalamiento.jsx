import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { duracion, ESTADOS_GLPI, fechaHora, infoGlpi } from "../util";
import { Campo, Crit, Modal, MsgError } from "./Ui";

export const ESTADOS_ESCAL = { PENDIENTE: "Pendiente", EN_ATENCION: "En atención", DEVUELTO: "Devuelto al N1", RESUELTO: "Resuelto" };
const PRIORIDADES = ["Crítica", "Alta", "Media", "Baja"];
const NOTAS = { devuelto: "devuelto al N1", respuesta: "respuesta del N1", conclusion: "conclusión", glpi: "desde GLPI", estado: "cambio" };
export const EstadoEscal = ({ v }) => <span className={`badge esc-${v}`}>{ESTADOS_ESCAL[v] || v}</span>;
const avisar = () => window.dispatchEvent(new Event("revision-cambio"));   // refresca los contadores del menú

/** Formulario para pasar al N2 una alerta ya reportada. */
export function Escalar({ caso, onListo, onCerrar }) {
  const [prioridad, setPrioridad] = useState(caso.criticidad || "Media");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const guardar = async () => {
    setOcupado(true); setError(null);
    try { const e = await api("/escalamientos", { metodo: "POST", datos: { caso_id: caso.id, prioridad, motivo } }); avisar(); onListo(e); }
    catch (e) { setError(e); setOcupado(false); }
  };
  return (
    <Modal titulo={`Escalar ${caso.numero} a N2`} onCerrar={onCerrar}
           pie={<><button className="btn" onClick={onCerrar}>Cancelar</button>
             <button className="btn primario" disabled={ocupado || motivo.trim().length < 10} onClick={guardar}>{ocupado ? "Escalando…" : "Escalar a N2"}</button></>}>
      <p style={{ marginTop: 0 }}><b>{caso.cliente.codigo}</b> · {caso.alerta}</p>
      <p className="tenue">Es interno: el cliente no lo ve y no cuenta como otro caso. El N2 abre la alerta desde el escalamiento, con su análisis y sus evidencias.</p>
      <div className="grid">
        <Campo etiqueta="Prioridad"><select value={prioridad} onChange={(e) => setPrioridad(e.target.value)}>{PRIORIDADES.map((p) => <option key={p}>{p}</option>)}</select></Campo>
        <Campo etiqueta="¿Qué necesita del N2?" ayuda="mínimo 10 caracteres"><textarea rows={5} maxLength={8000} value={motivo} autoFocus onChange={(e) => setMotivo(e.target.value)}
          placeholder="Qué revisó, qué encontró y qué debe validar el N2" /></Campo>
      </div>
      <MsgError e={error} />
    </Modal>
  );
}

/** Detalle con la conversación y las acciones que corresponden al estado y al rol. */
export function DetalleEscalamiento({ id, onCambio, onCerrar }) {
  const { usuario, puede } = useAuth();
  const [e, setE] = useState(null);
  const [glpi, setGlpi] = useState({});
  const [que, setQue] = useState(null);
  const [texto, setTexto] = useState("");
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { api(`/escalamientos/${id}`).then(setE).catch(setError); infoGlpi(api).then(setGlpi); }, [id]);

  const hacer = async (accion, datos) => {
    setOcupado(true); setError(null);
    try { const x = await api(`/escalamientos/${id}/${accion}`, { metodo: "POST", datos }); setE(x); setQue(null); setTexto(""); avisar(); onCambio?.(x); }
    catch (err) { setError(err); }
    setOcupado(false);
  };
  if (!e) return <Modal titulo="Escalamiento" onCerrar={onCerrar}>{error ? <MsgError e={error} /> : <div className="vacio">Cargando…</div>}</Modal>;

  const n2 = puede("casos.revisar"), abierto = e.estado !== "RESUELTO", mio = e.atiende_id === usuario.id;
  const ACCIONES = {
    resolver: { boton: "Resolver", titulo: "Conclusión para el N1", ayuda: "queda en el seguimiento de la alerta", listo: "Resolver escalamiento" },
    devolver: { boton: "Devolver al N1", titulo: "¿Qué información falta?", listo: "Devolver" },
    responder: { boton: "Responder al N2", titulo: "Respuesta para el N2", listo: "Enviar respuesta" },
    comentar: { boton: "Comentar", titulo: "Comentario", listo: "Agregar comentario" },
    enlazar: { boton: e.caso_id ? "Cambiar la alerta" : "Enlazar con su alerta", titulo: "Número de la alerta reportada", ayuda: "por ejemplo WX1234", listo: "Enlazar" },
  };
  const ofrecer = [
    n2 && abierto && e.caso_id && "resolver", n2 && ["PENDIENTE", "EN_ATENCION"].includes(e.estado) && "devolver",
    e.estado === "DEVUELTO" && "responder", abierto && "comentar", (!e.caso_id || (e.origen === "glpi" && n2 && abierto)) && "enlazar"].filter(Boolean);
  const a = que && ACCIONES[que];
  return (
    <Modal titulo={`${e.numero} · ${e.caso_numero || "sin alerta enlazada"}`} onCerrar={onCerrar}
           pie={<button className="btn" onClick={onCerrar}>Cerrar</button>}>
      <p style={{ marginTop: 0 }}><b>{e.cliente ? e.cliente.codigo : "Sin cliente"}</b> · {e.titulo}</p>
      <div className="acciones" style={{ marginBottom: 10 }}>
        <EstadoEscal v={e.estado} /><Crit v={e.prioridad} />
        {e.atiende_nombre && <span className="tenue">lo atiende {e.atiende_nombre}</span>}
        {e.caso_id && <Link className="btn chico" to={`/casos/${e.caso_id}`} onClick={onCerrar}>Abrir {e.caso_numero}</Link>}
        {e.glpi_ticket_id && (glpi.url_web ? <a className="btn chico" href={`${glpi.url_web}${e.glpi_ticket_id}`} target="_blank" rel="noreferrer">Ticket GLPI {e.glpi_ticket_id}</a> : <span className="tenue">Ticket GLPI {e.glpi_ticket_id}</span>)}
        {e.glpi_estado && <span className="tenue">{ESTADOS_GLPI[e.glpi_estado]}</span>}
      </div>
      <p className="tenue">Lo escaló {e.creador_nombre} el {fechaHora(e.creado_en)} · {e.tomado_en ? `lo tomaron en ${duracion(e.minutos_tomar)}` : `sin tomar hace ${duracion(e.minutos_tomar)}`}
        {e.resuelto_en && ` · resuelto en ${duracion(e.minutos_total)}`}</p>
      {e.sin_enlace && !e.caso_id && <div className="alerta aviso"><b>Falta enlazarlo:</b> {e.sin_enlace}. Escriba el número de la alerta para asociarlo.</div>}
      {e.glpi_error && <div className="alerta error">GLPI: {e.glpi_error} <button className="btn chico" disabled={ocupado} onClick={() => hacer("glpi")}>Reintentar</button></div>}

      <h3 className="esc-h">Qué necesita del N2</h3>
      <div className="pre esc-motivo">{e.motivo}</div>
      {e.conclusion && <><h3 className="esc-h">Conclusión del N2</h3><div className="pre esc-motivo esc-fin">{e.conclusion}</div></>}
      <h3 className="esc-h">Conversación</h3>
      {e.notas.map((n) => (
        <div key={n.id} className={`seguimiento esc-nota-${n.tipo}`}>
          <div className="meta">{n.autor_nombre} · {fechaHora(n.creado_en)}{NOTAS[n.tipo] && ` · ${NOTAS[n.tipo]}`}{n.por_publicar && " · sin publicar en GLPI"}</div>
          <div className="pre">{n.texto}</div>
        </div>
      ))}
      <MsgError e={error} />
      {!que && (
        <div className="acciones" style={{ marginTop: 12 }}>
          {n2 && e.estado === "PENDIENTE" && <button className="btn chico primario" disabled={ocupado} onClick={() => hacer("tomar")}>Tomar</button>}
          {ofrecer.map((k) => <button key={k} className={`btn chico ${(k === "resolver" && mio) || (k === "responder" && !n2) || (k === "enlazar" && !e.caso_id) ? "primario" : ""}`} disabled={ocupado} onClick={() => { setQue(k); setTexto(""); setError(null); }}>{ACCIONES[k].boton}</button>)}
          {n2 && e.estado === "EN_ATENCION" && <button className="btn chico" disabled={ocupado} onClick={() => hacer("liberar")} title="Vuelve a quedar pendiente, por ejemplo al cambiar de turno">Liberar</button>}
        </div>
      )}
      {a && (
        <form className="grid" style={{ marginTop: 12 }} onSubmit={(ev) => { ev.preventDefault(); hacer(que, que === "enlazar" ? { numero: texto } : { texto }); }}>
          <Campo etiqueta={a.titulo} ayuda={a.ayuda}>
            {que === "enlazar" ? <input value={texto} autoFocus maxLength={30} onChange={(ev) => setTexto(ev.target.value)} placeholder="WX1234" />
              : <textarea rows={4} value={texto} autoFocus maxLength={8000} onChange={(ev) => setTexto(ev.target.value)} />}
          </Campo>
          <div className="acciones"><button className="btn primario chico" disabled={ocupado || texto.trim().length < 3}>{ocupado ? "Guardando…" : a.listo}</button>
            <button type="button" className="btn chico" onClick={() => setQue(null)}>Cancelar</button></div>
        </form>
      )}
    </Modal>
  );
}

/** Recuadro del caso: sus escalamientos y el botón para crear otro. */
export default function EscalamientosCaso({ caso, onCambio }) {
  const { puede } = useAuth();
  const [lista, setLista] = useState(null);
  const [nuevo, setNuevo] = useState(false);
  const [ver, setVer] = useState(null);
  const [error, setError] = useState(null);
  const visible = puede("casos.crear");
  const cargar = useCallback(() => { if (visible) api("/escalamientos", { params: { caso_id: caso.id, vista: "todos" } }).then((r) => setLista(r.items)).catch(setError); }, [caso.id, visible]);
  useEffect(cargar, [cargar]);
  if (!visible || (caso.anulado_en && !lista?.length)) return null;
  const abierto = lista?.find((e) => e.estado !== "RESUELTO");
  return (
    <div className="panel">
      <h2>Escalamiento a N2</h2>
      <MsgError e={error} />
      {lista?.length === 0 && <p className="tenue" style={{ marginTop: 0 }}>Si necesita apoyo del N2, escálela desde aquí: queda ligada a {caso.numero} y a {caso.cliente.codigo}.</p>}
      {lista?.map((e) => (
        <button key={e.id} type="button" className="esc-item" onClick={() => setVer(e.id)}>
          <span><b>{e.numero}</b> <EstadoEscal v={e.estado} /></span>
          <small className="tenue">{e.creador_nombre} · {fechaHora(e.creado_en)}{e.atiende_nombre && ` · atiende ${e.atiende_nombre}`}</small>
        </button>
      ))}
      {!caso.anulado_en && lista && <button className={`btn chico ${lista.length ? "" : "primario"}`} onClick={() => setNuevo(true)}
        title={abierto ? `Ya hay uno abierto (${abierto.numero}): puede comentar en él` : undefined}>{lista.length ? "Escalar otra vez" : "Escalar a N2"}</button>}
      {nuevo && <Escalar caso={caso} onCerrar={() => setNuevo(false)} onListo={(e) => { setNuevo(false); cargar(); onCambio?.(`Escalado a N2: ${e.numero}.`); setVer(e.id); }} />}
      {ver && <DetalleEscalamiento id={ver} onCerrar={() => setVer(null)} onCambio={() => { cargar(); onCambio?.(null); }} />}
    </div>
  );
}
