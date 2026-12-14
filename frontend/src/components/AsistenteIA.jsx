// Asistente de IA (Gemini): propone textos del informe y el análisis de un caso. Nada se guarda sin que el usuario lo use.
import { useEffect, useState } from "react";
import { api } from "../api";
import { fechaHora, num } from "../util";
import { MsgError } from "./Ui";

let estado = null;
/** { activo, modelo } del asistente (se consulta una vez). */
export function useIA() {
  const [e, setE] = useState(estado);
  useEffect(() => { if (!estado) api("/ia/estado").then((r) => { estado = r; setE(r); }).catch(() => {}); }, []);
  return e;
}

const OCULTOS = { CLIENTE: ["mención del cliente", "menciones del cliente"], IP: ["IP", "IP"], CORREO: ["correo", "correos"], URL: ["URL", "URL"],
  USUARIO: ["usuario", "usuarios"], EQUIPO: ["equipo", "equipos"], MAC: ["MAC", "MAC"], DOMINIO: ["dominio", "dominios"] };
const ocultosTexto = (o) => Object.entries(o || {}).map(([k, n]) => `${n} ${(OCULTOS[k] || [k, k])[n === 1 ? 0 : 1]}`).join(", ");

function Pie({ r }) {
  const o = ocultosTexto(r.ocultos);
  return <p className="tenue ia-pie">Propuesta de {r.modelo}. {o ? `Antes de enviar se ocultaron: ${o}.` : "No había datos reservados que ocultar."} Revísela antes de usarla.</p>;
}

/** Textos del informe: propone una redacción por cada texto; «Usar» lo pone en el editor (falta guardar). */
export function PropuestaInforme({ id, etiquetas, actuales, onUsar }) {
  const [r, setR] = useState(null);
  const [usados, setUsados] = useState([]);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const pedir = async () => {
    setOcupado(true); setError(null); setR(null); setUsados([]);
    try { setR(await api(`/ia/informes/${id}`, { metodo: "POST", datos: {} })); } catch (e) { setError(e); }
    setOcupado(false);
  };
  const usar = (claves) => {
    claves.forEach((k) => onUsar(k, r.textos[k]));
    setUsados((u) => [...new Set([...u, ...claves])]);
    api(`/ia/usos/${r.uso_id}/informe`, { metodo: "POST", datos: { claves } }).catch(() => {});
  };
  const pendientes = r ? Object.keys(r.textos).filter((k) => !usados.includes(k)) : [];
  return (
    <div className="ia-caja">
      <div className="acciones">
        <button type="button" className="btn chico ia-boton" disabled={ocupado} onClick={pedir}>{ocupado ? "La IA está redactando…" : r ? "Volver a proponer" : "✦ Mejorar con IA"}</button>
        {r && pendientes.length > 0 && <button type="button" className="btn chico" onClick={() => usar(pendientes)}>Usar todas ({pendientes.length})</button>}
        {r && <button type="button" className="btn chico fantasma" onClick={() => setR(null)}>Cerrar propuesta</button>}
      </div>
      <MsgError e={error} />
      {r && <>
        <Pie r={r} />
        {Object.entries(r.textos).map(([k, t]) => (
          <div key={k} className={`ia-propuesta${usados.includes(k) ? " usada" : ""}`}>
            <div className="ia-cab"><b>{etiquetas[k] || k}</b>
              {usados.includes(k) ? <span className="badge contrato-vigente">En el editor · falta guardar</span>
                : <button type="button" className="btn chico" onClick={() => usar([k])}>Usar este texto</button>}</div>
            {r.avisos[k] && <div className="alerta aviso">{r.avisos[k]}</div>}
            <div className="ia-texto">{t}</div>
            {actuales[k] && <details><summary className="tenue">Ver el texto actual</summary><div className="ia-texto tenue">{actuales[k]}</div></details>}
          </div>
        ))}
      </>}
    </div>
  );
}

const CAMPOS = [["criticidad", "Criticidad"], ["tactica_id", "Táctica"], ["tecnica", "Técnica"], ["analisis", "Análisis de seguridad"],
  ["resumen_ejecutivo", "Resumen ejecutivo"], ["acciones_recomendadas", "Acciones recomendadas"]];

