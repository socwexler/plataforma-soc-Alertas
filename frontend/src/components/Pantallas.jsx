import { useEffect, useState } from "react";
import { api } from "../api";
import { copiarTexto, fechaHora } from "../util";
import { Campo, Confirmar, Modal, MsgError } from "./Ui";

const VISTAS = {
  mapa: ["Mapa de amenazas", "globo con el país de cada caso"],
  operacion: ["Operación en vivo", "alertas por tratar, SLA y últimos casos"],
  pulso: ["Pulso de amenazas", "tácticas MITRE y alertas más repetidas"],
  ataques: ["Ataques y puertos", "origen, puerto y acción del firewall; firmas e IP externas que se repiten"],
  portales: ["Portales web", "un hexágono por portal: en línea o caído, y disponibilidad de 30 días (Zabbix)"],
  noc: ["Infraestructura NOC", "un punto por equipo y sus problemas abiertos (Zabbix)"],
  clientes: ["Clientes", "burbujas por cantidad de casos, con el resumen de cada cliente"],
};
const nombreV = (v) => VISTAS[v]?.[0] || v;
/** Combinaciones para que cada televisor muestre algo distinto. */
const SUGERIDAS = [["Amenazas", ["mapa", "pulso"]], ["Operación", ["operacion", "clientes"]], ["Ataques", ["ataques"]], ["Disponibilidad", ["portales", "noc"]]];
const NUEVA = { nombre: "", vistas: ["mapa", "operacion"], segundos: 25, visitas: false, alerta_critica: true, cliente_id: "", activa: true };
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
  const alterna = (l, v) => (l.includes(v) ? l.filter((y) => y !== v) : [...l, v]);
  const sube = (v) => setF((x) => { const l = [...x.vistas], i = l.indexOf(v); [l[i - 1], l[i]] = [l[i], l[i - 1]]; return { ...x, vistas: l }; });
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
  const cambiar = async (p, x) => { setError(null); setOcupado(true); try { await api(`/pantallas/${p.id}`, { metodo: "PUT", datos: datosDe({ ...p, ...x }) }); await cargar(); } catch (e) { setError(e); } setOcupado(false); };

  return (
    <div className="panel">
      <div className="cabecera" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Pantallas</h2>
        <button className="btn primario" onClick={() => { setError(null); setF(NUEVA); }}>+ Agregar pantalla</button></div>
      <MsgError e={!f && error} />
      <div className="tabla-scroll"><table className="tabla"><thead><tr><th>Pantalla</th><th>Vistas</th><th>Muestra</th><th>Última conexión</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>
        {(lista || []).map((p) => (
          <tr key={p.id} className={p.activa ? "" : "inactiva"}>
            <td><b>{p.nombre}</b><div className="tenue">{p.creada_por}</div></td>
            <td><div className="vistas-pan" role="group" aria-label={`Vistas de ${p.nombre}`}>
              {[...p.vistas, ...Object.keys(VISTAS).filter((v) => !p.vistas.includes(v))].map((v) => { const si = p.vistas.includes(v), unica = si && p.vistas.length === 1; return (
                <button key={v} type="button" aria-pressed={si} disabled={unica || ocupado} title={unica ? "Debe quedar al menos una vista" : `${si ? "Quitar" : "Mostrar"}: ${VISTAS[v]?.[1] || v}`} onClick={() => cambiar(p, { vistas: alterna(p.vistas, v) })}>{si && p.vistas.length > 1 && <b>{p.vistas.indexOf(v) + 1}</b>}{nombreV(v)}</button>); })}
            </div>{p.vistas.length > 1 && <div className="tenue">cambia cada {p.segundos} s</div>}</td>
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
      <p className="tenue" style={{ margin: "10px 0 0" }}>Haga clic en una vista para mostrarla o quitarla de esa pantalla; el número es el orden en que rotan (se cambia en «Editar»). Los cambios llegan solos al televisor en unos 15 segundos. Con «Modo visitas» el servidor deja de enviar los nombres de los clientes, el SLA y los tiempos.</p>

      {f && (
        <Modal titulo={f.id ? `Editar ${f.nombre}` : "Agregar pantalla"} onCerrar={() => setF(null)} pie={<><button className="btn" onClick={() => setF(null)}>Cancelar</button><button className="btn primario" disabled={ocupado || !f.vistas.length || f.nombre.trim().length < 2} onClick={guardar}>{f.id ? "Guardar" : "Crear y ver el enlace"}</button></>}>
          <MsgError e={error} />
          {!f.id && <div className="vistas-pan" style={{ marginBottom: 14 }}><span className="tenue">Sugerencias:</span>{SUGERIDAS.map(([n, v]) => <button key={n} type="button" aria-pressed={f.vistas.join() === v.join()} title={v.map(nombreV).join(" y ")} onClick={() => setF((x) => ({ ...x, vistas: v, nombre: !x.nombre.trim() || SUGERIDAS.some(([s]) => s === x.nombre) ? n : x.nombre }))}>{n}</button>)}</div>}
          <div className="grid g2">
            <Campo etiqueta="Nombre" ayuda="dónde está el televisor"><input value={f.nombre} onChange={set("nombre")} maxLength={80} /></Campo>
            <Campo etiqueta="Segundos por vista" ayuda="de 10 a 600"><input type="number" min={10} max={600} value={f.segundos} onChange={set("segundos")} /></Campo>
            <Campo etiqueta="Cliente"><select value={f.cliente_id} onChange={set("cliente_id")}><option value="">Todos</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select></Campo>
            <div>
              <label className="check"><input type="checkbox" checked={f.alerta_critica} onChange={set("alerta_critica")} /> Interrumpir con cada alerta crítica</label>
              <label className="check"><input type="checkbox" checked={f.visitas} onChange={set("visitas")} /> Modo visitas (sin nombres de clientes ni SLA)</label>
            </div>
          </div>
          <h3 style={{ margin: "14px 0 6px" }}>Vistas <span className="ayuda" style={{ fontWeight: 400 }}>rotan en este orden</span></h3>
          {[...f.vistas, ...Object.keys(VISTAS).filter((v) => !f.vistas.includes(v))].map((v) => { const i = f.vistas.indexOf(v); return (
            <div key={v} className="vista-fila"><label className="check"><input type="checkbox" checked={i >= 0} onChange={() => setF((x) => ({ ...x, vistas: alterna(x.vistas, v) }))} /><span>{i >= 0 && `${i + 1}. `}{nombreV(v)}<span className="ayuda"> · {VISTAS[v]?.[1]}</span></span></label>
              {i > 0 && <button type="button" className="btn chico" aria-label={`Subir ${nombreV(v)}`} onClick={() => sube(v)}>Subir</button>}</div>); })}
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
