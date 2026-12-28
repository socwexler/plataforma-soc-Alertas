import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Vacio } from "../components/Avatar";
import { DetalleEscalamiento, Escalar, EstadoEscal, Nivel, Nuevo } from "../components/Escalamiento";
import { Campo, Crit, MsgError, Paginador } from "../components/Ui";
import { duracion, fechaHora, infoGlpi, NIVEL_QUE, NIVELES, nombreNivel, num } from "../util";

const VISTAS = { bandeja: "Mi bandeja", sin_leer: "Sin leer", abiertos: "Abiertos", devueltos: "Falta información", sin_enlazar: "Sin enlazar", resueltos: "Resueltos", todos: "Todos" };
const TAMANO = 50;
const lista = (l) => l.map((n) => NIVELES[n]).join(", ");

/** Lo abierto en cada nivel y a cuáles escala (la matriz). Al hacer clic se filtra la lista. */
function Matriz({ porNivel, reglas, mio, elegido, onElegir }) {
  return (
    <div className="esc-niveles">
      {Object.keys(NIVELES).map((n) => {
        const x = porNivel[n], total = x.PENDIENTE + x.EN_ATENCION + x.DEVUELTO;
        return (
          <button key={n} type="button" className={`nv-${n}`} aria-pressed={elegido === n} onClick={() => onElegir(elegido === n ? "" : n)}
                  title={elegido === n ? "Quitar el filtro" : `Ver solo lo que tiene ${NIVELES[n]}`}>
            <span className="cab"><b>{NIVELES[n]}</b>{mio === n && <em>su nivel</em>}</span>
            <small>{NIVEL_QUE[n]}</small>
            <span className="cuanto"><strong>{num(total)}</strong> {total === 1 ? "abierto" : "abiertos"}{x.PENDIENTE > 0 && <i> · {num(x.PENDIENTE)} sin tomar</i>}</span>
            {reglas && <small className="regla">{n === "FABRICA" ? "Solo recibe de Especialistas" : <>Escala a: {lista(reglas[n].filter((r) => r !== n))}{reglas[n].includes(n) && " y otros especialistas"}</>}</small>}
          </button>
        );
      })}
    </div>
  );
}

