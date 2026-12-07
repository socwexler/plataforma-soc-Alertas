import { useEffect, useState } from "react";
import { api, token } from "../api";
import { MsgError } from "./Ui";
import { fechaHora } from "../util";

const MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const nombreMes = (m) => { const [a, n] = m.split("-"); return `${MES[Number(n) - 1]} ${a}`; };

async function descargar(m) {
  const r = await fetch(`/api/bitacora/${m.mes}.xlsx`, { headers: { Authorization: `Bearer ${token.get()}` } });
  if (!r.ok) throw new Error(`No se pudo descargar ${m.archivo}`);
  const url = URL.createObjectURL(await r.blob());
  const l = document.createElement("a"); l.href = url; l.download = m.archivo; l.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Bitácora Excel de respaldo: un archivo por mes que la plataforma mantiene al día en SharePoint (bitacora.py). */
export default function BitacoraRespaldo({ version }) {
  const [e, setE] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { api("/bitacora").then(setE).catch(setError); }, [version]);
  if (!e) return <MsgError e={error} />;
  const enviar = async () => {
    setOcupado(true); setError(null); setMsg(null);
    try {
      const r = await api("/bitacora/respaldar", { metodo: "POST" });
      setE(r.estado);
      if (r.errores.length) setError(new Error(`Enviados: ${r.enviados.length}. ${r.errores.join("; ")}`));
      else setMsg(`Se enviaron ${r.enviados.length} archivo(s) a SharePoint.`);
    } catch (x) { setError(x); }
    setOcupado(false);
  };
  const bajar = async (m) => { setError(null); try { await descargar(m); } catch (x) { setError(x); } };
  return (
    <div className="panel">
      <div className="cabecera" style={{ marginBottom: 6 }}>
        <div>
          <h2 style={{ margin: 0 }}>Bitácora de respaldo (Excel)</h2>
          <p className="tenue" style={{ marginTop: 4 }}>
            Un Excel por mes con el formato de la bitácora del SOC (hojas BITACORA, BITACORA NOC y ANULADOS), que se mantiene al día:
            cada {e.minutos || "—"} minutos se envían a SharePoint los meses que cambiaron (casos nuevos, editados, con otro estado, comentados o anulados).
            Reemplaza el archivo del mes (SharePoint guarda la versión anterior) y nunca borra. Se puede volver a importar con «Importar bitácora».
          </p>
        </div>
        {e.activo && <button className="btn primario" disabled={ocupado} onClick={enviar}>{ocupado ? "Enviando…" : "Enviar ahora"}</button>}
      </div>
      {!e.sharepoint && <div className="alerta aviso">SharePoint no está activado: el respaldo no se envía. Mientras tanto puede descargar cada mes.</div>}
      {e.sharepoint && !e.minutos && <div className="alerta aviso">El respaldo está apagado («revisar cada» en 0 minutos).</div>}
      {e.activo && <p className="tenue">Carpeta: <span className="mono">{e.carpeta}</span>{e.ultima && <> · última revisión: {fechaHora(e.ultima)}</>}</p>}
      {e.activo && e.error && <div className="alerta aviso">Último intento: {e.error}</div>}
      {msg && <div className="alerta ok">{msg}</div>}
      <MsgError e={error} />
      {e.meses.length === 0 ? <p className="tenue">Todavía no hay casos.</p> : (
        <div className="tabla-scroll"><table className="tabla">
          <thead><tr><th>Mes</th><th>Casos</th><th>En SharePoint</th><th>Estado</th><th></th></tr></thead>
          <tbody>{e.meses.map((m) => (
            <tr key={m.mes}>
              <td style={{ textTransform: "capitalize" }}>{nombreMes(m.mes)}</td>
              <td>{m.casos}</td>
              <td className="mono" style={{ overflowWrap: "anywhere" }}>{m.ruta || m.archivo}</td>
              <td>{m.error
                ? <><span className="badge crit-Alta">No se envió</span><div className="tenue" style={{ fontSize: 12 }}>{m.error}</div></>
                : m.enviado_en ? <><span className="badge est-CON_RETRO">Enviado</span><div className="tenue" style={{ fontSize: 12 }}>{fechaHora(m.enviado_en)}</div></>
                  : <span className="badge etq">{e.activo ? "Pendiente" : "Sin enviar"}</span>}</td>
              <td style={{ textAlign: "right" }}><button className="btn chico" onClick={() => bajar(m)}>Descargar</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}
