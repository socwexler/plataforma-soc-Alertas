/** Gráficas de la presentación gerencial. El texto de `data-tip` sale al pasar el mouse o con el teclado (Tooltip en Gerencial.jsx). */
import { DIAS_SEMANA, pct, txtPct } from "./calculo";

const num = (n) => Math.round(n).toLocaleString("es-CO");
/** Tope «redondo» del eje. */
const tope = (m) => { if (m <= 4) return 4; const b = 10 ** Math.floor(Math.log10(m)); return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((x) => x * b).find((x) => x >= m); };
/** Rectángulo con las puntas de arriba redondeadas. */
const barra = (x, y, w, h, r = 4) => { r = Math.min(r, w / 2, h); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; };
const accion = (f) => (f ? { onClick: f, tabIndex: 0, role: "button", onKeyDown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), e.stopPropagation(), f()) } : {});

/** Columnas en el tiempo. datos: [{ id, etiqueta, partes: [{ n, clase }], tip, marcada, tenue, alPulsar }] */
export function Columnas({ datos, ancho, alto, valores, cada = 1 }) {
  const izq = 58, base = alto - 38, arriba = valores ? 34 : 12, max = tope(Math.max(1, ...datos.map((d) => d.partes.reduce((s, p) => s + p.n, 0))));
  const paso = (ancho - izq) / datos.length, w = Math.min(paso * 0.66, 64), Y = (v) => base - (v / max) * (base - arriba);
  return (
    <svg className="g-svg" viewBox={`0 0 ${ancho} ${alto}`} width={ancho} height={alto}>
      {[0, 0.5, 1].map((t) => <g key={t}><line className="g-grilla" x1={izq} x2={ancho} y1={Y(max * t)} y2={Y(max * t)} /><text className="g-eje" x={izq - 12} y={Y(max * t) + 6} textAnchor="end">{num(max * t)}</text></g>)}
      {datos.map((d, i) => {
        const cx = izq + paso * (i + 0.5), total = d.partes.reduce((s, p) => s + p.n, 0); let y = base;
        return (
          <g key={d.id} className={`g-col ${d.alPulsar ? "pulsa" : ""} ${d.tenue ? "tenue" : ""} ${d.marcada ? "marcada" : ""}`} data-tip={d.tip} {...accion(d.alPulsar)}>
            <rect className="g-zona" x={izq + paso * i} y={arriba - 10} width={paso} height={base - arriba + 48} />
            {d.partes.map((p, k) => { if (!p.n) return null; const h = Math.max((p.n / max) * (base - arriba) - (k && y < base ? 2 : 0), 1); y -= h + (k && y < base ? 2 : 0); return <path key={k} className={p.clase} d={barra(cx - w / 2, y, w, h, k === d.partes.length - 1 || !d.partes.slice(k + 1).some((q) => q.n) ? 4 : 0)} />; })}
            {valores && total > 0 && <text className="g-valor" x={cx} y={y - 10} textAnchor="middle">{num(total)}</text>}
            {i % cada === 0 && <text className="g-eje" x={cx} y={alto - 8} textAnchor="middle">{d.etiqueta}</text>}
          </g>);
      })}
    </svg>);
}

/** Línea de porcentajes, alineada con las columnas de arriba. datos: [{ id, v, tip, marcada, tenue, alPulsar }] */
export function Linea({ datos, ancho, alto }) {
  const izq = 58, vs = datos.map((d) => d.v).filter((v) => v !== null), min = Math.max(0, Math.floor((Math.min(...vs, 100) - 6) / 10) * 10), base = alto - 14, arriba = 40;
  const paso = (ancho - izq) / datos.length, X = (i) => izq + paso * (i + 0.5), Y = (v) => base - ((v - min) / (100 - min || 1)) * (base - arriba);
  const pts = datos.map((d, i) => [X(i), d.v === null ? null : Y(d.v)]); let trazo = "";
  pts.forEach(([x, y], i) => { if (y !== null) trazo += `${i && pts[i - 1][1] !== null ? "L" : "M"}${x},${y}`; });
  return (
    <svg className="g-svg" viewBox={`0 0 ${ancho} ${alto}`} width={ancho} height={alto}>
      {[min, 100].map((v) => <g key={v}><line className="g-grilla" x1={izq} x2={ancho} y1={Y(v)} y2={Y(v)} /><text className="g-eje" x={izq - 12} y={Y(v) + 6} textAnchor="end">{v} %</text></g>)}
      <path className="g-linea" d={trazo} />
      {datos.map((d, i) => d.v !== null && (
        <g key={d.id} className={`g-col ${d.alPulsar ? "pulsa" : ""} ${d.tenue ? "tenue" : ""} ${d.marcada ? "marcada" : ""}`} data-tip={d.tip} {...accion(d.alPulsar)}>
          <rect className="g-zona" x={izq + paso * i} y={0} width={paso} height={alto} />
          <circle className="g-punto" cx={X(i)} cy={Y(d.v)} r={d.marcada ? 9 : 6} /><text className="g-valor" x={X(i)} y={Y(d.v) - 18} textAnchor="middle">{txtPct(d.v)}</text>
        </g>))}
    </svg>);
}

/** Barras horizontales. filas: [{ id, nombre, n, texto, nota, tono, tip, activa, alPulsar }] */
export function Barras({ filas, compacta, max: m }) {
  const max = m || Math.max(1, ...filas.map((f) => f.n));
  return (
    <div className={`g-barras ${compacta ? "compacta" : ""}`}>
      {filas.map((f) => (
        <div key={f.id} className={`g-fila ${f.alPulsar ? "pulsa" : ""} ${f.activa ? "activa" : ""}`} data-tip={f.tip} aria-pressed={f.alPulsar ? !!f.activa : undefined} {...accion(f.alPulsar)}>
          <span className="g-nombre">{f.nombre}</span>
          <span className="g-pista"><i className={f.tono || ""} style={{ width: `${Math.max((f.n / max) * 100, f.n ? 0.8 : 0)}%` }} /></span>
          <b>{f.texto ?? num(f.n)}</b>
          {f.nota !== undefined && <span className={`g-nota ${f.tonoNota || ""}`}>{f.nota}</span>}
        </div>))}
    </div>);
}

/** Semana × hora. modo «carga»: cuántos casos; «sla»: porcentaje fuera del objetivo (con menos de 5 casos no se pinta). */
export function Calor({ celdas, modo }) {
  const v = celdas.map((c) => (modo === "carga" ? c.n : c.t >= 5 ? pct(c.fuera, c.t) : null)), max = Math.max(1, ...v.map((x) => x || 0));
  return (
    <div className={`g-calor ${modo}`}>
      <span />{Array.from({ length: 24 }, (_, h) => <span key={h} className="g-eje">{h % 3 === 0 ? String(h).padStart(2, "0") : ""}</span>)}
      {DIAS_SEMANA.map((d, i) => [
        <span key={d} className="g-dia">{d.slice(0, 3)}</span>,
        ...Array.from({ length: 24 }, (_, h) => { const k = i * 24 + h, c = celdas[k], x = v[k];
          return <i key={k} className={x === null ? "poco" : ""} style={x ? { "--f": `${Math.round(8 + (x / max) * 92)}%` } : undefined}
            data-tip={`${d}, ${String(h).padStart(2, "0")}:00 a ${String(h).padStart(2, "0")}:59\n${num(c.n)} ${c.n === 1 ? "caso" : "casos"}${c.t ? `\n${c.fuera} fuera del SLA (${txtPct(pct(c.fuera, c.t))})` : ""}`} />; })])}
    </div>);
}