/** Bandeja de lo que un nivel pasa a otro sobre alertas ya reportadas. */
export default function Escalamientos() {
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState(() => ({ vista: VISTAS[sp.get("vista")] ? sp.get("vista") : "abiertos", nivel: NIVELES[sp.get("nivel")] ? sp.get("nivel") : "", clase: ["alerta", "solicitud"].includes(sp.get("clase")) ? sp.get("clase") : "", cliente_id: sp.get("cliente_id") || "", q: sp.get("q") || "", mios: sp.get("mios") === "true" }));
  const entrada = useRef(!["vista", "ver", "q", "cliente_id", "nivel", "clase"].some((x) => sp.get(x)));
  const [reglas, setReglas] = useState(null);
  const [ver, setVer] = useState(Number(sp.get("ver")) || null);
  const [nuevo, setNuevo] = useState(false);
  const [falla, setFalla] = useState(null);   // un archivo que no se aceptó al escalar
  const [pagina, setPagina] = useState(1);
  const [d, setD] = useState(null);
  const [clientes, setClientes] = useState([]);
  const [glpi, setGlpi] = useState({});
  const [error, setError] = useState(null);
  const [nota, setNota] = useState(null);
  const [ocupado, setOcupado] = useState(null);

  const cargar = useCallback(() => api("/escalamientos", { params: { ...f, mios: f.mios || "", pagina, tamano: TAMANO } }).then((r) => {
    // al entrar sin elegir vista: el N1 ve primero lo que no ha leído; los demás niveles, lo que les toca
    const s = r.resumen, vista = !entrada.current || !r.nivel ? null : r.nivel !== "N1" || (s.bandeja > 0 && !s.sin_leer) ? "bandeja" : s.sin_leer > 0 ? "sin_leer" : null;
    entrada.current = false;
    if (vista) { setF((x) => ({ ...x, vista })); return; }
    setD(r); setError(null);
  }).catch(setError), [f, pagina]);
  useEffect(() => { api("/clientes").then(setClientes).catch(() => {}); infoGlpi(api).then(setGlpi); api("/escalamientos/destinos").then((r) => setReglas(r.reglas)).catch(() => {}); }, []);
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
        <div><h1>Escalamientos</h1><p>Lo que un nivel pasa a otro: alertas ya reportadas y otras solicitudes. Es interno: el cliente no lo ve y no cuenta como otro caso.</p></div>
        <div className="acciones">
          {integ?.activo && <button className="btn" onClick={buscar} disabled={ocupado === "buscar"}>{ocupado === "buscar" ? "Buscando…" : "Buscar en GLPI"}</button>}
          <Link className="btn" to="/casos">Escalar una alerta</Link>
          <button className="btn primario" onClick={() => setNuevo(true)}>Escalar una solicitud</button>
        </div>
      </div>
      {integ?.error && <div className="alerta error">La última búsqueda en GLPI falló: {integ.error}</div>}
      {nota && <div className="alerta ok">{nota}</div>}
      <MsgError e={error} />
      {k && (
        <>
          <Matriz porNivel={k.por_nivel} reglas={reglas} mio={d.nivel} elegido={f.nivel} onElegir={(nivel) => { setPagina(1); setF((x) => ({ ...x, nivel, vista: nivel && ["bandeja", "sin_leer"].includes(x.vista) ? "abiertos" : x.vista })); }} />
          <p className="tenue esc-tiempos">Promedio de 30 días: <b>{duracion(k.promedio_tomar)}</b> para tomarlos y <b>{duracion(k.promedio_resolver)}</b> para resolverlos.</p>
        </>
      )}
      <div className="panel">
        <div className="tabs">
          {Object.entries(VISTAS).filter(([v]) => f.vista === v || (v === "bandeja" ? d?.nivel : v !== "sin_leer" || k?.sin_leer > 0)).map(([v, t]) => <button key={v} type="button" className={f.vista === v ? "activo" : ""} onClick={() => { setPagina(1); setF((x) => ({ ...x, vista: v, nivel: v === "bandeja" ? "" : x.nivel })); }}>
            {t}{["bandeja", "sin_enlazar", "sin_leer"].includes(v) && k?.[v] > 0 ? ` (${k[v]})` : ""}</button>)}
        </div>
        <div className="filtros">
          <Campo etiqueta="Cliente"><select value={f.cliente_id} onChange={set("cliente_id")}><option value="">Todos</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select></Campo>
          <Campo etiqueta="Nivel"><select value={f.nivel} onChange={set("nivel")}><option value="">Todos</option>{Object.entries(NIVELES).map(([n, t]) => <option key={n} value={n}>{t}</option>)}</select></Campo>
          <Campo etiqueta="Origen"><select value={f.clase} onChange={set("clase")}><option value="">Todos</option><option value="alerta">De una alerta</option><option value="solicitud">Otras solicitudes</option></select></Campo>
          <Campo etiqueta="Buscar"><input value={f.q} onChange={set("q")} placeholder="ESC, WX, ticket o alerta" /></Campo>
          <label className="check" style={{ alignSelf: "end", paddingBottom: 10 }}><input type="checkbox" checked={f.mios} onChange={set("mios")} /> Solo los míos</label>
        </div>
        {integ?.activo && <p className="tenue" style={{ margin: "-4px 0 12px" }}>También se traen los tickets de GLPI con {integ.texto || "su categoría"} y el número de la alerta en el título. Si no es de una alerta, quedan en «Sin enlazar» para indicar qué solicitud es.
          {integ.ultima && ` Última búsqueda: ${fechaHora(integ.ultima)}, cada ${integ.minutos} min.`}</p>}
        {!d ? <div className="vacio">Cargando…</div> : !d.items.length ? (
          f.vista === "sin_leer" && !f.q && !f.cliente_id
            ? <Vacio pose="pulgar" titulo="No tiene nada sin leer">Aquí aparecen los escalamientos en los que participó y que alguien resolvió, pasó, devolvió o comentó.</Vacio>
          : ["abiertos", "bandeja"].includes(f.vista) && !f.q && !f.cliente_id && !f.mios && !f.nivel && !f.clase
            ? <Vacio pose="pulgar" titulo={f.vista === "bandeja" ? `No hay nada pendiente en ${NIVELES[d.nivel]}` : "No hay escalamientos abiertos"}>Para crear uno, abra la alerta reportada y use «Escalar» o, si no viene de una alerta, use «Escalar una solicitud».</Vacio>
            : <Vacio pose="senala" titulo="No hay escalamientos en esta vista">Pruebe con otra vista o con otros filtros.</Vacio>
        ) : (
          <div className="tabla-scroll">
            <table className="tabla">
              <thead><tr><th>Número</th><th>Origen</th><th>Cliente</th><th>Asunto</th><th>Prioridad</th><th>Nivel</th><th>Estado</th><th className="num">Tiempo</th><th>Lo escaló</th><th></th></tr></thead>
              <tbody>{d.items.map((e) => (
                <tr key={e.id} className={e.novedad ? "fila-nueva" : undefined}>
                  <td style={{ whiteSpace: "nowrap" }}><b>{e.numero}</b> <Nuevo v={e.novedad} />{e.glpi_ticket_id && <div className="tenue" style={{ fontSize: 12 }}>{glpi.url_web ? <a href={`${glpi.url_web}${e.glpi_ticket_id}`} target="_blank" rel="noreferrer">GLPI {e.glpi_ticket_id}</a> : `GLPI ${e.glpi_ticket_id}`}</div>}
                    {e.glpi_error && <div className="al-vencida" style={{ fontSize: 12 }} title={e.glpi_error}>falla de GLPI</div>}</td>
                  <td>{e.caso_id ? <Link to={`/casos/${e.caso_id}`}>{e.caso_numero}</Link> : e.tipo ? <span className="tenue esc-tipo">{e.tipo}</span> : <span className="badge al-sin" title={e.sin_enlace}>Sin enlazar</span>}</td>
                  <td>{e.cliente ? <span title={e.cliente.nombre}>{e.cliente.codigo}</span> : <span className="tenue">{e.tipo ? "Interna" : "—"}</span>}</td>
                  <td style={{ minWidth: 220 }}><button type="button" className="enlace" onClick={() => setVer(e.id)}>{e.titulo}</button></td>
                  <td><Crit v={e.prioridad} /></td>
                  <td><Nivel v={e.nivel} />{e.fabrica && e.nivel === "FABRICA" && <div className="tenue" style={{ fontSize: 12, marginTop: 3 }}>{e.fabrica}</div>}</td>
                  <td><EstadoEscal v={e.estado} nivel={e.nivel} />{e.reaperturas > 0 && <div className="tenue" style={{ fontSize: 12, marginTop: 3 }} title={fechaHora(e.reabierto_en)}>reabierto</div>}{(e.estado === "DEVUELTO" || e.atiende_nombre || e.para_nombre) && <div className="tenue" style={{ fontSize: 12, marginTop: 3 }}>{e.estado === "DEVUELTO" ? `de ${e.escala_nombre}` : e.atiende_nombre || `para ${e.para_nombre}`}</div>}</td>
                  <td className="num" title={e.resuelto_en ? "Hasta que se resolvió" : "Lleva abierto"}>{duracion(e.minutos_total)}</td>
                  <td>{e.escala_nombre}<div className="tenue" style={{ fontSize: 12 }}>{nombreNivel(e.escala_nivel)} · {fechaHora(e.creado_en)}</div></td>
                  <td><div className="acciones" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
                    {e.gestiona && e.estado === "PENDIENTE" && <button className="btn chico primario" disabled={ocupado === e.id} onClick={() => tomar(e)}>Tomar</button>}
                    <button className="btn chico" onClick={() => setVer(e.id)}>Abrir</button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {d && d.total > TAMANO && <Paginador total={d.total} pagina={pagina} tamano={TAMANO} onCambio={setPagina} />}
      </div>
      {ver && <DetalleEscalamiento key={ver} id={ver} falla={falla} onCerrar={() => { setVer(null); setFalla(null); }} onCambio={cargar} />}
      {nuevo && <Escalar onCerrar={() => setNuevo(false)} onListo={(e, x) => { setNuevo(false); setFalla(x); setVer(e.id); cargar(); }} />}
    </>
  );
}
