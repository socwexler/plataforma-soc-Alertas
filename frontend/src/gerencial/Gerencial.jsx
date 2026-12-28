import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import portada from "../assets/fondos/monitoreo.jpg";
import logo from "../assets/wexler-horizontal.svg";
import * as C from "./calculo";
import { Barras, Calor, Columnas, Linea } from "./graficas";
import "./gerencial.css";

const { txtPct, txtMin, pct, cambio } = C;
const num = (n) => Math.round(n).toLocaleString("es-CO"), un = (n) => n.toLocaleString("es-CO", { maximumFractionDigits: 1 });
const casos = (n) => `${num(n)} ${n === 1 ? "caso" : "casos"}`;
const SECCIONES = [["portada", "Portada"], ["resumen", "Resumen"], ["evolucion", "Evolución"], ["sla", "SLA"], ["clientes", "Clientes"], ["amenazas", "Amenazas"], ["equipo", "Equipo"], ["puntos", "Puntos de atención"]];
const NIVEL = { riesgo: ["Riesgo", "!"], atencion: ["Atención", "→"], bien: ["A favor", "✓"] };
const guardado = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };

/** Variación contra el periodo anterior. `mejor`: 1 si subir es bueno, −1 si es malo, 0 si ni lo uno ni lo otro. */
function Delta({ v, puntos, mejor = 0 }) {
  if (v === null || v === undefined || Number.isNaN(v)) return null;
  const x = Math.abs(v), nada = x < (puntos ? 0.1 : 0.5), t = puntos ? `${un(x)} pts` : `${num(x)} %`;
  return <span className={`delta ${nada || !mejor ? "" : v * mejor > 0 ? "bueno" : "malo"}`}>{nada ? "sin cambio" : `${v > 0 ? "▲" : "▼"} ${t}`}</span>;
}
const nota = (n, antes) => (antes ? `${n >= antes ? "+" : "−"}${num(Math.abs(cambio(n, antes)))} %` : "nuevo");

/** Texto flotante de las gráficas: uno solo para toda la página. */
function Tooltip() {
  const [t, setT] = useState(null);
  useEffect(() => {
    const de = (e) => e.target.closest?.("[data-tip]"), ver = (e) => { const x = de(e); setT(x ? { txt: x.dataset.tip, x: e.clientX, y: e.clientY } : null); };
    const foco = (e) => { const x = de(e); if (x?.matches(":focus-visible")) { const r = x.getBoundingClientRect(); setT({ txt: x.dataset.tip, x: r.left + r.width / 2, y: r.top + 20 }); } }, no = () => setT(null);
    document.addEventListener("pointermove", ver); document.addEventListener("focusin", foco); document.addEventListener("focusout", no); document.addEventListener("pointerleave", no); document.addEventListener("keydown", no);
    return () => { document.removeEventListener("pointermove", ver); document.removeEventListener("focusin", foco); document.removeEventListener("focusout", no); document.removeEventListener("pointerleave", no); document.removeEventListener("keydown", no); };
  }, []);
  if (!t) return null;
  const [a, ...r] = t.txt.split("\n"), der = t.x > window.innerWidth - 340, abajo = t.y > window.innerHeight - 170;
  return <div className="ger-tip" style={{ left: t.x + (der ? -16 : 16), top: t.y + (abajo ? -14 : 18), transform: `translate(${der ? "-100%" : 0},${abajo ? "-100%" : 0})` }}><b>{a}</b>{r.map((x, i) => <span key={i}>{x}</span>)}</div>;
}

function Diapositiva({ id, activa, previa, titulo, seccion, ctx, className = "", children }) {
  return (
    <section className={`dia ${activa ? "activa" : previa ? "previa" : ""} ${className}`} aria-hidden={!activa} aria-label={seccion} id={`ger-${id}`}>
      {titulo && <header><p>{seccion}<span className="solo-papel"> · {ctx.p.nombre} {ctx.p.hasta}{ctx.cli !== null && ` · ${ctx.D.clientes[ctx.cli].codigo}`}</span></p><h2>{titulo}</h2></header>}
      <div className="cuerpo">{children}</div>
      <span className="solo-papel pie-papel">Wexler · Uso interno</span>
    </section>);
}

