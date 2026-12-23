import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { fechaHora, MOTIVOS_CALIDAD, NIVELES_CALIDAD } from "../util";
import { Campo, Confirmar, MsgError, Revision } from "./Ui";

export const Nivel = ({ v }) => <span className={`badge cal-${v}`} title={NIVELES_CALIDAD[v]?.ayuda}>{NIVELES_CALIDAD[v]?.nombre || v}</span>;

/** Revisión del caso de un N1 y su evaluación de calidad. La evaluación solo llega a los revisores y al analista dueño. */
export default function Evaluacion({ caso: c, onCambio }) {
  const { usuario, puede } = useAuth();
  const propio = c.analista?.id === usuario.id;
  const puedeEvaluar = puede("casos.revisar") && !c.anulado_en && c.evaluable && !propio;
  const importado = c.origen === "migracion";
  // por qué no hay opciones, para que el revisor no las busque
  const motivoNo = !puede("casos.revisar") || puedeEvaluar || c.revision || c.anulado_en ? null
    : propio ? "No se evalúa: es un caso suyo. La evaluación es para los casos que reportan los analistas N1."
      : `No se evalúa: ${c.analista ? `lo registró ${c.analista.nombre}, que no es analista N1` : "no tiene un analista asignado"}.`;
  const [lista, setLista] = useState([]);
  const [nivel, setNivel] = useState("");
  const [motivo, setMotivo] = useState("");
  const [texto, setTexto] = useState("");
  const [devolver, setDevolver] = useState(false);
  const [cambiar, setCambiar] = useState(false);
  const [quitar, setQuitar] = useState(null);
  const [porque, setPorque] = useState("");
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(() => api(`/casos/${c.id}/evaluaciones`).then((r) => {
    setLista(r);
    if (propio && r.length) window.dispatchEvent(new Event("revision-cambio"));   // quedan como vistas: baja el contador del menú
  }).catch(setError), [c.id, propio]);
  useEffect(() => { cargar(); }, [cargar, c.revision, c.revisado_en]);

  const observa = nivel && nivel !== "CONFORME";
  const listo = nivel && (!observa || (motivo && texto.trim().length >= 5));
  const limpiar = () => { setNivel(""); setMotivo(""); setTexto(""); setDevolver(false); setCambiar(false); setError(null); };
  const guardar = async () => {
    setOcupado(true); setError(null);
    try {
      const x = await api(`/casos/${c.id}/revision`, { metodo: "POST", datos: {
        resultado: observa && devolver ? "OBSERVADO" : "REVISADO", evaluacion: nivel, motivo: observa ? motivo : null, observacion: texto } });
      limpiar();
      onCambio(x, x.revision === "OBSERVADO" ? "Evaluación guardada y caso devuelto al analista." : "Evaluación guardada.");
    } catch (e) { setError(e); }
    setOcupado(false);
  };
  const retirar = async () => {
    await api(`/calidad/evaluaciones/${quitar.id}/retirar`, { metodo: "POST", datos: { motivo: porque } });
    setQuitar(null); setPorque("");
    onCambio(await api(`/casos/${c.id}`), "Evaluación retirada: ya no cuenta en los resultados.");
    cargar();
  };

  if (!c.revision && !lista.length && !puedeEvaluar && !motivoNo) return null;
  const abierto = puedeEvaluar && (c.revision === "PENDIENTE" || cambiar);
  return (
    <div className="panel">
      <h2>Revisión y calidad</h2>
      {motivoNo && <p className="tenue" style={{ margin: 0 }}>{motivoNo}</p>}
      {puedeEvaluar && !c.revision && !cambiar && <p className="tenue" style={{ marginTop: 0 }}>Caso importado de la bitácora: evaluarlo es opcional.</p>}
      {c.revision && <p style={{ marginTop: 0 }}><Revision v={c.revision} />
        {c.revisado_por && <span className="tenue"> · {c.revisado_por}, {fechaHora(c.revisado_en)}</span>}</p>}
      {c.revision === "OBSERVADO" && propio && (
        <div className="alerta aviso">Este caso fue devuelto. Corríjalo según el comentario; al guardarlo vuelve a quedar por revisar.</div>
      )}
      {lista.map((e) => (
        <div key={e.id} className={`evaluacion cal-borde-${e.nivel} ${e.retirada_en ? "retirada" : ""}`}>
          <div className="acciones" style={{ gap: 6 }}><Nivel v={e.nivel} />{e.motivo && <b>{MOTIVOS_CALIDAD[e.motivo]}</b>}{e.devuelto && <span className="tenue">· devuelto para corregir</span>}</div>
          {e.comentario && <div className="pre">{e.comentario}</div>}
          <div className="tenue meta">{e.evaluador_nombre} · {fechaHora(e.creado_en)}
            {!propio && !e.retirada_en && e.nivel !== "CONFORME" && (e.vista_en ? ` · vista por el analista el ${fechaHora(e.vista_en)}` : " · el analista no la ha visto")}
            {!propio && !e.retirada_en && (e.evaluador_id === usuario.id || puede("usuarios.admin")) && <> · <button className="enlace" onClick={() => setQuitar(e)}>Retirar</button></>}
          </div>
          {e.retirada_en && <div className="tenue meta">No cuenta: {e.retirada_motivo} ({e.retirada_por}, {fechaHora(e.retirada_en)})</div>}
        </div>
      ))}
      <MsgError e={error} />
      {puedeEvaluar && !abierto && <button className={`btn chico ${lista.some((e) => !e.retirada_en) ? "" : "primario"}`} onClick={() => setCambiar(true)}>{lista.some((e) => !e.retirada_en) ? "Cambiar evaluación" : "Evaluar"}</button>}
      {abierto && (
        <div className="grid">
          <div className="niveles" role="radiogroup" aria-label="Evaluación">
            {Object.entries(NIVELES_CALIDAD).map(([k, v]) => (
              <label key={k} className={`nivel cal-borde-${k} ${nivel === k ? "elegido" : ""}`}>
                <input type="radio" name="nivel" value={k} checked={nivel === k} onChange={() => setNivel(k)} />
                <span><b>{v.nombre}</b><small>{v.ayuda}</small></span>
              </label>
            ))}
          </div>
          {observa && (
            <Campo etiqueta="Motivo">
              <select value={motivo} onChange={(e) => setMotivo(e.target.value)}>
                <option value="">Elija…</option>{Object.entries(MOTIVOS_CALIDAD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Campo>
          )}
          {nivel && <Campo etiqueta="Comentario" ayuda={observa ? "obligatorio" : "opcional"}>
            <textarea rows={3} maxLength={3000} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={observa ? "Qué encontró y qué debe hacer el analista" : "Opcional"} />
          </Campo>}
          {observa && <label className="check"><input type="checkbox" checked={devolver} onChange={(e) => setDevolver(e.target.checked)} /> Devolver el caso para que lo corrija</label>}
          {cambiar && lista.some((e) => !e.retirada_en) && <p className="tenue" style={{ margin: 0, fontSize: 13 }}>Reemplaza la evaluación actual.</p>}
          <p className="tenue" style={{ margin: 0, fontSize: 13 }}>Solo la ven el analista del caso y los revisores. Nunca va al cliente.</p>
          <div className="acciones">
            <button className="btn primario chico" disabled={ocupado || !listo} onClick={guardar}>Guardar evaluación</button>
            {(cambiar || nivel) && <button className="btn chico" onClick={limpiar}>Cancelar</button>}
          </div>
        </div>
      )}
      {quitar && (
        <Confirmar titulo="Retirar evaluación" boton="Retirar" peligro listo={porque.trim().length >= 10} onAceptar={retirar} onCerrar={() => { setQuitar(null); setPorque(""); }}>
          <p>Deja de contar en los resultados de {c.analista?.nombre}. Queda registrado quién la retiró y por qué. {importado ? "El caso se puede volver a evaluar." : "Si es la evaluación actual, el caso vuelve a quedar por revisar."}</p>
          <Campo etiqueta="Motivo" ayuda="mínimo 10 caracteres"><textarea rows={2} maxLength={500} value={porque} onChange={(e) => setPorque(e.target.value)} /></Campo>
        </Confirmar>
      )}
    </div>
  );
}
