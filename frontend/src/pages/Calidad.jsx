import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Nivel } from "../components/Evaluacion";
import { BarrasH } from "../components/Graficos";
import { Campo, Crit, MsgError } from "../components/Ui";
import { fechaHora, isoCol, MOTIVOS_CALIDAD, NIVELES_CALIDAD, num } from "../util";

const OBSERVACIONES = ["NO_CONFORMIDAD", "MEJORA", "ACOMPANAMIENTO"];
const con = (x) => x.evaluados - x.CONFORME;
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");

function rangos() {
  const hoy = new Date();
  const menos = (n) => { const d = new Date(hoy); d.setDate(d.getDate() - n); return isoCol(d); };
  return {
    "7 días": [menos(6), isoCol(hoy)],
    "30 días": [menos(29), isoCol(hoy)],
    "Este mes": [isoCol(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), isoCol(hoy)],
    "Mes anterior": [isoCol(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)), isoCol(new Date(hoy.getFullYear(), hoy.getMonth(), 0))],
    "90 días": [menos(89), isoCol(hoy)],
  };
}

function Kpi({ etiqueta, valor, sub }) {
  return <div className="kpi"><div className="etiqueta">{etiqueta}</div><div className="valor">{valor}</div>{sub && <div className="sub">{sub}</div>}</div>;
}

/** Barra apilada: cómo se reparten los casos evaluados. */
function Reparto({ x }) {
  if (!x.evaluados) return <span className="tenue">Sin evaluar</span>;
  return (
    <div className="reparto" title={Object.keys(NIVELES_CALIDAD).map((k) => `${NIVELES_CALIDAD[k].nombre}: ${x[k]}`).join("\n")}>
      {Object.keys(NIVELES_CALIDAD).map((k) => x[k] > 0 && <i key={k} className={`cal-fondo-${k}`} style={{ flex: x[k] }} />)}
    </div>
  );
}

// columnas por las que se puede ordenar la tabla de analistas
const COLUMNAS = {
  NO_CONFORMIDAD: { t: "No conformidad", v: (a) => a.NO_CONFORMIDAD },
  MEJORA: { t: "Oportunidad de mejora", v: (a) => a.MEJORA },
  ACOMPANAMIENTO: { t: "Acompañamiento", v: (a) => a.ACOMPANAMIENTO },
  PCT: { t: "% con observaciones", v: (a) => (a.evaluados ? con(a) / a.evaluados : -1) },
};