function Dato({ valor, nombre, delta, ayuda, alPulsar }) {
  return <button type="button" className="dato" onClick={alPulsar} disabled={!alPulsar}><strong>{valor}</strong><span>{nombre}{delta}</span>{ayuda && <small>{ayuda}</small>}</button>;
}

function Resumen({ x }) {
  const { D, p, f, r, a, ir } = x, s = useMemo(() => C.serie(D, f, p), [D, f, p]);
  const datos = s.map((d) => { const y = C.fechaDe(D, d.ini), t = d.alta + d.resto; return { id: d.ini, etiqueta: p.k === 1 ? y.d : C.txtDia(D, d.ini), partes: [{ n: d.resto, clase: "c-resto" }, { n: d.alta, clase: "c-alta" }],
    tip: `${p.k === 1 ? `${C.DIAS_SEMANA[y.s]} ${C.txtDia(D, d.ini)}` : `${C.txtDia(D, d.ini)} a ${C.txtDia(D, d.fin)}`}\n${casos(t)}\n${num(d.alta)} de criticidad alta o crítica` }; });
  return <div className="col-2 ancha">
    <div className="bloque"><div className="leyenda"><span><i className="c-alta" />Alta y crítica</span><span><i className="c-resto" />Media y baja</span><em>casos por {p.k === 1 ? "día" : "semana"}</em></div>
      <Columnas datos={datos} ancho={1120} alto={610} cada={p.k === 1 ? 2 : p.k === 3 ? 2 : 6} /></div>
    <div className="datos">
      <Dato valor={txtPct(r.sla)} nombre="reportados dentro del SLA" delta={a && <Delta v={r.sla - a.sla} puntos mejor={1} />} alPulsar={() => ir("sla")} />
      <Dato valor={txtMin(r.mediana)} nombre="tiempo típico hasta avisar al cliente" delta={a && <Delta v={cambio(r.mediana, a.mediana)} mejor={-1} />} alPulsar={() => ir("sla")} />
      <Dato valor={num(r.alta)} nombre="de criticidad alta o crítica" delta={a && <Delta v={cambio(r.alta, a.alta)} />} ayuda={`${txtPct(pct(r.alta, r.total))} del total`} alPulsar={() => ir("amenazas")} />
      <Dato valor={txtPct(pct(r.retro, r.total))} nombre="con respuesta del cliente" delta={a && <Delta v={pct(r.retro, r.total) - pct(a.retro, a.total)} puntos mejor={1} />} ayuda={`${num(r.total - r.retro)} casos sin respuesta`} alPulsar={() => ir("clientes")} />
    </div></div>;
}

function Evolucion({ x }) {
  const { p, ev, elegirMes } = x;
  const de = (e) => ({ id: e.n, marcada: e.dentro && p.k < 12, tenue: e.incompleto && !e.dentro, alPulsar: () => elegirMes(e.n), tip: `${e.p.nombre}${e.p.parcial ? ` (${e.p.hasta})` : ""}\n${casos(e.r.total)}\n${txtPct(e.r.sla)} dentro del SLA\n${e.r.clientes} clientes, ${e.r.personas} personas reportando\nPulse para ver este mes` });
  return <div className="bloque evo">
    <h3>Casos por mes</h3><Columnas valores datos={ev.map((e) => ({ ...de(e), etiqueta: C.CORTOS[e.n % 12] + (e.n % 12 === 0 || e === ev[0] ? ` ${Math.floor(e.n / 12)}` : ""), partes: [{ n: e.r.total, clase: "c-resto" }] }))} ancho={1744} alto={400} />
    <h3>Reportados dentro del SLA</h3><Linea datos={ev.map((e) => ({ ...de(e), v: e.r.sla }))} ancho={1744} alto={220} />
  </div>;
}

