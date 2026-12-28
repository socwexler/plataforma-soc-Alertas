import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, token } from "../api";
import { useAuth } from "../auth";
import { copiarHtml, copiarTexto, duracion, ESTADOS_GLPI, fechaHora, infoGlpi, NIVEL_QUE, NIVELES, nombreNivel, NOVEDADES } from "../util";
import { descargar, imagenesPegadas, Miniatura, peso, subirAdjuntos, TIPOS_GESTION } from "./Adjuntos";
import { Campo, Crit, esLaDeEncima, Modal as Ventana, MsgError } from "./Ui";

export const ESTADOS_ESCAL = { PENDIENTE: "Pendiente", EN_ATENCION: "En atención", DEVUELTO: "Falta información", RESUELTO: "Resuelto" };
/** Ventana que recibe capturas con Ctrl+V en cualquier parte. */
function Modal({ onPegar, ...p }) {
  const marco = useRef(null);
  useEffect(() => {
    if (!onPegar) return undefined;
    const f = (ev) => { if (!esLaDeEncima(marco.current)) return; const l = imagenesPegadas(ev); if (l.length) { ev.preventDefault(); onPegar(l); } };
    document.addEventListener("paste", f);
    return () => document.removeEventListener("paste", f);
  });
  return <Ventana {...p} marco={marco} />;
}
const PRIORIDADES = ["Crítica", "Alta", "Media", "Baja"];
const NOTAS = { devuelto: "pide información", respuesta: "respuesta", conclusion: "conclusión", glpi: "desde GLPI", estado: "cambio", reabierto: "reabierto · respuesta del cliente", archivo: "archivos", correo: "correo al cliente", fabrica: "respuesta de la fábrica" };
export const Nuevo = ({ v }) => (v ? <span className="badge esc-nuevo" title={`Alguien ${NOVEDADES[v]} este escalamiento y usted no lo ha leído`}>Nuevo</span> : null);
export const EstadoEscal = ({ v, nivel }) => <span className={`badge esc-${v}`}>{nivel === "FABRICA" && v === "EN_ATENCION" ? "Espera respuesta" : ESTADOS_ESCAL[v] || v}</span>;
export const Nivel = ({ v }) => <span className={`nivel nv-${v}`} title={NIVEL_QUE[v]}>{nombreNivel(v)}</span>;
const avisar = () => window.dispatchEvent(new Event("revision-cambio"));   // refresca los contadores del menú

