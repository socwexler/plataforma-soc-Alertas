/** Cálculos de la presentación gerencial. Sin React ni dependencias: las pruebas lo importan y lo comparan con el tablero. */
export const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const CORTOS = MESES.map((m) => m.slice(0, 3));
export const DIAS_SEMANA = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const MS = 864e5, MIN_CASOS = 20;      // con menos casos un porcentaje no dice nada

const num = (n) => Math.round(n).toLocaleString("es-CO");
export const pct = (a, b) => (b ? (a / b) * 100 : null);
/** 89,6 → «90 %»; nunca redondea hasta 100 ni hasta 0 lo que no lo es. */
export const txtPct = (v) => (v === null || v === undefined ? "—" : `${v > 99 && v < 100 ? 99 : v > 0 && v < 1 ? "< 1" : Math.round(v)} %`);
export const txtMin = (m) => { if (m === null || m === undefined) return "—"; m = Math.round(m); if (m < 60) return `${m} min`; const h = Math.floor(m / 60); return h < 48 ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${num(h / 24)} días`; };
const un1 = (v) => v.toLocaleString("es-CO", { maximumFractionDigits: 1 });
const mayus = (t) => t[0].toUpperCase() + t.slice(1);
const plural = (n, uno, varios) => `${num(n)} ${n === 1 ? uno : varios}`;

/** Filas de la API → objetos. Los días van como números desde `base`. */
export function preparar(d) {
  const base = Date.parse(d.base + "T00:00:00Z") / MS;
  const casos = d.casos.map(([dia, cli, noc, crit, tac, al, min, ok, retro, hora, paises, quien]) => ({ dia, cli, noc, crit, tac, al, min, ok, retro, hora, paises, quien }));
  return { ...d, base0: base, casos, primero: casos.length ? casos[0].dia : d.hoy,
    escalamientos: d.escalamientos.map(([dia, cli, estado]) => ({ dia, cli, estado })), calidad: d.calidad.map(([dia, cli, nivel]) => ({ dia, cli, nivel })) };
}
const aDia = (D, a, m, d) => Date.UTC(a, m, d) / MS - D.base0;                                   // m: 0–11, admite desbordes
export const fechaDe = (D, dia) => { const f = new Date((dia + D.base0) * MS); return { a: f.getUTCFullYear(), m: f.getUTCMonth(), d: f.getUTCDate(), s: (f.getUTCDay() + 6) % 7 }; };
export const txtDia = (D, dia, anio) => { const f = fechaDe(D, dia); return `${f.d} ${CORTOS[f.m]}${anio ? ` ${f.a}` : ""}`; };

const LARGO = { mes: 1, trimestre: 3, anio: 12 };
/** Periodo de tipo mes, trimestre o año que contiene el mes `n` (año × 12 + mes), y con cuál se compara. Si está en curso, contra los mismos días. */
export function periodo(D, tipo, n) {
  const k = LARGO[tipo], i = Math.floor(n / k) * k, a = Math.floor(i / 12), m = i % 12;
  const ini = aDia(D, a, m, 1), total = aDia(D, a, m + k, 1) - 1, fin = Math.min(total, D.hoy), parcial = fin < total;
  const pa = aDia(D, a, m - k, 1), pf = parcial ? Math.min(pa + fin - ini, ini - 1) : ini - 1;
  const nombre = (x) => { const y = Math.floor(x / 12), q = x % 12; return tipo === "mes" ? `${MESES[q]} de ${y}` : tipo === "trimestre" ? `${["primer", "segundo", "tercer", "cuarto"][q / 3]} trimestre de ${y}` : `${y}`; };
  const corto = (x) => { const y = Math.floor(x / 12), q = x % 12; return tipo === "mes" ? `${CORTOS[q]} ${y}` : tipo === "trimestre" ? `T${q / 3 + 1} ${y}` : `${y}`; };
  return { tipo, n: i, k, ini, fin, parcial, nombre: mayus(nombre(i)), en: nombre(i), corto: corto(i),
    hasta: parcial ? `hasta el ${txtDia(D, fin)}` : "",
    // sin datos de todo el periodo anterior no se compara: la diferencia sería por los datos que faltan
    antes: pa >= D.primero ? { ini: pa, fin: pf, corto: parcial ? `${txtDia(D, pa)} – ${txtDia(D, pf)}` : corto(i - k), en: parcial ? `los mismos días ${tipo === "mes" ? "del mes anterior" : `${tipo === "anio" ? "de" : "del"} ${nombre(i - k)}`}` : nombre(i - k) } : null };
}
export const mesDe = (D, dia) => { const f = fechaDe(D, dia); return f.a * 12 + f.m; };
/** Por defecto, el último mes cerrado. */
export const inicial = (D) => Math.max(mesDe(D, D.hoy) - 1, mesDe(D, D.primero));
export const hayDatos = (D, tipo, n) => { const p = periodo(D, tipo, n); return p.ini <= D.hoy && p.fin >= D.primero; };

export function percentil(orden, q) {      // igual que percentile_cont de PostgreSQL
  if (!orden.length) return null;
  const x = (orden.length - 1) * q, i = Math.floor(x);
  return orden[i] + (orden[Math.min(i + 1, orden.length - 1)] - orden[i]) * (x - i);
}
export function resumen(filas) {
  const t = filas.filter((c) => c.min !== null), dentro = t.reduce((s, c) => s + c.ok, 0), o = t.map((c) => c.min).sort((a, b) => a - b);
  return { total: filas.length, conTiempo: t.length, dentro, fuera: t.length - dentro, sla: pct(dentro, t.length), mediana: percentil(o, 0.5), p90: percentil(o, 0.9),
    alta: filas.filter((c) => c.crit === 0 || c.crit === 1).length, retro: filas.filter((c) => c.retro).length,
    clientes: new Set(filas.map((c) => c.cli)).size, personas: new Set(filas.map((c) => c.quien).filter((x) => x !== null)).size };
}
export const cambio = (a, b) => (b ? ((a - b) / b) * 100 : null);
export const entre = (filas, r) => (r ? filas.filter((c) => c.dia >= r.ini && c.dia <= r.fin) : []);
export const filtrar = (D, { cli = null, serv = null } = {}) => D.casos.filter((c) => (cli === null || c.cli === cli) && (serv === null || c.noc === serv));

/** Grupos de mayor a menor, cada uno con sus casos y los del periodo anterior. `de` devuelve la clave (o varias) del caso. */
export function agrupar(filas, antes, de) {
  const g = new Map(), add = (c, k) => { const l = [de(c)].flat(); for (const x of l) if (x !== null && x !== undefined) { if (!g.has(x)) g.set(x, { id: x, filas: [], antes: 0 }); if (k) g.get(x).filas.push(c); else g.get(x).antes++; } };
  for (const c of filas) add(c, 1);
  for (const c of antes) add(c, 0);
  return [...g.values()].filter((x) => x.filas.length).map((x) => ({ ...x, n: x.filas.length })).sort((a, b) => b.n - a.n || a.id - b.id);
}
/** Los `cuantos` meses que terminan en el del periodo, con su volumen y su SLA. */
export function evolucion(D, filas, p, cuantos = 13) {
  const fin = Math.min(p.n + p.k - 1, mesDe(D, D.hoy)), ini = Math.max(fin - cuantos + 1, mesDe(D, D.primero)), l = [];
  const por = new Map(); for (const c of filas) { const m = mesDe(D, c.dia); if (m >= ini && m <= fin) (por.get(m) || por.set(m, []).get(m)).push(c); }
  for (let m = ini; m <= fin; m++) { const x = periodo(D, "mes", m); l.push({ n: m, p: x, r: resumen(por.get(m) || []), dentro: m >= p.n && m < p.n + p.k, incompleto: x.parcial || x.ini < D.primero }); }
  return l;
}
/** Días del periodo (o semanas, si es más de un mes): altas y críticas aparte del resto. */
export function serie(D, filas, p) {
  const paso = p.k === 1 ? 1 : 7, l = [];
  for (let d = p.ini; d <= p.fin; d += paso) l.push({ ini: d, fin: Math.min(d + paso - 1, p.fin), alta: 0, resto: 0 });
  for (const c of filas) l[Math.floor((c.dia - p.ini) / paso)][c.crit === 0 || c.crit === 1 ? "alta" : "resto"]++;
  return l;
}
/** 7 días × 24 horas según la hora del evento. */
export function semana(filas) {
  const m = Array.from({ length: 168 }, () => ({ n: 0, t: 0, fuera: 0 }));
  for (const c of filas) if (c.hora !== null) { const x = m[c.hora]; x.n++; if (c.min !== null) { x.t++; x.fuera += 1 - c.ok; } }
  return m;
}
export const FRANJAS = [["madrugada", 0], ["mañana", 6], ["tarde", 12], ["noche", 18]].map(([nombre, h]) => ({ nombre, h, txt: `${String(h).padStart(2, "0")}:00 a ${String(h + 5).padStart(2, "0")}:59` }));
export const franjas = (filas) => FRANJAS.map((f) => ({ ...f, r: resumen(filas.filter((c) => c.hora !== null && Math.floor((c.hora % 24) / 6) * 6 === f.h)) }));

/** «8 % más que en octubre de 2026». */
export function frase(v, p) {
  if (!p.antes || v === null) return "";
  const x = Math.round(Math.abs(v)), q = p.parcial ? p.antes.en : `${p.tipo === "trimestre" ? "el " : ""}${p.antes.en}`;
  return x < 1 ? `prácticamente igual que en ${q}` : `${x} % ${v > 0 ? "más" : "menos"} que en ${q}`;
}

/** Lo que conviene mirar, deducido de las cifras. No hay metas inventadas: se compara con el periodo anterior y entre clientes. */
export function puntos(D, filas, antes, p, { cli = null } = {}) {
  const l = [], r = resumen(filas), a = resumen(antes), cod = (i) => D.clientes[i].codigo, pon = (nivel, peso, ir, titulo, texto, extra) => l.push({ nivel, peso, ir, titulo, texto, ...extra });
  if (r.total < MIN_CASOS) return l;
  const v = p.antes ? cambio(r.total, a.total) : null, porCli = agrupar(filas, antes, (c) => c.cli);
  if (r.sla !== null && a.sla !== null && p.antes && Math.abs(r.sla - a.sla) >= 1) {
    const s = r.sla - a.sla, pts = un1(Math.abs(s));
    pon(s > 0 ? "bien" : "riesgo", 90 + Math.abs(s), "sla", `El cumplimiento del SLA ${s > 0 ? "subió" : "bajó"} ${pts} puntos`, `Pasó de ${un1(a.sla)} % a ${un1(r.sla)} %. ${plural(r.fuera, "caso se reportó", "casos se reportaron")} fuera del tiempo objetivo.`);
  }
  // las más graves tienen el objetivo más corto: si se cumplen menos que el resto, es lo primero que hay que ver
  const g = resumen(filas.filter((c) => c.crit === 0 || c.crit === 1)), o = resumen(filas.filter((c) => c.crit !== 0 && c.crit !== 1));
  if (g.conTiempo >= MIN_CASOS && o.sla !== null && o.sla - g.sla >= 5) pon("riesgo", 99, "sla", `Las alertas más graves cumplen menos: ${txtPct(g.sla)} dentro del SLA`, `${num(g.fuera)} de ${num(g.conTiempo)} casos de criticidad alta o crítica se reportaron tarde; en los demás se cumple el ${txtPct(o.sla)}.`);
  if (v !== null && Math.abs(v) >= 10) pon(v > 0 ? "atencion" : "bien", 60 + Math.min(Math.abs(v), 30), "evolucion", `El volumen ${v > 0 ? "creció" : "bajó"} ${Math.round(Math.abs(v))} %`, `${num(r.total)} casos frente a ${num(a.total)}${p.parcial ? " en los mismos días" : ""}${r.personas ? `: ${num(r.total / r.personas)} por persona que reportó` : ""}.`);
  if (cli === null) {
    const bajos = porCli.map((x) => ({ ...x, r: resumen(x.filas) })).filter((x) => x.r.conTiempo >= MIN_CASOS && r.sla - x.r.sla >= 5).sort((x, y) => y.r.fuera - x.r.fuera);
    if (bajos.length) pon("riesgo", 85, "sla", `${bajos.length === 1 ? `${cod(bajos[0].id)} está` : `${bajos.length} clientes están`} por debajo del cumplimiento general`, `${bajos.slice(0, 4).map((x) => `${cod(x.id)} ${txtPct(x.r.sla)}`).join(", ")}${bajos.length > 4 ? ` y ${bajos.length - 4} más` : ""}, frente a ${txtPct(r.sla)} de toda la operación.`, bajos.length === 1 ? { cli: bajos[0].id } : {});
    const sube = p.antes ? porCli.filter((x) => x.n - x.antes >= MIN_CASOS && x.antes >= 5 && cambio(x.n, x.antes) >= 30).sort((x, y) => y.n - y.antes - x.n + x.antes) : [];
    if (sube.length) pon("atencion", 75, "clientes", `${cod(sube[0].id)} pasó de ${num(sube[0].antes)} a ${num(sube[0].n)} casos`, `Es el mayor aumento del periodo.${sube.length > 1 ? ` También subieron más de 30 %: ${sube.slice(1, 4).map((x) => cod(x.id)).join(", ")}.` : ""}`, { cli: sube[0].id });
    const act = D.clientes.filter((c) => c.activo), vence = act.filter((c) => c.contrato_fin !== null && c.contrato_fin <= D.hoy + D.aviso_contrato).sort((x, y) => x.contrato_fin - y.contrato_fin), sin = act.filter((c) => c.contrato_fin === null).length;
    if (vence.length) pon(vence[0].contrato_fin < D.hoy ? "riesgo" : "atencion", 88, "clientes", `${plural(vence.length, "contrato vencido o por vencer", "contratos vencidos o por vencer")}`, vence.slice(0, 4).map((c) => `${c.codigo} (${txtDia(D, c.contrato_fin, true)})`).join(", ") + ". Estado a hoy.");
    if (sin) pon("atencion", 40, "clientes", `${sin} de ${act.length} clientes activos sin fecha de contrato registrada`, "Sin esa fecha la plataforma no puede avisar los vencimientos. Estado a hoy.");
  }
  const al = agrupar(filas, antes, (c) => c.al)[0], share = pct(al.n, r.total);
  if (share >= 12) pon("atencion", 65 + Math.min(share, 20) / 2, "amenazas", `Una sola alerta es el ${txtPct(share)} de los casos`, `«${D.alertas[al.id]}». Conviene revisar si se puede afinar su regla en el SIEM.`, { al: al.id });
  const fr = franjas(filas).filter((x) => x.r.conTiempo >= MIN_CASOS).sort((x, y) => x.r.sla - y.r.sla), f = fr[0];
  if (fr.length > 1 && fr.at(-1).r.sla - f.r.sla >= 5) pon("atencion", 70, "equipo", `La ${f.nombre} es la franja con menor cumplimiento`, `De ${f.txt} se cumple el ${txtPct(f.r.sla)}; en la ${fr.at(-1).nombre}, el ${txtPct(fr.at(-1).r.sla)}.`);
  const sr = 100 - pct(r.retro, r.total);
  if (sr >= 40) pon("atencion", 55, "resumen", `${txtPct(sr)} de los casos sin respuesta del cliente`, `${num(r.total - r.retro)} casos siguen «Sin retroalimentación».`);
  const ab = D.escalamientos.filter((e) => e.estado !== "RESUELTO" && (cli === null || e.cli === cli)).length;
  if (ab >= 5) pon("atencion", 50, "equipo", `${plural(ab, "escalamiento interno abierto", "escalamientos internos abiertos")}`, "Estado a hoy.");
  const orden = { riesgo: 2, atencion: 1, bien: 0 };
  l.sort((x, y) => orden[y.nivel] - orden[x.nivel] || y.peso - x.peso);
  // caben seis: la mejor noticia siempre entre ellos, para que el balance sea justo
  const malas = l.filter((x) => x.nivel !== "bien"), bien = l.filter((x) => x.nivel === "bien");
  return bien.length ? [...malas.slice(0, 5), ...bien] : malas;
}
