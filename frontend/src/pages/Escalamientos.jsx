import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Vacio } from "../components/Avatar";
import { DetalleEscalamiento, EstadoEscal, Nuevo } from "../components/Escalamiento";
import { Campo, Crit, MsgError, Paginador } from "../components/Ui";
import { duracion, fechaHora, infoGlpi, num } from "../util";

const VISTAS = { sin_leer: "Sin leer", abiertos: "Abiertos", devueltos: "Devueltos al N1", sin_enlazar: "Sin enlazar", resueltos: "Resueltos", todos: "Todos" };
const TAMANO = 50;
const Kpi = ({ etiqueta, valor, sub }) => <div className="kpi"><div className="etiqueta">{etiqueta}</div><div className="valor">{valor}</div>{sub && <div className="sub">{sub}</div>}</div>;

/** Bandeja de lo que los N1 pasan a los N2 sobre alertas ya reportadas. */
export default function Escalamientos() {
  const { puede } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState(() => ({ vista: VISTAS[sp.get("vista")] ? sp.get("vista") : "abiertos", cliente_id: sp.get("cliente_id") || "", q: sp.get("q") || "", mios: sp.get("mios") === "true" }));
  const entrada = useRef(!puede("casos.revisar") && !["vista", "ver", "q", "cliente_id"].some((x) => sp.get(x)));
  const [ver, setVer] = useState(Number(sp.get("ver")) || null);
  const [pagina, setPagina] = useState(1);
  const [d, setD] = useState(null);
  const [clientes, setClientes] = useState([]);
  const [glpi, setGlpi] = useState({});
  const [error, setError] = useState(null);
  const [nota, setNota] = useState(null);
  const [ocupado, setOcupado] = useState(null);

  const cargar = useCallback(() => api("/escalamientos", { params: { ...f, mios: f.mios || "", pagina, tamano: TAMANO } }).then((r) => {
    // al N1 que entra sin elegir vista se le muestra primero lo que hizo el N2 y no ha leído
    if (entrada.current && r.resumen.sin_leer > 0) { entrada.current = false; setF((x) => ({ ...x, vista: "sin_leer" })); return; }
    entrada.current = false; setD(r); setError(null);
  }).catch(setError), [f, pagina]);
  useEffect(() => { api("/clientes").then(setClientes).catch(() => {}); infoGlpi(api).then(setGlpi); }, []);
  useEffect(() => {
    setSp(Object.fromEntries(Object.entries({ ...f, ver }).filter(([k, v]) => v && !(k === "vista" && v === "abiertos"))), { replace: true });
  }, [f, ver, setSp]);
  useEffect(() => {
    cargar(); const t = setInterval(cargar, 30000);
    window.addEventListener("revision-cambio", cargar);    // p. ej. si se leyó desde el aviso en pantalla
    return () => { clearInterval(t); window.removeEventListener("revision-cambio", cargar); };
  }, [cargar]);

  const set = (k) => (e) => { setPagina(1); setF((x) => ({ ...x, [k]: k === "mios" ? e.target.checked : e.target.value })); };
  const buscar = async () => {
    setOcupado("buscar"); setError(null); setNota(null);
    try {
      const r = await api("/escalamientos/traer", { metodo: "POST" });
      setNota(r.nuevos ? `${r.nuevos} escalamiento(s) nuevo(s) de GLPI` : "No hay escalamientos nuevos en GLPI");
      await cargar(); window.dispatchEvent(new Event("revision-cambio"));
    } catch (e) { setError(e); }
    setOcupado(null);
  };
  const tomar = async (e) => {
    setOcupado(e.id); setError(null);
    try { await api(`/escalamientos/${e.id}/tomar`, { metodo: "POST" }); setVer(e.id); await cargar(); window.dispatchEvent(new Event("revision-cambio")); }
    catch (err) { setError(err); }
    setOcupado(null);
  };
  const k = d?.resumen, integ = d?.integracion;

  return (
    <>
      <div className="cabecera">
        <div><h1>Escalamientos a N2</h1><p>Lo que los N1 pasan al N2 sobre alertas ya reportadas. Es interno: el cliente no lo ve y no cuenta como otro caso.</p></div>
        <div className="acciones">
          {integ?.activo && <button className="btn" onClick={buscar} disabled={ocupado === "buscar"}>{ocupado === "buscar" ? "Buscando…" : "Buscar en GLPI"}</button>}
          <Link className="btn" to="/casos">Escalar desde un caso</Link>
        </div>
      </div>
      {integ?.error && <div className="alerta error">La última búsqueda en GLPI falló: {integ.error}</div>}
      {nota && <div className="alerta ok">{nota}</div>}
      <MsgError e={error} />
      {k && (
        <div className="kpis">
          <Kpi etiqueta="Pendientes" valor={num(k.pendientes)} sub="ningún N2 los ha tomado" />
          <Kpi etiqueta="En atención" valor={num(k.en_atencion)} sub="un N2 los está revisando" />
          <Kpi etiqueta="Devueltos al N1" valor={num(k.devueltos)} sub="falta información" />
          <Kpi etiqueta="Tiempo para tomarlos" valor={duracion(k.promedio_tomar)} sub="promedio de 30 días" />
          <Kpi etiqueta="Tiempo para resolverlos" valor={duracion(k.promedio_resolver)} sub="promedio de 30 días" />
        </div>
      )}
      <div className="panel">
        <div className="tabs">
          {Object.entries(VISTAS).filter(([v]) => v !== "sin_leer" || f.vista === v || k?.sin_leer > 0).map(([v, t]) => <button key={v} type="button" className={f.vista === v ? "activo" : ""} onClick={() => { setPagina(1); setF((x) => ({ ...x, vista: v })); }}>
            {t}{["sin_enlazar", "sin_leer"].includes(v) && k?.[v] > 0 ? ` (${k[v]})` : ""}</button>)}
        </div>
        <div className="filtros">
          <Campo etiqueta="Cliente"><select value={f.cliente_id} onChange={set("cliente_id")}><option value="">Todos</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select></Campo>
          <Campo etiqueta="Buscar"><input value={f.q} onChange={set("q")} placeholder="ESC, WX, ticket o alerta" /></Campo>
          <label className="check" style={{ alignSelf: "end", paddingBottom: 10 }}><input type="checkbox" checked={f.mios} onChange={set("mios")} /> Solo los míos</label>
        </div>
        {integ?.activo && <p className="tenue" style={{ margin: "-4px 0 12px" }}>También se traen los tickets de GLPI con «{integ.texto || "su categoría"}» y el número de la alerta en el título.
          {integ.ultima && ` Última búsqueda: ${fechaHora(integ.ultima)}, cada ${integ.minutos} min.`}</p>}
        {!d ? <div className="vacio">Cargando…</div> : !d.items.length ? (
          f.vista === "sin_leer" && !f.q && !f.cliente_id
            ? <Vacio pose="pulgar" titulo="No tiene nada sin leer">Aquí aparecen los escalamientos suyos que el N2 resolvió, devolvió o comentó y usted no ha abierto.</Vacio>
          : f.vista === "abiertos" && !f.q && !f.cliente_id && !f.mios
            ? <Vacio pose="pulgar" titulo="No hay escalamientos abiertos">Para crear uno, abra la alerta reportada y use «Escalar a N2».</Vacio>
            : <Vacio pose="senala" titulo="No hay escalamientos en esta vista">Pruebe con otra vista o con otros filtros.</Vacio>
        ) : (
          <div className="tabla-scroll">
            <table className="tabla">
              <thead><tr><th>Número</th><th>Alerta</th><th>Cliente</th><th>Asunto</th><th>Prioridad</th><th>Estado</th><th className="num">Tiempo</th><th>Lo escaló</th><th></th></tr></thead>
              <tbody>{d.items.map((e) => (
                <tr key={e.id} className={e.novedad ? "fila-nueva" : undefined}>
                  <td style={{ whiteSpace: "nowrap" }}><b>{e.numero}</b> <Nuevo v={e.novedad} />{e.glpi_ticket_id && <div className="tenue" style={{ fontSize: 12 }}>{glpi.url_web ? <a href={`${glpi.url_web}${e.glpi_ticket_id}`} target="_blank" rel="noreferrer">GLPI {e.glpi_ticket_id}</a> : `GLPI ${e.glpi_ticket_id}`}</div>}
                    {e.glpi_error && <div className="al-vencida" style={{ fontSize: 12 }} title={e.glpi_error}>falla de GLPI</div>}</td>
                  <td>{e.caso_id ? <Link to={`/casos/${e.caso_id}`}>{e.caso_numero}</Link> : <span className="badge al-sin" title={e.sin_enlace}>Sin enlazar</span>}</td>
                  <td>{e.cliente ? <span title={e.cliente.nombre}>{e.cliente.codigo}</span> : <span className="tenue">—</span>}</td>
                  <td style={{ minWidth: 220 }}><button type="button" className="enlace" onClick={() => setVer(e.id)}>{e.titulo}</button></td>
                  <td><Crit v={e.prioridad} /></td>
                  <td><EstadoEscal v={e.estado} />{e.reaperturas > 0 && <div className="tenue" style={{ fontSize: 12, marginTop: 3 }} title={fechaHora(e.reabierto_en)}>reabierto</div>}{e.atiende_nombre && <div className="tenue" style={{ fontSize: 12, marginTop: 3 }}>{e.atiende_nombre}</div>}</td>
                  <td className="num" title={e.resuelto_en ? "Hasta que se resolvió" : "Lleva abierto"}>{duracion(e.minutos_total)}</td>
                  <td>{e.creador_nombre}<div className="tenue" style={{ fontSize: 12 }}>{fechaHora(e.creado_en)}</div></td>
                  <td><div className="acciones" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
                    {puede("casos.revisar") && e.estado === "PENDIENTE" && <button className="btn chico primario" disabled={ocupado === e.id} onClick={() => tomar(e)}>Tomar</button>}
                    <button className="btn chico" onClick={() => setVer(e.id)}>Abrir</button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {d && d.total > TAMANO && <Paginador total={d.total} pagina={pagina} tamano={TAMANO} onCambio={setPagina} />}
      </div>
      {ver && <DetalleEscalamiento key={ver} id={ver} onCerrar={() => setVer(null)} onCambio={cargar} />}
    </>
  );
}