function Sla({ x }) {
  const { D, f, r, cli, verCliente, verAlerta } = x;
  const crit = D.criticidades.map((c, i) => ({ c, i, obj: D.objetivos[c], r: C.resumen(f.filter((y) => (y.crit === null ? 2 : y.crit) === i)) })).filter((y) => y.r.conTiempo);
  const g = C.agrupar(f.filter((c) => c.ok === 0), [], (c) => (cli === null ? c.cli : c.al)).slice(0, cli === null ? 9 : 7), tot = new Map(C.agrupar(f.filter((c) => c.min !== null), [], (c) => (cli === null ? c.cli : c.al)).map((y) => [y.id, y.n]));
  return <div className="col-2">
    <div className="bloque"><h3>Por criticidad</h3>
      {crit.map((y) => <div key={y.c} className="crit" data-tip={`${y.c}: objetivo ${txtMin(y.obj)}\n${num(y.r.dentro)} de ${num(y.r.conTiempo)} dentro\n9 de cada 10 se reportaron en ${txtMin(y.r.p90)} o menos`}>
        <div><b>{y.c}</b><span>objetivo {txtMin(y.obj)}</span></div><strong>{txtPct(y.r.sla)}</strong>
        <div className="aguja"><i style={{ width: `${y.r.sla}%` }} /></div><p>{casos(y.r.conTiempo)} · tiempo típico {txtMin(y.r.mediana)}</p></div>)}
      <p className="pie-nota">Tiempo desde el evento en el SIEM hasta el aviso al cliente.</p></div>
    <div className="bloque"><h3>{r.fuera ? `Dónde están los ${num(r.fuera)} casos fuera del SLA` : "Ningún caso fuera del SLA"}</h3>
      <Barras filas={g.map((y) => ({ id: y.id, nombre: cli === null ? D.clientes[y.id].codigo : D.alertas[y.id], n: y.n, tono: "malo", nota: `${txtPct(pct(y.n, tot.get(y.id)))} de los suyos`, tip: `${cli === null ? D.clientes[y.id].nombre : D.alertas[y.id]}\n${num(y.n)} de ${casos(tot.get(y.id))} fuera del SLA\nPulse para ver el detalle`, alPulsar: () => (cli === null ? verCliente(y.id) : verAlerta(y.id)) }))} /></div>
  </div>;
}

function Clientes({ x }) {
  const { D, p, todos, todosAntes, sel, setSel, cli, setCli, ir, verAlerta } = x, g = C.agrupar(todos, todosAntes, (c) => c.cli), hay = !!p.antes;
  const lista = g.slice(0, 18), id = sel !== null && g.some((y) => y.id === sel) ? sel : g[0]?.id, y = g.find((z) => z.id === id);
  if (!y) return null;
  const r = C.resumen(y.filas), a = hay && C.resumen(todosAntes.filter((c) => c.cli === id)), c = D.clientes[id];
  const top = C.agrupar(y.filas, [], (z) => z.al).slice(0, 4);
  return <div className="col-2 clientes">
    <div className="bloque"><Barras compacta filas={lista.map((z) => ({ id: z.id, nombre: D.clientes[z.id].codigo, n: z.n, nota: hay ? nota(z.n, z.antes) : undefined, activa: z.id === id, tip: `${D.clientes[z.id].nombre}\n${casos(z.n)}${hay ? `, antes ${num(z.antes)}` : ""}\n${txtPct(C.resumen(z.filas).sla)} dentro del SLA`, alPulsar: () => setSel(z.id) }))} />
      {g.length > lista.length && <p className="pie-nota">y {g.length - lista.length} clientes más, con {casos(g.slice(lista.length).reduce((s, z) => s + z.n, 0))}</p>}</div>
    <div className="ficha" key={id}><h3>{c.nombre}</h3>
      <div className="trio"><Dato valor={num(r.total)} nombre="casos" delta={a && <Delta v={cambio(r.total, a.total)} />} /><Dato valor={txtPct(r.sla)} nombre="dentro del SLA" delta={a && a.sla !== null && r.sla !== null && <Delta v={r.sla - a.sla} puntos mejor={1} />} /><Dato valor={txtPct(pct(r.retro, r.total))} nombre="con respuesta" /></div>
      <h4>Lo que más se le reporta</h4>
      <Barras filas={top.map((z) => ({ id: z.id, nombre: D.alertas[z.id], n: z.n, tip: `${D.alertas[z.id]}\n${casos(z.n)} de este cliente\nPulse para ver la alerta en todos los clientes`, alPulsar: () => verAlerta(z.id) }))} />
      <div className="fin"><p className="pie-nota">Contrato: {c.contrato_fin === null ? "sin fecha registrada" : `${c.contrato_fin < D.hoy ? "venció" : "vence"} el ${C.txtDia(D, c.contrato_fin, true)}`}</p>
      <button type="button" className="boton no-papel" onClick={() => { setCli(cli === id ? null : id); if (cli !== id) ir("resumen"); }}>{cli === id ? "Volver a todos los clientes" : `Ver solo ${c.codigo}`}</button></div></div>
  </div>;
}