/** Niveles permitidos y personas de cada uno (la matriz la aplica el servidor). */
function useMatriz(onError) {
  const [m, setM] = useState(null);
  useEffect(() => { api("/escalamientos/destinos").then(setM).catch(onError); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return m;
}
const PASE = { nivel: "", para_id: "", fabrica: "", fabrica_caso: "" };
const paseListo = (p) => p.nivel && (p.nivel !== "FABRICA" || p.fabrica.trim().length > 1);
const paseDatos = (p) => ({ nivel: p.nivel, para_id: p.nivel === "FABRICA" || !p.para_id ? null : Number(p.para_id),
  ...(p.nivel === "FABRICA" ? { fabrica: p.fabrica, fabrica_caso: p.fabrica_caso || null } : {}) });

/** A qué nivel y, si se quiere, a quién. */
function Destino({ destinos, personas, desde, valor, onCambio, sugerido }) {
  const { usuario } = useAuth();
  const gente = (personas[valor.nivel] || []).filter((x) => x.id !== usuario.id);
  const elegir = (n) => onCambio({ ...PASE, nivel: n, para_id: (personas[n] || []).some((x) => x.id === sugerido) && n === "N1" ? String(sugerido) : "" });
  return (
    <>
      <div className="campo"><span>¿A quién se escala?</span>
        <div className="esc-destinos" role="group" aria-label="Nivel">
          {destinos.map((n) => <button key={n} type="button" className={`nv-${n}`} aria-pressed={valor.nivel === n} onClick={() => elegir(n)}>
            <b>{n === desde && n === "ESPECIALISTA" ? "Otro especialista" : NIVELES[n]}</b><small>{NIVEL_QUE[n]}</small></button>)}
        </div>
      </div>
      {valor.nivel === "FABRICA" ? (
        <>
          <div className="grid g2">
            <Campo etiqueta="Fabricante o proveedor"><input value={valor.fabrica} maxLength={120} onChange={(x) => onCambio({ ...valor, fabrica: x.target.value })} placeholder="Ej.: Fortinet" /></Campo>
            <Campo etiqueta="Número del caso con ellos" ayuda="se puede agregar después"><input value={valor.fabrica_caso} maxLength={80} onChange={(x) => onCambio({ ...valor, fabrica_caso: x.target.value })} /></Campo>
          </div>
          <p className="tenue" style={{ margin: 0 }}>La plataforma no envía nada a la fábrica: abra el caso con ellos y registre aquí su respuesta. El escalamiento lo sigue usted.</p>
        </>
      ) : valor.nivel && (
        <Campo etiqueta="Persona" ayuda="opcional: igual lo puede tomar cualquiera del nivel"><select value={valor.para_id} onChange={(x) => onCambio({ ...valor, para_id: x.target.value })}>
          <option value="">{gente.length ? `Cualquiera de ${NIVELES[valor.nivel]}` : `Aún no hay usuarios de ${NIVELES[valor.nivel]}`}</option>
          {gente.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></Campo>
      )}
    </>
  );
}

const DEL_CLIENTE = "Solicitud del cliente";
const solListo = (s) => s.tipo && (s.cliente_id || s.tipo !== DEL_CLIENTE);
/** Qué es y de qué cliente, cuando no viene de una alerta reportada. */
function DatosSolicitud({ tipos, valor, onCambio, clienteFijo }) {
  const [clientes, setClientes] = useState([]);
  useEffect(() => { api("/clientes", { params: { solo_activos: true } }).then(setClientes).catch(() => {}); }, []);
  return (
    <div className="grid g2">
      <Campo etiqueta="Tipo de solicitud"><select value={valor.tipo} onChange={(x) => onCambio({ ...valor, tipo: x.target.value })}>
        <option value="">Elija…</option>{tipos.map((t) => <option key={t}>{t}</option>)}</select></Campo>
      <Campo etiqueta="Cliente" ayuda={clienteFijo ? "ya tiene ticket en su entidad de GLPI" : valor.tipo === DEL_CLIENTE ? "obligatorio" : "vacío si es interna"}>
        <select value={valor.cliente_id} disabled={clienteFijo} onChange={(x) => onCambio({ ...valor, cliente_id: x.target.value })}>
          <option value="">{valor.tipo === DEL_CLIENTE ? "Elija…" : "Interna, sin cliente"}</option>
          {clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo} - {c.nombre}</option>)}</select></Campo>
    </div>
  );
}

/** Formulario para escalar una alerta ya reportada o, sin `caso`, otra solicitud. */
export function Escalar({ caso, onListo, onCerrar }) {
  const [pase, setPase] = useState(PASE);
  const [sol, setSol] = useState({ tipo: "", cliente_id: "" });
  const [asunto, setAsunto] = useState("");
  const [prioridad, setPrioridad] = useState(caso?.criticidad || "Media");
  const [motivo, setMotivo] = useState("");
  const [solicitud, setSolicitud] = useState("");
  const [archivos, setArchivos] = useState([]);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const m = useMatriz(setError);
  useEffect(() => { if (m?.destinos.length) setPase({ ...PASE, nivel: m.destinos.includes("N2") ? "N2" : m.destinos[0] }); }, [m]);
  const guardar = async () => {
    setOcupado(true); setError(null);
    let e;
    try { e = await api("/escalamientos", { metodo: "POST", datos: { ...(caso ? { caso_id: caso.id } : { tipo: sol.tipo, cliente_id: Number(sol.cliente_id) || null, asunto }),
      ...paseDatos(pase), prioridad, motivo, solicitud: ((caso || sol.cliente_id) && solicitud) || null } }); }
    catch (err) { setError(err); setOcupado(false); return; }
    let falla = null;
    if (archivos.length) await subirAdjuntos(`/api/escalamientos/${e.id}`, archivos).catch((err) => { falla = err; });
    avisar(); onListo(e, falla);
  };
  return (
    <Modal titulo={caso ? `Escalar ${caso.numero}` : "Escalar una solicitud"} onCerrar={onCerrar} onPegar={(l) => setArchivos((x) => [...x, ...l])}
           pie={<><button className="btn" onClick={onCerrar}>Cancelar</button>
             <button className="btn primario" disabled={ocupado || !paseListo(pase) || motivo.trim().length < 10 || (!caso && (!solListo(sol) || asunto.trim().length < 5))} onClick={guardar}>{ocupado ? "Escalando…" : `Escalar${pase.nivel ? ` a ${NIVELES[pase.nivel]}` : ""}`}</button></>}>
      {caso ? <>
        <p style={{ marginTop: 0 }}><b>{caso.cliente.codigo}</b> · {caso.alerta}</p>
        <p className="tenue">Es interno: el cliente no lo ve y no cuenta como otro caso. Quien lo recibe abre la alerta desde el escalamiento, con su análisis y sus evidencias.</p>
      </> : <p className="tenue" style={{ marginTop: 0 }}>Para lo que no viene de una alerta reportada. Es interno y no cuenta como caso. Si ya tiene número WX, <Link to="/casos" onClick={onCerrar}>escálela desde el caso</Link>: así queda en su seguimiento.</p>}
      <div className="grid">
        {!caso && m && <DatosSolicitud tipos={m.tipos} valor={sol} onCambio={setSol} />}
        {!caso && <Campo etiqueta="Asunto" ayuda={sol.cliente_id ? "es también el asunto de la respuesta al cliente" : undefined}><input value={asunto} maxLength={300} onChange={(e) => setAsunto(e.target.value)} placeholder="Ej.: El conector del firewall no envía registros" /></Campo>}
        {m && <Destino destinos={m.destinos} personas={m.personas} desde={m.nivel} valor={pase} onCambio={setPase} sugerido={caso?.analista?.id} />}
        <Campo etiqueta="Prioridad"><select value={prioridad} onChange={(e) => setPrioridad(e.target.value)}>{PRIORIDADES.map((p) => <option key={p}>{p}</option>)}</select></Campo>
        <Campo etiqueta="¿Qué necesita?" ayuda="mínimo 10 caracteres"><textarea rows={5} maxLength={8000} value={motivo} onChange={(e) => setMotivo(e.target.value)}
          placeholder="Qué revisó, qué encontró y qué deben validar" /></Campo>
        {(caso || sol.cliente_id) && <Campo etiqueta="Lo que pidió el cliente" ayuda="si aplica: se usa al preparar la respuesta"><textarea rows={2} maxLength={8000} value={solicitud} onChange={(e) => setSolicitud(e.target.value)}
          placeholder="Lo que pidió o preguntó, como lo escribió" /></Campo>}
        <ElegirArchivos archivos={archivos} setArchivos={setArchivos} disabled={ocupado} />
      </div>
      <MsgError e={error} />
    </Modal>
  );
}

function ElegirArchivos({ archivos, setArchivos, disabled }) {
  const ref = useRef(null);
  return (
    <div>
      <input ref={ref} type="file" multiple accept={TIPOS_GESTION} hidden onChange={(e) => { const l = [...e.target.files]; setArchivos((x) => [...x, ...l]); ref.current.value = ""; }} />
      <div className="acciones"><button type="button" className="btn chico" disabled={disabled} onClick={() => ref.current.click()}>+ Adjuntar archivo</button>
        <span className="tenue">o pegue una captura con Ctrl+V</span></div>
      {archivos.map((a, i) => <div key={i} className="adjunto"><span style={{ flex: 1, minWidth: 0 }}>{a.name} <span className="tenue">· {peso(a.size)}</span></span>
        <button type="button" className="btn chico peligro" disabled={disabled} onClick={() => setArchivos((x) => x.filter((_, k) => k !== i))}>Quitar</button></div>)}
    </div>
  );
}

function Archivo({ e, a, ocupado, hacer, onError }) {
  const { usuario, puede } = useAuth();
  const [desc, setDesc] = useState(a.descripcion || "");
  useEffect(() => setDesc(a.descripcion || ""), [a.descripcion]);
  const ruta = `/escalamientos/${e.id}/adjuntos/${a.id}`, imagen = a.tipo === "EVIDENCIA";
  return (
    <div className="adjunto">
      {imagen ? <Miniatura casoId={`/api/escalamientos/${e.id}`} a={a} /> : <span className="mini ext">{a.nombre.split(".").pop().toUpperCase()}</span>}
      <div style={{ flex: 1, minWidth: 0 }}>
        <button type="button" className="enlace" onClick={() => descargar(`/api/escalamientos/${e.id}`, a).catch(onError)}>{a.nombre}</button>
        <div className="tenue" style={{ fontSize: 12 }}>{peso(a.tamano)} · {a.subido_por}{a.glpi_documento_id ? " · en GLPI" : ""}{a.tipo === "GESTION" ? " · correo guardado, no va al cliente" : ""}</div>
        {imagen && <div className="acciones" style={{ marginTop: 4, flexWrap: "nowrap" }}>
          <input className="descripcion-evidencia" maxLength={300} value={desc} disabled={ocupado} onChange={(x) => setDesc(x.target.value)} placeholder="¿Qué muestra la imagen? (va debajo de ella en el correo)" aria-label="Descripción de la imagen" />
          {desc.trim() !== (a.descripcion || "") && <button type="button" className="btn chico" disabled={ocupado} onClick={() => hacer(() => api(ruta, { metodo: "PATCH", datos: { descripcion: desc } }))}>Guardar</button>}
        </div>}
      </div>
      {a.tipo !== "GESTION" && e.cliente && <label className="check" style={{ fontSize: 13 }}><input type="checkbox" checked={a.incluir} disabled={ocupado || !puede("casos.crear")}
        onChange={(x) => { const incluir = x.target.checked; hacer(() => api(ruta, { metodo: "PATCH", datos: { incluir } })); }} /> Para el cliente</label>}
      {(a.subido_por_id === usuario.id || puede("casos.revisar")) && <button type="button" className="btn chico peligro" disabled={ocupado}
        onClick={() => window.confirm(`¿Quitar ${a.nombre}? No se puede recuperar.`) && hacer(() => api(ruta, { metodo: "DELETE" }))}>Quitar</button>}
    </div>
  );
}

function Archivos({ e, ocupado, hacer, onError, titulo = "Archivos y capturas" }) {
  const ref = useRef(null);
  return (
    <>
      <h3 className="esc-h">{titulo}</h3>
      <input ref={ref} type="file" multiple accept={TIPOS_GESTION} hidden onChange={(x) => { const l = [...x.target.files]; ref.current.value = ""; if (l.length) hacer(() => subirAdjuntos(`/api/escalamientos/${e.id}`, l)); }} />
      <div className="acciones" style={{ marginBottom: 6 }}><button type="button" className="btn chico" disabled={ocupado} onClick={() => ref.current.click()}>+ Adjuntar archivo</button>
        <span className="tenue">{ocupado ? "Procesando…" : "o pegue una captura con Ctrl+V"}</span></div>
      {e.adjuntos.map((a) => <Archivo key={a.id} e={e} a={a} ocupado={ocupado} hacer={hacer} onError={onError} />)}
      {e.cliente && e.adjuntos.some((a) => a.tipo !== "GESTION") && <p className="tenue" style={{ margin: "6px 0 0" }}>Son internos: al cliente solo van los marcados «Para el cliente», en su respuesta.</p>}
    </>
  );
}

/** Correo de respuesta: solo texto, sin la plantilla de la alerta. No se envía: se copia o se abre en Outlook. */
function Respuesta({ e, ocupado, hacer, onError, onMsg }) {
  const [r, setR] = useState(null);
  const [texto, setTexto] = useState("");
  const [confirmo, setConfirmo] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const poner = (x, conservar) => { setR(x); if (!conservar) setTexto(x.cuerpo); setConfirmo(false); return x; };
  const editado = useRef(false);
  editado.current = !!r && texto !== r.cuerpo;
  // al marcar o cargar archivos se rehace la vista sin perder lo que se está escribiendo
  useEffect(() => { api(`/escalamientos/${e.id}/respuesta`).then((x) => poner(x, editado.current)).catch(onError); }, [e]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return <div className="vacio">Cargando…</div>;
  const con = async (fn) => { setTrabajando(true); onError(null); onMsg(null); try { await fn(); } catch (x) { onError(x); } setTrabajando(false); };
  const guardar = async (t = texto) => poner(await api(`/escalamientos/${e.id}/respuesta`, { metodo: "PUT", datos: { texto: t } }));
  const lista = async () => (r.guardada && !editado.current ? r : guardar());   // lo que se copia o se genera queda guardado
  const copiar = (que) => con(async () => {
    const x = await lista();
    if (x.bloqueos.some((b) => b.startsWith("Falta escribir"))) throw new Error("Escriba primero la respuesta");
    const ok = que === "html" ? await copiarHtml(x.html, x.texto) : await copiarTexto(que === "asunto" ? x.asunto : x.texto);
    if (!ok) throw new Error("No se pudo copiar automáticamente; seleccione el texto y cópielo manualmente.");
    onMsg(que === "html" ? "Respuesta copiada. Péguela al responder el correo del cliente." : "Copiado al portapapeles.");
  });
  const outlook = () => con(async () => {
    const x = await lista();
    if (x.bloqueos.length || (x.advertencias.length && !(confirmo && x.advertencias.join() === r.advertencias.join()))) return;    // quedan a la vista
    const p = await fetch(`/api/escalamientos/${e.id}/respuesta.eml?confirmar=${confirmo}`, { method: "POST", headers: { Authorization: `Bearer ${token.get()}` } });
    if (!p.ok) throw new Error((await p.json().catch(() => null))?.detail || `Error ${p.status}`);
    const url = URL.createObjectURL(await p.blob()), l = document.createElement("a");
    l.href = url; l.download = `${e.caso_numero || e.numero}_${e.cliente.codigo}_respuesta.eml`; l.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    onMsg("Borrador descargado. Ábralo con Outlook, revíselo y envíelo.");
    await hacer(() => api(`/escalamientos/${e.id}`));
  });
  const parado = ocupado || trabajando;
  return (
    <>
      {r.solicitud && <><h3 className="esc-h">Lo que pidió el cliente</h3><div className="pre esc-motivo">{r.solicitud}</div></>}
      <h3 className="esc-h">Texto de la respuesta {r.guardada ? <small>· guardado por {r.guardada_por}</small> : <small>· propuesto con la solicitud y la conclusión: revíselo antes de usarlo</small>}</h3>
      <textarea rows={10} maxLength={20000} value={texto} onChange={(x) => setTexto(x.target.value)} aria-label="Texto de la respuesta al cliente" />
      <div className="acciones" style={{ margin: "8px 0" }}>
        <button type="button" className="btn chico" disabled={parado || !texto.trim() || (r.guardada && !editado.current)} onClick={() => con(guardar)}>Guardar texto</button>
        {(r.guardada || editado.current) && <button type="button" className="btn chico" disabled={parado} onClick={() => window.confirm("¿Descartar el texto y volver al propuesto?") && con(() => guardar(""))}>Volver al propuesto</button>}
      </div>
      <Archivos e={e} ocupado={parado} hacer={hacer} onError={onError} titulo="Archivos para la respuesta" />
      <h3 className="esc-h">Correo</h3>
      <div className="esc-motivo" style={{ maxHeight: "none" }}>
        <div><b>Para:</b> {r.para.join("; ") || "—"}</div><div><b>CC:</b> {r.cc.join("; ") || "—"}</div>
        <div><b>Asunto:</b> {r.asunto}</div>
        <div><b>Archivos:</b> {r.archivos.map((x) => `${x.nombre} (${x.tipo === "EVIDENCIA" ? "en el texto" : "adjunto"}, ${peso(x.tamano)})`).join("; ") || "ninguno"}</div>
      </div>
      {r.bloqueos.map((b) => <div key={b} className="alerta error" style={{ marginTop: 8 }}>{b}</div>)}
      {r.advertencias.length > 0 && <div className="alerta aviso" style={{ marginTop: 8 }}>{r.advertencias.map((x) => <div key={x}>• {x}</div>)}
        <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={confirmo} onChange={(x) => setConfirmo(x.target.checked)} /> Lo revisé y deseo continuar</label></div>}
      <div className="acciones" style={{ margin: "10px 0" }}>
        <button type="button" className="btn primario chico" disabled={parado} onClick={() => copiar("html")}>Copiar para correo</button>
        <button type="button" className="btn chico" disabled={parado} onClick={() => copiar("asunto")}>Copiar asunto</button>
        <button type="button" className="btn chico" disabled={parado} onClick={() => copiar("texto")}>Copiar texto plano</button>
        <button type="button" className="btn chico" disabled={parado || (r.bloqueos.length > 0 && !editado.current) || (r.advertencias.length > 0 && !confirmo)} onClick={outlook}>Generar borrador de Outlook</button>
      </div>
      <p className="tenue" style={{ marginTop: 0 }}>No se envía nada desde aquí. Al copiar van las capturas dentro del texto; los archivos adjuntos solo van en el borrador de Outlook.</p>
      {editado.current ? <p className="tenue">Guarde el texto para ver cómo queda el correo.</p>
        : <div className="vista-correo" dangerouslySetInnerHTML={{ __html: r.html }} />}
    </>
  );
}

/** Por dónde ha pasado: cada paso, quién lo hizo y cuándo. */
function Recorrido({ e }) {
  const pasos = e.notas.filter((n) => n.a);
  if (!pasos.length) return null;
  return (
    <ol className="esc-ruta" aria-label="Recorrido">
      <li><Nivel v={pasos[0].de} /><small>{e.creador_nombre}</small></li>
      {pasos.map((n, i) => {
        const fin = i === pasos.length - 1;
        return <li key={n.id} className={fin ? "actual" : undefined} title={n.texto}><Nivel v={n.a} />
          <small>{fechaHora(n.creado_en)}</small><small>{fin ? (e.atiende_nombre || (e.para_nombre ? `para ${e.para_nombre}` : "sin tomar")) : `lo pasó ${pasos[i + 1].autor_nombre}`}</small></li>;
      })}
    </ol>
  );
}

/** Detalle con la conversación y las acciones que corresponden al estado y al rol. */
export function DetalleEscalamiento({ id, falla, onCambio, onCerrar }) {
  const { usuario, puede } = useAuth();
  const [e, setE] = useState(null);
  const [glpi, setGlpi] = useState({});
  const [que, setQue] = useState(null);
  const [texto, setTexto] = useState("");
  const [error, setError] = useState(falla || null);
  const [ocupado, setOcupado] = useState(false);
  const [tab, setTab] = useState("detalle");
  const [pase, setPase] = useState(PASE);
  const [sol, setSol] = useState({ tipo: "", cliente_id: "" });
  const m = useMatriz(setError);
  const [msg, setMsg] = useState(null);
  // al abrirlo queda leído lo que pasó: se actualizan el contador del menú y la lista
  const cambio = useRef(onCambio); cambio.current = onCambio;
  const leer = useCallback(() => api(`/escalamientos/${id}`).then((x) => { setE(x); if (x.novedad) { avisar(); cambio.current?.(x); } }), [id]);
  useEffect(() => { leer().catch(setError); infoGlpi(api).then(setGlpi); }, [leer]);
  useEffect(() => {    // pasó algo mientras estaba abierto
    const f = (ev) => { if (ev.detail === id) leer().catch(() => {}); };
    window.addEventListener("escalamiento-novedad", f);
    return () => window.removeEventListener("escalamiento-novedad", f);
  }, [id, leer]);

  const con = async (fn, despues) => {
    setOcupado(true); setError(null);
    try { const x = await fn(); setE(x); despues?.(); avisar(); onCambio?.(x); }
    catch (err) { setError(err); }
    setOcupado(false);
  };
  const hacer = (accion, datos) => con(() => api(`/escalamientos/${id}/${accion}`, { metodo: "POST", datos }), () => { setQue(null); setTexto(""); setPase(PASE); });
  const pegar = (l) => con(() => subirAdjuntos(`/api/escalamientos/${id}`, l));
  if (!e) return <Modal titulo="Escalamiento" onCerrar={onCerrar}>{error ? <MsgError e={error} /> : <div className="vacio">Cargando…</div>}</Modal>;

  const abierto = e.estado !== "RESUELTO", mio = e.atiende_id === usuario.id, fabrica = e.nivel === "FABRICA", analista = puede("casos.crear");
  const falta = e.escala_nombre === e.creador_nombre ? e.creador_nombre : `${e.escala_nombre} (${nombreNivel(e.escala_nivel)})`;
  const ACCIONES = {
    resolver: { boton: "Resolver", titulo: "Conclusión", ayuda: e.caso_id ? "queda en el seguimiento de la alerta" : undefined, listo: "Resolver escalamiento" },
    escalar: { boton: "Escalar", titulo: "¿Qué necesita?", ayuda: "mínimo 10 caracteres", listo: `Escalar${pase.nivel ? ` a ${NIVELES[pase.nivel]}` : ""}` },
    fabrica: { boton: "Registrar respuesta de la fábrica", titulo: "¿Qué respondió la fábrica?", ayuda: "vuelve a Especialistas, a su nombre", listo: "Registrar respuesta" },
    numero: { boton: e.fabrica_caso ? "Cambiar número del caso" : "Agregar número del caso", titulo: `Número del caso con ${e.fabrica || "la fábrica"}`, listo: "Guardar" },
    devolver: { boton: "Pedir información", titulo: "¿Qué información falta?", ayuda: `se la pide a ${falta}; el escalamiento sigue en ${NIVELES[e.nivel]}`, listo: "Pedir información" },
    responder: { boton: "Responder", titulo: `Respuesta para ${e.atiende_nombre || NIVELES[e.nivel]}`, listo: "Enviar respuesta" },
    comentar: { boton: "Comentar", titulo: "Comentario", listo: "Agregar comentario" },
    reabrir: { boton: "Reabrir", titulo: e.cliente ? "¿Qué respondió el cliente?" : "¿Por qué se reabre?", ayuda: `vuelve a quedar pendiente en ${fabrica ? "Especialistas" : NIVELES[e.nivel]}`, listo: "Reabrir escalamiento" },
    enlazar: { boton: e.caso_id ? "Cambiar la alerta" : "Enlazar con su alerta", titulo: "Número de la alerta reportada", ayuda: "por ejemplo WX1234", listo: "Enlazar" },
    solicitud: { boton: e.tipo ? "Corregir tipo o cliente" : "Es otra solicitud", listo: "Guardar" },
  };
  const ofrecer = [
    e.gestiona && abierto && fabrica && "fabrica", e.gestiona && abierto && (e.caso_id || e.tipo) && "resolver", !fabrica && e.destinos.length > 0 && "escalar", e.gestiona && abierto && fabrica && "numero",
    e.gestiona && !fabrica && e.escala_id !== usuario.id && ["PENDIENTE", "EN_ATENCION"].includes(e.estado) && "devolver",
    e.estado === "DEVUELTO" && "responder", abierto && "comentar", !abierto && analista && "reabrir", (e.tipo ? abierto : !e.caso_id || (e.origen === "glpi" && puede("casos.revisar") && abierto)) && "enlazar",
    abierto && !e.caso_id && (!e.tipo || e.gestiona || e.creador_id === usuario.id) && "solicitud"].filter(Boolean);
  const a = que && ACCIONES[que];
  return (
    <Modal titulo={`${e.numero} · ${e.caso_numero || e.tipo || "sin alerta enlazada"}`} onCerrar={onCerrar} onPegar={ocupado ? undefined : pegar}
           pie={<button className="btn" onClick={onCerrar}>Cerrar</button>}>
      <p style={{ marginTop: 0 }}><b>{e.cliente ? e.cliente.codigo : e.tipo ? "Interna" : "Sin cliente"}</b> · {e.titulo}</p>
      <div className="acciones" style={{ marginBottom: 10 }}>
        <Nivel v={e.nivel} /><EstadoEscal v={e.estado} nivel={e.nivel} /><Crit v={e.prioridad} />
        {e.reaperturas > 0 && <span className="badge al-sin" title={`Última vez: ${fechaHora(e.reabierto_en)}`}>Reabierto{e.reaperturas > 1 ? ` ${e.reaperturas} veces` : ""}</span>}
        {e.atiende_nombre && <span className="tenue">{abierto ? "lo atiende" : "lo atendió"} {e.atiende_nombre}</span>}
        {!e.atiende_nombre && e.para_nombre && <span className="tenue">dirigido a {e.para_nombre}</span>}
        {e.caso_id && <Link className="btn chico" to={`/casos/${e.caso_id}`} onClick={onCerrar}>Abrir {e.caso_numero}</Link>}
        {e.glpi_ticket_id && (glpi.url_web ? <a className="btn chico" href={`${glpi.url_web}${e.glpi_ticket_id}`} target="_blank" rel="noreferrer">Ticket GLPI {e.glpi_ticket_id}</a> : <span className="tenue">Ticket GLPI {e.glpi_ticket_id}</span>)}
        {e.glpi_estado && <span className="tenue">{ESTADOS_GLPI[e.glpi_estado]}</span>}
      </div>
      <p className="tenue">Lo escaló {e.creador_nombre} el {fechaHora(e.creado_en)} · {fabrica ? `en la fábrica desde ${fechaHora(e.nivel_en)}` : e.tomado_en ? `en ${NIVELES[e.nivel]} lo tomaron en ${duracion(e.minutos_tomar)}` : `sin tomar en ${NIVELES[e.nivel]} hace ${duracion(e.minutos_tomar)}`}
        {e.resuelto_en && ` · resuelto en ${duracion(e.minutos_total)}`}</p>
      <Recorrido e={e} />
      {e.fabrica && <p style={{ margin: "0 0 10px" }}><b>Fábrica:</b> {e.fabrica} · {e.fabrica_caso ? `caso ${e.fabrica_caso}` : <span className="tenue">sin número de caso</span>}</p>}
      {abierto && !e.gestiona && e.estado !== "DEVUELTO" && <p className="tenue">Lo tiene {NIVELES[e.nivel]}. Usted puede comentar y adjuntar archivos.</p>}
      {e.estado === "DEVUELTO" && <div className="alerta aviso">Falta información: la debe entregar {falta} con «Responder».</div>}
      {e.sin_enlace && !e.caso_id && <div className="alerta aviso"><b>Falta enlazarlo:</b> {e.sin_enlace}. Escriba el número de la alerta o, si no viene de una, use «Es otra solicitud».</div>}
      {e.glpi_error && <div className="alerta error">GLPI: {e.glpi_error} <button className="btn chico" disabled={ocupado} onClick={() => hacer("glpi")}>Reintentar</button></div>}

      <div className="tabs">
        <button type="button" className={tab === "detalle" ? "activo" : ""} onClick={() => setTab("detalle")}>Escalamiento</button>
        {(e.caso_id || e.tipo) && e.cliente && analista && <button type="button" className={tab === "respuesta" ? "activo" : ""} onClick={() => { setMsg(null); setTab("respuesta"); }}>Respuesta al cliente</button>}
      </div>
      {msg && <div className="alerta ok">{msg}</div>}
      <MsgError e={error} />
      {tab === "respuesta" && e.cliente ? <Respuesta e={e} ocupado={ocupado} hacer={con} onError={setError} onMsg={setMsg} /> : <>
      <h3 className="esc-h">Qué se necesita</h3>
      <div className="pre esc-motivo">{e.motivo}</div>
      {e.solicitud && <><h3 className="esc-h">Lo que pidió el cliente</h3><div className="pre esc-motivo">{e.solicitud}</div></>}
      {e.conclusion && <><h3 className="esc-h">Conclusión</h3><div className="pre esc-motivo esc-fin">{e.conclusion}</div></>}
      <Archivos e={e} ocupado={ocupado} hacer={con} onError={setError} />
      <h3 className="esc-h">Conversación</h3>
      {e.notas.map((n) => (
        <div key={n.id} className={`seguimiento esc-nota-${n.tipo}`}>
          <div className="meta">{n.autor_nombre} · {fechaHora(n.creado_en)}{n.tipo === "escalado" ? ` · de ${nombreNivel(n.de)} a ${nombreNivel(n.a)}` : NOTAS[n.tipo] && ` · ${n.tipo === "reabierto" && !e.cliente ? "reabierto" : NOTAS[n.tipo]}`}{n.por_publicar && (e.cliente || e.glpi_ticket_id) && " · sin publicar en GLPI"}</div>
          <div className="pre">{n.texto}</div>
        </div>
      ))}
      {!que && (
        <div className="acciones" style={{ marginTop: 12 }}>
          {e.gestiona && e.estado === "PENDIENTE" && <button className="btn chico primario" disabled={ocupado} onClick={() => hacer("tomar")}>Tomar</button>}
          {ofrecer.map((k) => <button key={k} className={`btn chico ${(k === "resolver" && mio) || (k === "responder" && !e.gestiona) || k === "fabrica" || (k === "enlazar" && !e.caso_id) || k === "reabrir" ? "primario" : ""}`} disabled={ocupado} onClick={() => { setQue(k); setTexto(k === "numero" ? e.fabrica_caso || "" : ""); setPase(PASE); setSol({ tipo: e.tipo || "", cliente_id: String(e.cliente?.id || "") }); setError(null); }}>{ACCIONES[k].boton}</button>)}
          {e.gestiona && !fabrica && e.estado === "EN_ATENCION" && <button className="btn chico" disabled={ocupado} onClick={() => hacer("liberar")} title="Vuelve a quedar pendiente, por ejemplo al cambiar de turno">Liberar</button>}
        </div>
      )}
      {a && (
        <form className="grid" style={{ marginTop: 12 }} onSubmit={(ev) => { ev.preventDefault();
          hacer(que === "numero" ? "fabrica" : que, que === "solicitud" ? { tipo: sol.tipo, cliente_id: Number(sol.cliente_id) || null } : que === "enlazar" ? { numero: texto } : que === "numero" ? { caso: texto } : que === "escalar" ? { ...paseDatos(pase), motivo: texto } : { texto }); }}>
          {que === "escalar" && (m ? <Destino destinos={e.destinos} personas={m.personas} desde={e.nivel} valor={pase} onCambio={setPase} sugerido={e.creador_id} /> : <div className="vacio">Cargando…</div>)}
          {que === "solicitud" ? m && <DatosSolicitud tipos={m.tipos} valor={sol} onCambio={setSol} clienteFijo={!!e.glpi_ticket_id && !!e.cliente} /> : <Campo etiqueta={a.titulo} ayuda={a.ayuda}>
            {que === "enlazar" ? <input value={texto} autoFocus maxLength={30} onChange={(ev) => setTexto(ev.target.value)} placeholder="WX1234" />
              : que === "numero" ? <input value={texto} autoFocus maxLength={80} onChange={(ev) => setTexto(ev.target.value)} />
              : <textarea rows={4} value={texto} autoFocus={que !== "escalar"} maxLength={8000} onChange={(ev) => setTexto(ev.target.value)} />}
          </Campo>}
          <div className="acciones"><button className="btn primario chico" disabled={ocupado || (que === "solicitud" ? !solListo(sol) : texto.trim().length < (que === "escalar" ? 10 : que === "numero" ? 1 : 3)) || (que === "escalar" && !paseListo(pase))}>{ocupado ? "Guardando…" : a.listo}</button>
            <button type="button" className="btn chico" onClick={() => setQue(null)}>Cancelar</button></div>
        </form>
      )}
      {!abierto && !que && analista && <p className="tenue" style={{ margin: "8px 0 0" }}>{e.cliente ? "Con la conclusión puede preparar el correo en «Respuesta al cliente». Si el cliente vuelve a responder, use «Reabrir»." : "Si no quedó solucionado, use «Reabrir»."}</p>}
      </>}
    </Modal>
  );
}

/** Recuadro del caso: sus escalamientos y el botón para crear otro. */
export default function EscalamientosCaso({ caso, onCambio }) {
  const { puede } = useAuth();
  const [lista, setLista] = useState(null);
  const [nuevo, setNuevo] = useState(false);
  const [ver, setVer] = useState(null);
  const [falla, setFalla] = useState(null);   // un archivo que no se aceptó al escalar
  const [error, setError] = useState(null);
  const visible = puede("escalamientos.ver");
  const cargar = useCallback(() => { if (visible) api("/escalamientos", { params: { caso_id: caso.id, vista: "todos" } }).then((r) => setLista(r.items)).catch(setError); }, [caso.id, visible]);
  useEffect(cargar, [cargar]);
  if (!visible || (caso.anulado_en && !lista?.length)) return null;
  const abierto = lista?.find((e) => e.estado !== "RESUELTO");
  return (
    <div className="panel">
      <h2>Escalamientos</h2>
      <MsgError e={error} />
      {lista?.length === 0 && <p className="tenue" style={{ marginTop: 0 }}>Si necesita apoyo de otro nivel, escálela desde aquí: queda ligada a {caso.numero} y a {caso.cliente.codigo}.</p>}
      {lista?.map((e) => (
        <button key={e.id} type="button" className="esc-item" onClick={() => setVer(e.id)}>
          <span><b>{e.numero}</b> <Nivel v={e.nivel} /> <EstadoEscal v={e.estado} nivel={e.nivel} /> <Nuevo v={e.novedad} /></span>
          <small className="tenue">{e.creador_nombre} · {fechaHora(e.creado_en)}{e.atiende_nombre && ` · atiende ${e.atiende_nombre}`}</small>
        </button>
      ))}
      {!caso.anulado_en && lista && <button className={`btn chico ${lista.length ? "" : "primario"}`} onClick={() => setNuevo(true)}
        title={abierto ? `Ya hay uno abierto (${abierto.numero}): puede comentar en él` : undefined}>{lista.length ? "Escalar otra vez" : "Escalar"}</button>}
      {nuevo && <Escalar caso={caso} onCerrar={() => setNuevo(false)} onListo={(e, falla) => { setNuevo(false); cargar(); onCambio?.(`Escalado a ${NIVELES[e.nivel]}: ${e.numero}.`); setFalla(falla); setVer(e.id); }} />}
      {ver && <DetalleEscalamiento id={ver} falla={falla} onCerrar={() => { setVer(null); setFalla(null); }} onCambio={() => { cargar(); onCambio?.(null); }} />}
    </div>
  );
}
