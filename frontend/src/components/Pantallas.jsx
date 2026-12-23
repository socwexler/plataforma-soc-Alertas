import { useEffect, useState } from "react";
import { api } from "../api";
import { copiarTexto, fechaHora } from "../util";
import { Campo, Confirmar, Modal, MsgError } from "./Ui";

const VISTAS = { mapa: ["Mapa de amenazas", "globo con el país de cada caso"], operacion: ["Operación en vivo", "alertas por tratar, SLA y últimos casos"], pulso: ["Pulso de amenazas", "tácticas MITRE y alertas más repetidas"], ataques: ["Ataques y puertos", "origen, puerto y acción del firewall; firmas e IP externas que se repiten"] };
const NUEVA = { nombre: "", vistas: Object.keys(VISTAS), segundos: 25, visitas: false, alerta_critica: true, cliente_id: "", activa: true };
const enlaceDe = (e) => `${window.location.origin}/pantalla#${e}`;
const enUso = (p) => p.activa && p.ultimo_uso && Date.now() - new Date(p.ultimo_uso) < 3 * 60e3;

/** Televisores del SOC (Configuración → Pantallas del SOC). El enlace completo solo se ve al crearlo o al cambiarlo. */
export default function Pantallas() {
  const [lista, setLista] = useState(null);
  const [clientes, setClientes] = useState([]);
  const [f, setF] = useState(null);
  const [enlace, setEnlace] = useState(null);
  const [copiado, setCopiado] = useState(false);
  const [confirma, setConfirma] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const cargar = () => api("/pantallas").then(setLista).catch(setError);
  useEffect(() => { cargar(); api("/clientes").then(setClientes).catch(() => {}); }, []);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const vista = (v) => (e) => setF((x) => ({ ...x, vistas: e.target.checked ? [...x.vistas, v] : x.vistas.filter((y) => y !== v) }));
  const mostrar = (r) => { setCopiado(false); setEnlace(r); };
  const datosDe = (p) => ({ nombre: p.nombre, vistas: p.vistas, segundos: Number(p.segundos), visitas: p.visitas, alerta_critica: p.alerta_critica, cliente_id: p.cliente_id ? Number(p.cliente_id) : null, activa: p.activa });
  const guardar = async () => {
    setError(null); setOcupado(true);
    try {
      const r = await api(f.id ? `/pantallas/${f.id}` : "/pantallas", { metodo: f.id ? "PUT" : "POST", datos: datosDe(f) });
      setF(null); if (r.enlace) mostrar(r); cargar();
    } catch (e) { setError(e); }
    setOcupado(false);
  };
  const cambiar = async (p, x) => { setError(null); try { await api(`/pantallas/${p.id}`, { metodo: "PUT", datos: datosDe({ ...p, ...x }) }); cargar(); } catch (e) { setError(e); } };

  return (
    <div className="panel">
      <div className="cabecera" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Pantallas</h2>
        <button className="btn primario" onClick={() => { setError(null); setF(NUEVA); }}>+ Agregar pantalla</button></div>
      <MsgError e={!f && error} />
      <div className="tabla-scroll"><table className="tabla"><thead><tr><th>Pantalla</th><th>Vistas</th><th>Muestra</th><th>Última conexión</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>
        {(lista || []).map((p) => (
          <tr key={p.id} className={p.activa ? "" : "inactiva"}>
            <td><b>{p.nombre}</b><div className="tenue">{p.creada_por}</div></td>
            <td>{p.vistas.map((v) => VISTAS[v]?.[0] || v).join(", ")}{p.vistas.length > 1 && <div className="tenue">cambia cada {p.segundos} s</div>}</td>
            <td>{p.cliente || "Todos los clientes"}<div className="tenue">{p.visitas ? "modo visitas" : "modo SOC"}{p.alerta_critica ? "" : " · sin alerta crítica"}</div></td>
            <td>{p.ultimo_uso ? fechaHora(p.ultimo_uso) : "Sin uso"}</td>
            <td>{!p.activa ? "Deshabilitada" : enUso(p) ? "Conectada" : "Habilitada"}</td>
            <td><div className="acciones fila">
              <a className="btn chico" href={`/pantalla#ver=${p.id}`} target="_blank" rel="noreferrer">Ver</a>
              <button className="btn chico" onClick={() => { setError(null); setF({ ...p, cliente_id: p.cliente_id || "" }); }}>Editar</button>
              <button className="btn chico" onClick={() => cambiar(p, { visitas: !p.visitas })}>{p.visitas ? "Quitar modo visitas" : "Modo visitas"}</button>
              <button className="btn chico" onClick={() => setConfirma({ p, t: "enlace" })}>Nuevo enlace</button>
              <button className="btn chico" onClick={() => cambiar(p, { activa: !p.activa })}>{p.activa ? "Deshabilitar" : "Habilitar"}</button>
              <button className="btn chico peligro" onClick={() => setConfirma({ p, t: "eliminar" })}>Eliminar</button>
            </div></td>
          </tr>))}
        {lista && !lista.length && <tr><td colSpan={6} className="vacio">Sin pantallas. Agregue una por cada televisor.</td></tr>}
      </tbody></table></div>
      <p className="tenue" style={{ margin: "10px 0 0" }}>Los cambios llegan solos al televisor en unos 15 segundos. Con «Modo visitas» el servidor deja de enviar los nombres de los clientes, el SLA y los tiempos.</p>

      {f && (
        <Modal titulo={f.id ? `Editar ${f.nombre}` : "Agregar pantalla"} onCerrar={() => setF(null)} pie={<><button className="btn" onClick={() => setF(null)}>Cancelar</button><button className="btn primario" disabled={ocupado || !f.vistas.length || f.nombre.trim().length < 2} onClick={guardar}>{f.id ? "Guardar" : "Crear y ver el enlace"}</button></>}>
          <MsgError e={error} />
          <div className="grid g2">
            <Campo etiqueta="Nombre" ayuda="dónde está el televisor"><input value={f.nombre} onChange={set("nombre")} maxLength={80} /></Campo>
            <Campo etiqueta="Segundos por vista" ayuda="de 10 a 600"><input type="number" min={10} max={600} value={f.segundos} onChange={set("segundos")} /></Campo>
            <Campo etiqueta="Cliente"><select value={f.cliente_id} onChange={set("cliente_id")}><option value="">Todos</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select></Campo>
            <div>
              <label className="check"><input type="checkbox" checked={f.alerta_critica} onChange={set("alerta_critica")} /> Interrumpir con cada alerta crítica</label>
              <label className="check"><input type="checkbox" checked={f.visitas} onChange={set("visitas")} /> Modo visitas (sin nombres de clientes ni SLA)</label>
            </div>
          </div>
          <h3 style={{ margin: "14px 0 6px" }}>Vistas</h3>
          {Object.entries(VISTAS).map(([v, [t, d]]) => <label key={v} className="check"><input type="checkbox" checked={f.vistas.includes(v)} onChange={vista(v)} /><span>{t}<span className="ayuda"> · {d}</span></span></label>)}
        </Modal>
      )}
      {enlace && (
        <Modal titulo={`Enlace de ${enlace.nombre}`} onCerrar={() => setEnlace(null)} pie={<><button className="btn" onClick={async () => { await copiarTexto(enlaceDe(enlace.enlace)); setCopiado(true); }}>{copiado ? "Copiado" : "Copiar"}</button><button className="btn primario" onClick={() => setEnlace(null)}>Listo</button></>}>
          <div className="alerta aviso">Guárdelo ahora: no se vuelve a mostrar. Si se pierde, use «Nuevo enlace».</div>
          <p className="mono" style={{ overflowWrap: "anywhere", userSelect: "all" }}>{enlaceDe(enlace.enlace)}</p>
          <p className="tenue" style={{ margin: 0 }}>Ábralo en el navegador del televisor y presione F11. No pide usuario: quien tenga el enlace ve esta pantalla, y nada más de la plataforma.</p>
        </Modal>
      )}
      {confirma?.t === "enlace" && <Confirmar titulo={`Nuevo enlace para ${confirma.p.nombre}`} boton="Cambiar el enlace" peligro onCerrar={() => setConfirma(null)} onAceptar={async () => { const r = await api(`/pantallas/${confirma.p.id}/enlace`, { metodo: "POST" }); setConfirma(null); mostrar(r); cargar(); }}><p style={{ margin: 0 }}>El enlace actual deja de servir de inmediato y habrá que abrir el nuevo en el televisor.</p></Confirmar>}
      {confirma?.t === "eliminar" && <Confirmar titulo={`Eliminar ${confirma.p.nombre}`} boton="Eliminar" peligro onCerrar={() => setConfirma(null)} onAceptar={async () => { await api(`/pantallas/${confirma.p.id}`, { metodo: "DELETE" }); setConfirma(null); cargar(); }}><p style={{ margin: 0 }}>El televisor dejará de mostrarla. No se borra ningún caso.</p></Confirmar>}
    </div>
  );
}