function Amenazas({ x }) {
  const { D, p, f, fa, T, al, setAl, r, cli, verCliente } = x, hay = !!p.antes, g = C.agrupar(f, fa, (c) => c.al), top = g.slice(0, 8), y = al !== null && g.find((z) => z.id === al);
  const tac = C.agrupar(f, [], (c) => c.tac).slice(0, 7), pais = C.agrupar(f, [], (c) => c.paises).slice(0, 6);
  const ev = useMemo(() => (al === null ? [] : C.evolucion(D, T.filter((c) => c.al === al), p, 12)), [D, T, p, al]);
  return <div className="col-2 amenazas">
    <div className="bloque"><h3>Alertas más frecuentes</h3><Barras filas={(y && !top.includes(y) ? [...top.slice(0, 7), y] : top).map((z) => ({ id: z.id, nombre: D.alertas[z.id], n: z.n, nota: hay ? nota(z.n, z.antes) : undefined, activa: z.id === al, tip: `${D.alertas[z.id]}\n${casos(z.n)}, ${txtPct(pct(z.n, r.total))} del total${hay ? `\nAntes: ${num(z.antes)}` : ""}`, alPulsar: () => setAl(al === z.id ? null : z.id) }))} />
      <p className="pie-nota no-papel">Pulse una alerta para ver en qué clientes ocurre.</p></div>
    {y ? <div className="ficha" key={al}><div className="tope"><h3>{D.alertas[al]}</h3><button type="button" className="no-papel" aria-label="Cerrar el detalle" title="Cerrar el detalle" onClick={() => setAl(null)}>×</button></div>
      <div className="trio"><Dato valor={num(y.n)} nombre="casos" delta={hay && <Delta v={cambio(y.n, y.antes)} />} /><Dato valor={txtPct(pct(y.n, r.total))} nombre="del total" /><Dato valor={txtPct(C.resumen(y.filas).sla)} nombre="dentro del SLA" /></div>
      <h4>Por mes</h4><Columnas ancho={688} alto={164} datos={ev.map((e) => ({ id: e.n, etiqueta: C.CORTOS[e.n % 12], marcada: e.dentro && p.k < 12, partes: [{ n: e.r.total, clase: "c-resto" }], tip: `${e.p.nombre}\n${casos(e.r.total)}` }))} />
      {cli === null && <><h4>Clientes</h4><Barras filas={C.agrupar(y.filas, [], (c) => c.cli).slice(0, 3).map((z) => ({ id: z.id, nombre: D.clientes[z.id].codigo, n: z.n, tip: `${D.clientes[z.id].nombre}\n${casos(z.n)}`, alPulsar: () => verCliente(z.id) }))} /></>}
    </div>
    : <div className="apilado"><div className="bloque"><h3>Qué buscaban <small>tácticas MITRE ATT&amp;CK</small></h3><Barras compacta filas={tac.map((z) => ({ id: z.id, nombre: D.tacticas[z.id], n: z.n, tip: `${D.tacticas[z.id]}\n${casos(z.n)}` }))} /></div>
      <div className="bloque"><h3>Desde dónde <small>países que registró el analista, sin Colombia</small></h3><Barras compacta filas={pais.map((z) => ({ id: z.id, nombre: D.paises[z.id], n: z.n, tip: `${D.paises[z.id]}\n${casos(z.n)}` }))} /></div></div>}
  </div>;
}

