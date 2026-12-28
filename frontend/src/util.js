export const ESTADOS = {
  SIN_RETRO: "Sin retroalimentación",
  CON_RETRO: "Con retroalimentación",
  CERRADO: "Cerrado",
};
export const CRITICIDADES = ["Crítica", "Alta", "Media", "Baja"];
export const ROLES = { N1: "Analista N1", N2: "Analista N2", N3: "Analista N3", ESPECIALISTA: "Especialista", LIDER: "Líder SOC", CISO: "CISO", ADMIN: "Administrador" };
// Gestión de calidad: evaluación que un revisor hace del caso de un N1, de la mejor a la más seria
export const NIVELES_CALIDAD = {
  CONFORME: { nombre: "Conforme", ayuda: "El caso está bien reportado." },
  ACOMPANAMIENTO: { nombre: "Acompañamiento", ayuda: "Está bien, pero conviene orientar al analista." },
  MEJORA: { nombre: "Oportunidad de mejora", ayuda: "Hay algo por mejorar, sin afectar al cliente." },
  NO_CONFORMIDAD: { nombre: "No conformidad", ayuda: "No se cumplió el procedimiento o pudo afectar al cliente." },
};
export const MOTIVOS_CALIDAD = {
  CRITICIDAD: "Criticidad", ANALISIS: "Análisis", EVIDENCIA: "Evidencia", TIEMPO: "Tiempo de notificación",
  CLIENTE: "Datos del cliente", REDACCION: "Redacción", PROCEDIMIENTO: "Procedimiento", OTRO: "Otro",
};
export const REVISIONES = { PENDIENTE: "Por revisar", REVISADO: "Revisado", OBSERVADO: "Devuelto" };

// Las fechas se muestran y se escriben en hora de Colombia (UTC−5, sin horario de verano), sin importar la zona del equipo
export const ZONA = "America/Bogota";
const fmtFecha = new Intl.DateTimeFormat("es-CO", { day: "2-digit", month: "short", year: "numeric", timeZone: ZONA });
const fmtFechaHora = new Intl.DateTimeFormat("es-CO", {
  day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: ZONA,
});
const fmtIso = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: ZONA });
/** Fecha AAAA-MM-DD de Colombia (para filtros de fecha). */
export const isoCol = (d) => fmtIso.format(new Date(d)).slice(0, 10);
const fmtNum = new Intl.NumberFormat("es-CO");

export const fecha = (v) => (v ? fmtFecha.format(new Date(v)) : "—");
export const fechaHora = (v) => (v ? fmtFechaHora.format(new Date(v)) : "—");
export const num = (v) => (v === null || v === undefined ? "—" : fmtNum.format(v));

export function duracion(min) {
  if (min === null || min === undefined) return "—";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Objetivos por criticidad en una línea: «Crítica 35 min · Alta 45 min · Media 2 h · Baja 4 h». */
export const textoSla = (o) => Object.entries(o || {}).map(([c, m]) => `${c} ${duracion(m)}`).join(" · ");

/** Date -> valor de <input type="datetime-local"> en hora de Colombia. */
export const aInputLocal = (d) => (d ? fmtIso.format(new Date(d)).replace(" ", "T") : "");
/** Valor de <input type="datetime-local"> (hora de Colombia) -> ISO. */
export const deInputLocal = (s) => (s ? new Date(`${s.length === 16 ? `${s}:00` : s}-05:00`).toISOString() : null);

/** Texto sin tildes y en minúsculas, para búsquedas. */
export const clave = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Copia HTML enriquecido (para pegar en Outlook) con texto plano de respaldo. */
export async function copiarHtml(html, texto) {
  try {
    if (window.ClipboardItem && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([texto], { type: "text/plain" }),
      })]);
      return true;
    }
  } catch { /* se intenta el método alternativo */ }
  // Sitios http sin HTTPS: se usa una selección temporal
  const div = document.createElement("div");
  div.innerHTML = html;
  div.style.cssText = "position:fixed;left:-9999px;top:0";
  document.body.appendChild(div);
  const rango = document.createRange();
  rango.selectNodeContents(div);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(rango);
  const ok = document.execCommand("copy");
  sel.removeAllRanges();
  div.remove();
  return ok;
}

export async function copiarTexto(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch { /* alternativo */ }
  const ta = document.createElement("textarea");
  ta.value = texto;
  ta.style.cssText = "position:fixed;left:-9999px";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  return ok;
}

export const ESTADOS_GLPI = { 1: "Nuevo", 2: "En curso (asignado)", 3: "En curso (planificado)", 4: "En espera", 5: "Resuelto", 6: "Cerrado", 10: "Aprobación" };

let _glpi = null;
/** Estado de la integración GLPI (se consulta una vez por sesión). */
/** Tras cambiar la configuración se vuelve a consultar. */
export function olvidarGlpi() { _glpi = null; }
export function infoGlpi(api) {
  if (!_glpi) _glpi = api("/glpi/estado").catch(() => ({ activo: false }));
  return _glpi;
}

/** Niveles de los escalamientos. La fábrica es externa (fabricante o proveedor): no tiene usuarios. */
export const NIVELES = { N1: "N1", N2: "N2", N3: "N3", ESPECIALISTA: "Especialistas", FABRICA: "Fábrica" };
export const NIVEL_QUE = { N1: "Primer contacto", N2: "Diagnóstico avanzado", N3: "Ingeniería e infraestructura", ESPECIALISTA: "Consultores y expertos", FABRICA: "Fabricante o proveedor" };
export const nombreNivel = (n) => NIVELES[n] || ROLES[n] || n;
/** Lo que pasó en un escalamiento y la persona no ha leído: «Ana resolvió ESC-0001». */
export const NOVEDADES = { resuelto: "resolvió", devuelto: "pide información en", comentario: "comentó en", escalado: "pasó a otro nivel", asignado: "le escaló", respondido: "respondió en" };