/** Gestión de calidad (revisores: todos los analistas) o Mi calidad (N1: solo lo suyo; lo limita el servidor). */
export default function Calidad() {
  const R = useMemo(rangos, []);
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState(() => ({ desde: sp.get("desde") || R["30 días"][0], hasta: sp.get("hasta") || R["30 días"][1], cliente_id: sp.get("cliente_id") || "",
    servicio: sp.get("servicio") || "", analista_id: sp.get("analista_id") || "", nivel: sp.get("nivel") || "" }));
  const [orden, setOrden] = useState("NO_CONFORMIDAD");
  const [clientes, setClientes] = useState([]);
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [cargando, setCargando] = useState(false);

  useEffect(() => { api("/clientes").then(setClientes).catch(setError); }, []);
  useEffect(() => {
    let vigente = true;
    setSp(Object.fromEntries(Object.entries(f).filter(([, v]) => v)), { replace: true });
    setCargando(true);
    api("/calidad", { params: f }).then((r) => { if (vigente) { setD(r); setError(null); } }).catch((e) => vigente && setError(e)).finally(() => vigente && setCargando(false));
    return () => { vigente = false; };
  }, [f, setSp]);

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const elegir = (id) => setF((x) => ({ ...x, analista_id: String(id) === x.analista_id ? "" : String(id) }));
  const rangoActivo = Object.entries(R).find(([, [a, b]]) => a === f.desde && b === f.hasta)?.[0];
  const elegido = d?.por_analista.find((a) => String(a.id) === f.analista_id);
  const filas = useMemo(() => [...(d?.por_analista || [])].sort((a, b) => COLUMNAS[orden].v(b) - COLUMNAS[orden].v(a) || con(b) - con(a) || a.nombre.localeCompare(b.nombre)), [d, orden]);
  const r = d?.resumen;

  return (
    <>
      <div className="cabecera">
        <div><h1>{d?.propio ? "Mi calidad" : "Gestión de calidad"}</h1>
          <p>{d?.propio ? "Evaluación que los revisores hicieron de los casos que usted reportó. Sus compañeros no la ven."
            : "Evaluación de los casos que reportan los analistas N1. Uso interno: nunca se muestra al cliente."}</p></div>
        {d && !d.propio && <Link className="btn" to="/casos?revision=PENDIENTE">Casos por revisar</Link>}
      </div>

      <div className="panel">
        <div className="filtros" style={{ marginBottom: 8 }}>
          <Campo etiqueta="Desde"><input type="date" value={f.desde} max={f.hasta} onChange={set("desde")} /></Campo>
          <Campo etiqueta="Hasta"><input type="date" value={f.hasta} min={f.desde} onChange={set("hasta")} /></Campo>
          <Campo etiqueta="Cliente">
            <select value={f.cliente_id} onChange={set("cliente_id")}><option value="">Todos</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select>
          </Campo>
          <Campo etiqueta="Servicio"><select value={f.servicio} onChange={set("servicio")}><option value="">Todos</option><option>SOC</option><option>NOC</option></select></Campo>
        </div>
        <div className="acciones">
          {Object.entries(R).map(([n, [a, b]]) => (
            <button key={n} className={`btn chico ${rangoActivo === n ? "primario" : ""}`} onClick={() => setF((x) => ({ ...x, desde: a, hasta: b }))}>{n}</button>
          ))}
          {cargando && <span className="tenue">Actualizando…</span>}
        </div>
      </div>
      <MsgError e={error} />

      {d && (
        <div style={{ opacity: cargando ? 0.6 : 1, transition: "opacity .15s" }}>
          {f.analista_id && !d.propio && (
            <div className="alerta aviso acciones" style={{ marginTop: 16, justifyContent: "space-between" }}>
              <span>Detalle de <b>{elegido?.nombre || "un analista sin casos en el periodo"}</b>: los indicadores, los motivos y la lista son solo suyos.</span>
              <button className="btn chico" onClick={() => setF((x) => ({ ...x, analista_id: "" }))}>Ver todos</button>
            </div>
          )}
          <div className="kpis" style={{ marginTop: 16 }}>
            <Kpi etiqueta="Casos evaluados" valor={num(r.evaluados)} sub={`de ${num(r.reportados)} reportados · ${num(r.pendientes)} por revisar`} />
            <Kpi etiqueta="No conformidad" valor={num(r.NO_CONFORMIDAD)} sub={`${pct(r.NO_CONFORMIDAD, r.evaluados)} de los evaluados`} />
            <Kpi etiqueta="Oportunidad de mejora" valor={num(r.MEJORA)} sub={`${pct(r.MEJORA, r.evaluados)} de los evaluados`} />
            <Kpi etiqueta="Acompañamiento" valor={num(r.ACOMPANAMIENTO)} sub={`${pct(r.ACOMPANAMIENTO, r.evaluados)} de los evaluados`} />
          </div>

          {!d.propio && (
            <div className="panel">
              <h2>Por analista</h2>
              <p className="tenue" style={{ marginTop: -6 }}>Cada caso cuenta una vez, con su evaluación más seria; los importados del Excel, solo si alguien los evaluó. Compare por el porcentaje: quien más reporta suele tener más observaciones. Clic en un título para ordenar y en un analista para ver su detalle.</p>
              <div className="tabla-scroll">
                <table className="tabla tabla-cal">
                  <thead><tr><th>Analista</th><th className="num">Reportados</th><th className="num">Evaluados</th>
                    {Object.entries(COLUMNAS).map(([k, c]) => (
                      <th key={k} className="num" aria-sort={orden === k ? "descending" : undefined}><button className="th-orden" onClick={() => setOrden(k)}>{c.t}{orden === k ? " ↓" : ""}</button></th>
                    ))}
                    <th style={{ width: "16%" }}>Reparto</th><th>Motivo principal</th></tr></thead>
                  <tbody>
                    {filas.map((a) => (
                      <tr key={a.id} className="click" onClick={() => elegir(a.id)} style={String(a.id) === f.analista_id ? { background: "var(--acento-suave)" } : undefined}>
                        <td style={{ minWidth: 170 }}><b>{a.nombre}</b></td>
                        <td className="num">{num(a.reportados)}</td><td className="num">{num(a.evaluados)}</td>
                        {OBSERVACIONES.map((k) => <td key={k} className="num">{a[k] ? <b>{num(a[k])}</b> : <span className="tenue">0</span>}</td>)}
                        <td className="num"><b>{pct(con(a), a.evaluados)}</b></td>
                        <td style={{ verticalAlign: "middle" }}><Reparto x={a} /></td>
                        <td>{MOTIVOS_CALIDAD[a.motivo] || <span className="tenue">—</span>}</td>
                      </tr>
                    ))}
                    {!filas.length && <tr><td colSpan={9} className="vacio">Ningún N1 reportó casos en la plataforma en este periodo ni hay importados evaluados.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div className="ley-cal">{Object.entries(NIVELES_CALIDAD).map(([k, v]) => <span key={k}><i className={`cal-fondo-${k}`} />{v.nombre}</span>)}</div>
            </div>
          )}

          {d.por_motivo.length > 0 && (
            <div className="panel">
              <h2>Motivos más frecuentes</h2>
              <BarrasH datos={d.por_motivo.map((m) => ({ etiqueta: MOTIVOS_CALIDAD[m.motivo], valor: m.total }))} />
            </div>
          )}

          <div className="panel">
            <div className="acciones" style={{ justifyContent: "space-between" }}>
              <h2 style={{ margin: 0 }}>Observaciones{elegido ? ` · ${elegido.nombre}` : ""}</h2>
              <select value={f.nivel} onChange={set("nivel")} style={{ width: "auto" }} aria-label="Filtrar por evaluación">
                <option value="">Todas</option>{OBSERVACIONES.map((k) => <option key={k} value={k}>{NIVELES_CALIDAD[k].nombre}</option>)}
              </select>
            </div>
            <p className="tenue">Primero las más recientes{d.total_evaluaciones > d.evaluaciones.length ? `; se muestran ${d.evaluaciones.length} de ${num(d.total_evaluaciones)}` : ""}.</p>
            <div className="tabla-scroll">
              <table className="tabla">
                <thead><tr><th>Caso</th><th>Cliente</th>{!d.propio && <th>Analista</th>}<th>Evaluación</th><th>Motivo y comentario</th><th>Crit.</th><th>Evaluó</th>{!d.propio && <th>Vista</th>}</tr></thead>
                <tbody>
                  {d.evaluaciones.map((e) => (
                    <tr key={e.id} className="click" onClick={() => nav(`/casos/${e.caso_id}`)}>
                      <td className="num"><Link to={`/casos/${e.caso_id}`} onClick={(ev) => ev.stopPropagation()}>{e.numero}</Link></td><td>{e.cliente}</td>
                      {!d.propio && <td>{e.analista}</td>}
                      <td><Nivel v={e.nivel} />{e.devuelto && <div className="tenue" style={{ fontSize: 12, marginTop: 4 }}>{e.corregido ? "Devuelto y corregido" : "Devuelto, sin corregir"}</div>}</td>
                      <td style={{ minWidth: 260, maxWidth: 480 }}><b>{MOTIVOS_CALIDAD[e.motivo]}</b><div className="pre">{e.comentario}</div></td>
                      <td><Crit v={e.criticidad} /></td>
                      <td>{e.evaluador}<div className="tenue" style={{ fontSize: 12 }}>{fechaHora(e.creado_en)}</div></td>
                      {!d.propio && <td>{e.vista_en ? <span title={fechaHora(e.vista_en)}>Sí</span> : <span className="tenue">No</span>}</td>}
                    </tr>
                  ))}
                  {!d.evaluaciones.length && <tr><td colSpan={8} className="vacio">Sin observaciones en este periodo.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