function Equipo({ x }) {
  const { D, p, f, r, a, cli } = x, [modo, setModo] = useState("carga"), sem = useMemo(() => C.semana(f), [f]), fr = C.franjas(f);
  const dentro = (l) => l.filter((e) => e.dia >= p.ini && e.dia <= p.fin && (cli === null || e.cli === cli)), es = dentro(D.escalamientos), ca = dentro(D.calidad);
  // un cero antes de que existiera el registro no es una cifra
  const desde = (l) => { const d = l.length ? Math.min(...l.map((e) => e.dia)) : null; return d !== null && d > p.fin ? `se registran desde el ${C.txtDia(D, d, true)}` : null; };
  return <div className="col-2 ancha">
    <div className="bloque"><div className="leyenda"><h3>{modo === "carga" ? "Cuándo ocurren los eventos" : "Cuándo se incumple el SLA"}</h3>
      <div className="alterna no-papel" role="group" aria-label="Qué mostrar">{[["carga", "Carga"], ["sla", "Fuera del SLA"]].map(([k, t]) => <button key={k} type="button" aria-pressed={modo === k} onClick={() => setModo(k)}>{t}</button>)}</div></div>
      <Calor celdas={sem} modo={modo} />
      <div className="escala"><span>{modo === "carga" ? "menos casos" : "menos incumplimiento"}</span><i className={modo} /><span>más</span>{modo === "sla" && <em>sin color: ninguno fuera; con raya: menos de 5 casos</em>}</div>
      <div className="franjas">{fr.map((y) => <div key={y.nombre} data-tip={`${y.nombre[0].toUpperCase()}${y.nombre.slice(1)}, ${y.txt}\n${casos(y.r.total)}\nTiempo típico: ${txtMin(y.r.mediana)}`}><b>{y.nombre}</b><strong>{txtPct(pct(y.r.total, r.total))}</strong><span>de los casos</span><strong>{txtPct(y.r.sla)}</strong><span>dentro del SLA</span></div>)}</div></div>
    <div className="datos">
      <Dato valor={num(r.personas)} nombre={r.personas === 1 ? "persona reportó casos" : "personas reportaron casos"} delta={a && a.personas !== r.personas && <em>antes {a.personas}</em>} />
      <Dato valor={r.personas ? num(r.total / r.personas) : "—"} nombre="casos por persona" delta={a && a.personas > 0 && <Delta v={cambio(r.total / r.personas, a.total / a.personas)} />} ayuda={`${un(r.total / (p.fin - p.ini + 1))} casos por día en promedio`} />
      <Dato valor={desde(D.escalamientos) ? "—" : num(es.length)} nombre="escalamientos entre niveles" ayuda={desde(D.escalamientos) || (es.length ? `${es.filter((e) => e.estado === "RESUELTO").length} resueltos` : "registrados en la plataforma")} />
      <Dato valor={num(ca.length)} nombre="casos con evaluación de calidad" ayuda={ca.length ? `${ca.filter((c) => c.nivel === 0).length} conformes` : "registrados en la plataforma"} />
    </div></div>;
}

function Puntos({ x }) {
  const { D, pts, ir, setSel, setAl } = x;
  if (!pts.length) return <p className="vacia">Con tan pocos casos no hay conclusiones para mostrar.</p>;
  return <ol className="puntos">{pts.map((y) => <li key={y.titulo} className={y.nivel}><button type="button" onClick={() => { if (y.cli !== undefined) setSel(y.cli); if (y.al !== undefined) setAl(y.al); ir(y.cli !== undefined ? "clientes" : y.ir); }}>
    <i aria-hidden="true">{NIVEL[y.nivel][1]}</i><span><b>{y.titulo}</b>{y.texto}</span><em>{NIVEL[y.nivel][0]}</em></button></li>)}</ol>;
}