/** Caso: propone criticidad, táctica, análisis, resumen y acciones con lo que ya tiene el formulario. */
export function SugerenciaCaso({ pedido, listo, tacticas, onUsar, onConsulta, usados }) {
  const [r, setR] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const pedir = async () => {
    setOcupado(true); setError(null);
    try { const x = await api("/ia/analisis", { metodo: "POST", datos: pedido() }); setR(x); onConsulta(x.uso_id); } catch (e) { setError(e); }
    setOcupado(false);
  };
  const valor = (k, v) => (k === "tactica_id" ? (tacticas.find((t) => t.id === v) ? `${tacticas.find((t) => t.id === v).nombre} (${v})` : "Sin táctica") : v);
  const usar = (ks) => ks.forEach((k) => onUsar(k, r.sugerencia[k]));
  const disponibles = r ? CAMPOS.filter(([k]) => r.sugerencia[k] && !usados.includes(k)).map(([k]) => k) : [];
  return (
    <div className="panel ia-caja">
      <div className="cabecera" style={{ marginBottom: 8 }}>
        <div><h2 style={{ margin: 0 }}>Asistente de IA</h2>
          <p className="tenue" style={{ margin: "4px 0 0" }}>Propone la criticidad, la táctica, el análisis y la comunicación con la alerta, el ticket, el log, la base de conocimiento y los casos anteriores del cliente. Usted decide qué usa.</p></div>
        <div className="acciones">
          <button type="button" className="btn ia-boton" disabled={ocupado || !listo} title={listo ? undefined : "Elija el cliente y la alerta"} onClick={pedir}>{ocupado ? "Analizando…" : r ? "Volver a sugerir" : "✦ Sugerir análisis"}</button>
          {disponibles.length > 0 && <button type="button" className="btn" onClick={() => usar(disponibles)}>Usar todo</button>}
        </div>
      </div>
      <MsgError e={error} />
      {r && <>
        <Pie r={r} />
        <div className="ia-meta"><span className={`badge ${r.sugerencia.confianza === "Alta" ? "contrato-vigente" : "contrato-por_vencer"}`}>Confianza {r.sugerencia.confianza?.toLowerCase() || "sin dato"}</span>
          {r.sugerencia.justificacion && <span>{r.sugerencia.justificacion}</span>}</div>
        {r.sugerencia.datos_faltantes && <div className="alerta aviso"><b>Por verificar antes de enviar:</b> {r.sugerencia.datos_faltantes}</div>}
        {CAMPOS.map(([k, et]) => r.sugerencia[k] || k === "tactica_id" ? (
          <div key={k} className={`ia-propuesta${usados.includes(k) ? " usada" : ""}`}>
            <div className="ia-cab"><b>{et}</b>
              {usados.includes(k) ? <span className="badge contrato-vigente">En el formulario</span>
                : <button type="button" className="btn chico" onClick={() => usar([k])}>Usar</button>}</div>
            <div className="ia-texto">{valor(k, r.sugerencia[k])}</div>
          </div>) : null)}
      </>}
    </div>
  );
}

/** Configuración → Asistente de IA: uso y aciertos. */
export function MedicionIA() {
  const [dias, setDias] = useState(30);
  const [m, setM] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api("/ia/medicion", { params: { dias } }).then(setM).catch(setError); }, [dias]);
  const pc = (a, b) => (b ? `${Math.round((a / b) * 100)} %` : "—");
  const sim = (v) => (v == null ? "—" : `${Math.round(v * 100)} %`);
  const K = ({ t, v, sub }) => <div className="kpi"><div className="etiqueta">{t}</div><div className="valor">{v}</div>{sub && <div className="sub">{sub}</div>}</div>;
  return (
    <div className="panel">
      <div className="cabecera" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Uso y aciertos</h2>
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))} style={{ maxWidth: 160 }}>{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Últimos {d} días</option>)}</select></div>
      <MsgError e={error} />
      {m && <>
        <div className="kpis">
          <K t="Consultas" v={num(m.consultas)} sub={m.errores ? `${num(m.errores)} con error` : "sin errores"} />
          <K t="Tokens" v={num(m.tokens_entrada + m.tokens_salida)} sub={`${num(m.tokens_entrada)} enviados · ${num(m.tokens_salida)} recibidos`} />
          <K t="Tiempo promedio" v={m.ms_promedio ? `${(m.ms_promedio / 1000).toFixed(1).replace(".", ",")} s` : "—"} />
          <K t="Textos del informe usados" v={pc(m.informes.textos_usados, m.informes.textos_propuestos)} sub={`${num(m.informes.textos_usados)} de ${num(m.informes.textos_propuestos)} propuestos`} />
        </div>
        <table className="tabla"><tbody>
          <tr><td>Casos con sugerencia y guardados</td><td>{num(m.casos.con_caso)} de {num(m.casos.consultas)} consultas · usaron algo en {num(m.casos.usaron_algo)}</td></tr>
          <tr><td>La criticidad guardada coincide con la sugerida</td><td>{pc(m.casos.criticidad_igual, m.casos.con_caso)}</td></tr>
          <tr><td>La táctica guardada coincide con la sugerida</td><td>{pc(m.casos.tactica_igual, m.casos.con_caso)}</td></tr>
          <tr><td>Parecido del texto guardado con el sugerido</td><td>análisis {sim(m.casos.similitud.analisis)} · resumen {sim(m.casos.similitud.resumen_ejecutivo)} · acciones {sim(m.casos.similitud.acciones_recomendadas)}</td></tr>
        </tbody></table>
        <p className="tenue">Un parecido alto con la sugerencia indica que el analista la usó casi sin cambios; uno bajo, que la corrigió o no la usó.</p>
        <div className="tabla-scroll"><table className="tabla"><thead><tr><th>Fecha</th><th>Usuario</th><th>Para</th><th>Cliente</th><th>Resultado</th><th>Datos ocultos</th></tr></thead><tbody>
          {m.ultimas.map((u, i) => <tr key={i}><td style={{ whiteSpace: "nowrap" }}>{fechaHora(u.fecha)}</td><td>{u.usuario}</td><td>{u.tipo === "INFORME" ? "Informe" : "Caso"}</td><td>{u.cliente}</td>
            <td>{u.ok ? `${(u.ms / 1000).toFixed(1).replace(".", ",")} s${u.tokens ? ` · ${num(u.tokens)} tokens` : ""}${u.usado ? " · usada" : ""}` : <span className="badge crit-Alta" title={u.error}>Error</span>}</td>
            <td className="tenue">{ocultosTexto(u.ocultos) || "—"}</td></tr>)}
          {!m.ultimas.length && <tr><td colSpan={6} className="vacio">Sin consultas en el periodo.</td></tr>}
        </tbody></table></div>
      </>}
    </div>
  );
}
