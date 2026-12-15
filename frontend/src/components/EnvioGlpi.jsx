import { useEffect, useState } from "react";
import { api } from "../api";
import { Campo, Modal, MsgError } from "./Ui";
import { duracion, ESTADOS, fechaHora, num } from "../util";

const CANTIDADES = [["5", "Solo 5 (para probar)"], ["100", "100"], ["1000", "1.000"], ["", "Todos"]];

/** Crea en GLPI el ticket de los casos que no lo tienen. Solo el administrador (glpi_masivo.py). */
export default function EnvioGlpi({ clientes, onCerrar, onCambio }) {
  const [f, setF] = useState({ cliente_id: "", desde: "", hasta: "", limite: "5", notificar: false });
  const [r, setR] = useState(null);
  const [t, setT] = useState(null);          // avance del envío
  const [acepto, setAcepto] = useState(false);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const alcance = { cliente_id: f.cliente_id, desde: f.desde, hasta: f.hasta };
  const activo = !!t?.activo;

  useEffect(() => {      // qué se enviaría; también al terminar un envío
    let vigente = true;
    api("/glpi/masivo", { params: alcance }).then((x) => { if (vigente) { setR(x); setT(x.tarea); setError(null); } }).catch((e) => vigente && setError(e));
    return () => { vigente = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.cliente_id, f.desde, f.hasta, activo]);

  useEffect(() => {
    if (!activo) return undefined;
    const i = setInterval(() => api("/glpi/masivo/estado").then((x) => { setT(x); if (!x.activo) onCambio(); }).catch(setError), 2000);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activo]);

  const set = (k) => (e) => { setAcepto(false); setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value })); };
  const enviar = async () => {
    setOcupado(true); setError(null);
    try {
      setT(await api("/glpi/masivo", { metodo: "POST", datos: {
        cliente_id: f.cliente_id ? Number(f.cliente_id) : null, desde: f.desde || null, hasta: f.hasta || null,
        limite: f.limite ? Number(f.limite) : null, notificar: f.notificar } }));
      setAcepto(false);
    } catch (e) { setError(e); } finally { setOcupado(false); }
  };
  const detener = () => api("/glpi/masivo/detener", { metodo: "POST" }).then(setT).catch(setError);

  const cantidad = r ? Math.min(r.pendientes, f.limite ? Number(f.limite) : Infinity) : 0;
  const hechos = t?.total ? t.creados + t.errores + t.omitidos : 0;
  const falta = activo && hechos >= 5 ? Math.ceil(((Date.now() - new Date(t.inicio)) / hechos) * (t.total - hechos) / 60000) : null;

  return (
    <Modal titulo="Enviar casos a GLPI" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cerrar</button>
      {activo
        ? <button className="btn peligro" onClick={detener}>Detener el envío</button>
        : <button className="btn primario" disabled={ocupado || !acepto || !cantidad || !r?.glpi_activo} onClick={enviar}>
            {cantidad ? `Crear ${num(cantidad)} ${cantidad === 1 ? "ticket" : "tickets"}` : "Crear tickets"}</button>}
    </>}>
      <MsgError e={error} />
      {r && !r.glpi_activo && <div className="alerta aviso">GLPI no está configurado (Configuración → GLPI).</div>}

      {t?.total > 0 && (
        <div className="envio-glpi">
          <b>{activo ? `Enviando: ${num(hechos)} de ${num(t.total)}` : `${t.resultado} · ${fechaHora(t.fin)}`}</b>
          <div className="pista"><div className="relleno" style={{ width: `${(hechos / t.total) * 100}%` }} /></div>
          <span className="tenue">{num(t.creados)} tickets creados{t.con_novedad > 0 && ` (${num(t.con_novedad)} con un paso por revisar)`} · {num(t.errores)} con error
            {t.omitidos > 0 && ` · ${num(t.omitidos)} omitidos`}{falta !== null && ` · faltan unos ${duracion(falta)}`} · lo inició {t.por}</span>
          {activo && <p className="tenue">Puede cerrar esta ventana: el envío sigue en el servidor.</p>}
          {t.fallas?.length > 0 && (
            <details><summary>Últimas fallas ({t.fallas.length})</summary>
              <ul>{t.fallas.map((x) => <li key={x.caso + x.error}><b>{x.caso}</b>: {x.error}</li>)}</ul></details>)}
        </div>)}

      {!activo && r && (
        <>
          <p>Crea un ticket en GLPI por cada caso vigente que aún no lo tiene, en la entidad de su cliente y con la fecha del caso.</p>
          <div className="envio-glpi-filtros">
            <Campo etiqueta="Cliente">
              <select value={f.cliente_id} onChange={set("cliente_id")}><option value="">Todos</option>
                {clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select></Campo>
            <Campo etiqueta="Cantidad">
              <select value={f.limite} onChange={set("limite")}>{CANTIDADES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></Campo>
            <Campo etiqueta="Desde"><input type="date" value={f.desde} onChange={set("desde")} /></Campo>
            <Campo etiqueta="Hasta"><input type="date" value={f.hasta} onChange={set("hasta")} /></Campo>
          </div>
          <p><b>{num(r.pendientes)} casos sin ticket</b>{r.pendientes > 0 && `: ${Object.entries(r.por_estado).map(([k, v]) => `${num(v)} ${(ESTADOS[k] || k).toLowerCase()}`).join(", ")}`}.</p>
          {r.sin_entidad.length > 0 && <div className="alerta aviso">No se envían, porque el cliente no tiene entidad de GLPI: {r.sin_entidad.map((x) => `${x.codigo} (${num(x.casos)})`).join(", ")}.</div>}
          <label className="check"><input type="checkbox" checked={f.notificar} onChange={set("notificar")} />
            <span>Permitir que GLPI mande sus correos <span className="tenue">· un correo por cada ticket, según las notificaciones de GLPI</span></span></label>
          <label className="check"><input type="checkbox" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
            <span>Entiendo que los tickets no se pueden borrar desde la plataforma</span></label>
        </>)}
    </Modal>
  );
}