export default function Gerencial() {
  const [D, setD] = useState(null), [error, setError] = useState(null), [i, setI] = useState(0), [tipo, setTipo] = useState("mes"), [n, setN] = useState(null);
  const [cli, setCli] = useState(null), [serv, setServ] = useState(null), [sel, setSel] = useState(null), [al, setAl] = useState(null);
  const [tema, setTema] = useState(() => guardado("soc_ger_tema", "oscuro")), [esc, setEsc] = useState(1), raiz = useRef(null);
  useEffect(() => { document.title = "Presentación gerencial · SOC"; api("/gerencial").then((d) => { const x = C.preparar(d); setN(C.inicial(x)); setD(x); }).catch(setError); return () => { document.title = "Plataforma SOC"; }; }, []);
  useEffect(() => { const f = () => setEsc(Math.min(window.innerWidth / 1920, window.innerHeight / 1080)); f(); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const ir = useCallback((k) => setI(SECCIONES.findIndex(([y]) => y === k)), []), mover = useCallback((d) => setI((y) => Math.max(0, Math.min(SECCIONES.length - 1, y + d))), []);
  const cambiarTema = useCallback(() => setTema((t) => { const y = t === "oscuro" ? "claro" : "oscuro"; try { localStorage.setItem("soc_ger_tema", y); } catch { /* sin almacenamiento */ } return y; }), []);
  const completa = useCallback(() => (document.fullscreenElement ? document.exitFullscreen() : raiz.current?.requestFullscreen?.()?.catch(() => {})), []);
  useEffect(() => {
    const f = (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.target.matches?.("select, input")) return;
      const enter = e.target.matches?.("button, [role=button]") && e.key === " ";
      if (["ArrowRight", "PageDown"].includes(e.key) || (e.key === " " && !enter)) { e.preventDefault(); mover(1); } else if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); mover(-1); }
      else if (e.key === "Home") setI(0); else if (e.key === "End") setI(SECCIONES.length - 1); else if (/^[1-8]$/.test(e.key)) setI(+e.key - 1); else if (e.key.toLowerCase() === "f") completa(); else if (e.key.toLowerCase() === "t") cambiarTema();
    };
    window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f);
  }, [mover, completa, cambiarTema]);

  const p = useMemo(() => D && C.periodo(D, tipo, n), [D, tipo, n]);
  const T = useMemo(() => D && C.filtrar(D, { cli, serv }), [D, cli, serv]), S = useMemo(() => D && C.filtrar(D, { serv }), [D, serv]);
  const x = useMemo(() => {
    if (!D) return null;
    const f = C.entre(T, p), fa = C.entre(T, p.antes);
    return { D, p, T, f, fa, r: C.resumen(f), a: p.antes ? C.resumen(fa) : null, todos: C.entre(S, p), todosAntes: C.entre(S, p.antes), ev: C.evolucion(D, T, p), pts: C.puntos(D, f, fa, p, { cli }).slice(0, 6) };
  }, [D, T, S, p, cli]);

  if (error) return <div className="ger oscuro centro"><p>{error.message || "No se pudo cargar la presentación"}</p><a className="boton" href="/">Volver a la plataforma</a></div>;
  if (!x) return <div className="ger oscuro centro"><p>Preparando la presentación…</p></div>;
  const { r, a, ev } = x, ctx = { D, p, cli }, vacio = !r.total;
  const todo = { ...x, cli, setCli, sel, setSel, al, setAl, ir, elegirMes: (m) => { setTipo("mes"); setN(m); ir("resumen"); }, verCliente: (c) => { setSel(c); ir("clientes"); }, verAlerta: (y) => { setAl(y); ir("amenazas"); } };
  const quien = cli === null ? "" : `${D.clientes[cli].codigo}: `, dif = a && C.frase(cambio(r.total, a.total), p);
  // títulos: la conclusión de cada diapositiva
  const g = C.agrupar(x.todos, [], (c) => c.cli), tres = pct(g.slice(0, 3).reduce((s, y) => s + y.n, 0), x.todos.length), plenos = ev.filter((e) => !e.incompleto), mayor = [...plenos].sort((y, z) => z.r.total - y.r.total)[0];
  const tAl = C.agrupar(x.f, [], (c) => c.al)[0], riesgos = x.pts.filter((y) => y.nivel === "riesgo").length;
  const tit = {
    resumen: `${quien}${casos(r.total)}${dif ? `, ${dif}` : ` en ${p.en}`}`,
    evolucion: mayor ? `${quien}${mayor.p.nombre} fue el mes de mayor volumen, con ${casos(mayor.r.total)}` : `${quien}Evolución mensual`,
    sla: `${quien}el ${txtPct(r.sla)} de los casos se reportó dentro del SLA`.replace(/^el/, "El"),
    clientes: g.length > 3 ? `Tres clientes concentran el ${txtPct(tres)} de los casos` : "Casos por cliente",
    amenazas: tAl ? `${quien}${D.tacticas[C.agrupar(x.f, [], (c) => c.tac)[0]?.id] ? `${D.tacticas[C.agrupar(x.f, [], (c) => c.tac)[0].id]} es la táctica más vista` : "Alertas más frecuentes"}` : "Amenazas",
    equipo: `${quien}${num(r.personas)} ${r.personas === 1 ? "persona gestionó" : "personas gestionaron"} ${casos(r.total)}`,
    puntos: riesgos && riesgos < x.pts.length ? `${riesgos === 1 ? "Un riesgo" : `${riesgos} riesgos`} y ${x.pts.length - riesgos === 1 ? "un tema" : `${x.pts.length - riesgos} temas`} para tener en cuenta` : x.pts.length > 1 ? `${x.pts.length} temas para tener en cuenta` : "Puntos de atención",
  };
  const cuerpos = { resumen: Resumen, evolucion: Evolucion, sla: Sla, clientes: Clientes, amenazas: Amenazas, equipo: Equipo, puntos: Puntos };
  const conDatos = D.clientes.map((c, k) => ({ ...c, k })).filter((c) => D.casos.some((y) => y.cli === c.k)), noc = D.casos.some((c) => c.noc) && D.casos.some((c) => !c.noc);
  return (
    <div className={`ger ${tema}`} ref={raiz}>
      <div className="escena" style={{ transform: `translate(-50%,-50%) scale(${esc})` }}>
        <section className={`dia portada ${i === 0 ? "activa" : "previa"}`} aria-hidden={i !== 0} aria-label="Portada" style={{ backgroundImage: `url(${portada})` }}>
          <img src={logo} alt="Wexler" />
          <div><p>Informe para la jefatura de Ciberseguridad</p><h1>Operación del SOC</h1><h2>{p.nombre}{cli !== null && ` · ${D.clientes[cli].nombre}`}</h2>{p.parcial && <p>Periodo en curso, {p.hasta}</p>}
            <button type="button" className="boton no-papel" onClick={() => setI(1)}>Comenzar</button></div>
          <footer>Uso interno. Contiene nombres de clientes y niveles de servicio: no compartir fuera de Wexler.</footer>
        </section>
        {SECCIONES.slice(1).map(([k, t], j) => { const B = cuerpos[k]; return <Diapositiva key={k} id={k} seccion={t} ctx={ctx} titulo={vacio && k !== "clientes" && k !== "evolucion" ? "Sin casos en este periodo" : tit[k]} activa={i === j + 1} previa={j + 1 < i}>{vacio && k !== "clientes" && k !== "evolucion" ? null : <B x={todo} />}</Diapositiva>; })}

        <div className={`mandos no-papel ${i === 0 ? "en-portada" : ""}`}>
          <div className="alterna" role="group" aria-label="Tipo de periodo">{[["mes", "Mes"], ["trimestre", "Trimestre"], ["anio", "Año"]].map(([k, t]) => <button key={k} type="button" aria-pressed={tipo === k} onClick={() => setTipo(k)}>{t}</button>)}</div>
          <div className="paso"><button type="button" aria-label="Periodo anterior" disabled={!C.hayDatos(D, tipo, p.n - p.k)} onClick={() => setN(p.n - 1)}>‹</button><b>{p.corto}</b><button type="button" aria-label="Periodo siguiente" disabled={!C.hayDatos(D, tipo, p.n + p.k)} onClick={() => setN(p.n + p.k)}>›</button></div>
          {noc && <select aria-label="Servicio" value={serv ?? ""} onChange={(e) => setServ(e.target.value === "" ? null : +e.target.value)}><option value="">SOC y NOC</option><option value="0">SOC</option><option value="1">NOC</option></select>}
          <select aria-label="Cliente" className={cli === null ? "" : "filtrado"} value={cli ?? ""} onChange={(e) => setCli(e.target.value === "" ? null : +e.target.value)}><option value="">Todos los clientes</option>{conDatos.map((c) => <option key={c.k} value={c.k}>{c.codigo}</option>)}</select>
        </div>
        {i > 0 && <p className="contra no-papel">{p.parcial ? `Datos ${p.hasta}. ` : ""}{a ? `Comparado con ${p.antes.corto}` : "Sin datos completos del periodo anterior para comparar"}</p>}
        <nav className="indice no-papel" aria-label="Diapositivas"><a href="/" title="Volver a la plataforma">Salir</a>
          <div>{SECCIONES.map(([k, t], j) => <button key={k} type="button" aria-current={i === j ? "step" : undefined} onClick={() => setI(j)}>{t}</button>)}</div>
          <span><button type="button" title="Tecla T" onClick={cambiarTema}>{tema === "oscuro" ? "Fondo claro" : "Fondo oscuro"}</button><button type="button" title="Se abre la ventana de impresión: elija «Guardar como PDF»" onClick={() => window.print()}>PDF</button><button type="button" title="Tecla F" onClick={completa}>Pantalla completa</button></span></nav>
      </div>
      <Tooltip />
      <span className="ger-oculto" aria-live="polite">{SECCIONES[i][1]}</span>
    </div>);
}
