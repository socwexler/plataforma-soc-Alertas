/** Pantallas del SOC: tres vistas a pantalla completa que rotan solas y se actualizan cada 15 segundos.
 *  Se abre con /pantalla#pan_… (enlace de solo lectura) o /pantalla#ver=ID (vista previa del administrador, con su sesión). */
import TIERRA from "./tierra.js";

const $ = (s, r = document) => r.querySelector(s);
const CADA = 15000, DIA = 864e5, COL = { pais: "Colombia", lat: 4.6, lon: -74.1 };
const CRIT = ["Crítica", "Alta", "Media", "Baja"], COLOR = { "Crítica": "#ff1f4b", Alta: "#ff7a1a", Media: "#ffc21a", Baja: "#3ddc97", Sin: "#7b849b" };
const VISTAS = { mapa: ["Mapa de amenazas", ["Mapa", " de amenazas"]], operacion: ["Operación en vivo", ["", "Operación ", "en vivo"]], pulso: ["Pulso de amenazas", ["Pulso", " de amenazas"]] };
const llave = decodeURIComponent(location.hash.slice(1)), previa = /^ver=(\d+)$/.exec(llave)?.[1];

let D = null, desfase = 0, falla = 0, esc = 1;
const E = { v: "mapa", pausa: false, vis: false /* lo que muestra */, pide: false /* modo visitas pedido en esta pantalla */, cli: null, son: false, t0: performance.now(), tact: -1, abierta: Date.now(), vistos: null, criticas: null, cola: [], usoFiltro: 0 };
const ahora = () => Date.now() + desfase, k = (c) => c || "Sin", acota = (x, a, b) => Math.max(a, Math.min(b, x));

// ---------- formato (todo en hora de Colombia)
const TZ = { timeZone: "America/Bogota" };
const num = (n) => Math.round(n).toLocaleString("es-CO"), pct = (x) => Math.floor(x + 1e-9) + " %";
const hhmm = (t) => new Date(t).toLocaleTimeString("es-CO", { ...TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const diaDe = (t) => new Date(t).toLocaleDateString("en-CA", TZ), corto = (t) => new Date(t).toLocaleDateString("es-CO", { ...TZ, day: "2-digit", month: "2-digit" });
const cuando = (t) => (diaDe(t) === diaDe(ahora()) ? hhmm(t) : corto(t));
const reloj = (s) => { const a = Math.ceil(Math.abs(s)), h = Math.floor(a / 3600), m = Math.floor((a % 3600) / 60); return h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : h ? `${h}:${String(m).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}` : `${m}:${String(a % 60).padStart(2, "0")}`; };

// ---------- ayudas de dibujo
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h) e.innerHTML = h; return e; };   // h: solo plantillas fijas; los datos van con textContent
const anim = new Map();
function cuenta(e, v, fmt = num) { const a = anim.get(e); if (a && a.a === v && a.fmt === fmt) return; anim.set(e, { de: a ? a.x : 0, a: v, t: performance.now(), x: a ? a.x : 0, fmt }); }
function pasoCuentas(t) {
  for (const [e, a] of anim) {
    if (a.fin) { if (!e.isConnected) anim.delete(e); continue; }
    const p = acota((t - a.t) / 1100, 0, 1); a.x = a.de + (a.a - a.de) * (1 - (1 - p) ** 4); e.textContent = a.fmt(a.x); a.fin = p === 1;
  }
}
const quita = (f, ms) => setTimeout(() => f.remove(), ms);
/** Lista con filas que se mueven a su nuevo lugar. */
function filas(cont, datos, alto, clave, crea, pone, lado = 0) {
  const m = (cont._m ||= new Map()), vivos = new Set();
  datos.forEach((d, i) => {
    const c = clave(d), y = `translateY(${i * alto}px)`; vivos.add(c); let f = m.get(c);
    if (!f) { f = el("div", "fila"); f.append(crea(d)); f.style.opacity = 0; f.style.transform = y + (lado ? ` translateX(${lado}px)` : ""); cont.append(f); m.set(c, f); f.getBoundingClientRect(); }
    f.style.opacity = 1; f.style.transform = y; pone(f.firstChild, d, i);
  });
  for (const [c, f] of m) if (!vivos.has(c)) { m.delete(c); f.style.opacity = 0; f.style.transform = `translateY(${datos.length * alto}px)`; quita(f, 900); }
}

// ---------- datos del servidor
let pidiendo = null;
async function trae() {
  const q = new URLSearchParams(); if (E.pide) q.set("visitas", "true"); if (E.cli) q.set("cliente", E.cli);
  const marca = (pidiendo = {}), s = q.toString(), h = {};
  let ruta = "/api/pantalla/datos"; if (previa) { ruta = `/api/pantallas/${previa}/datos`; try { h.Authorization = "Bearer " + localStorage.getItem("soc_token"); } catch { /* sin almacenamiento */ } } else h["X-Pantalla"] = llave.replace(/[^\x21-\x7e]/g, "");
  try {
    const r = await fetch(ruta + (s ? "?" + s : ""), { headers: h, cache: "no-store" });
    if (marca !== pidiendo) return;   // cambió el filtro mientras respondía
    if (r.status === 401 || r.status === 403 || r.status === 404) return bloquea(previa ? "No se puede ver esta pantalla" : "Este enlace no es válido", previa ? "Ingrese a la plataforma como Líder o administrador y ábrala otra vez desde Configuración." : "La pantalla está deshabilitada o tiene un enlace nuevo. Pídalo en Configuración → Pantallas del SOC.");
    if (r.status === 422 && E.cli) { E.cli = null; return trae(); }
    if (!r.ok) throw new Error(r.status);
    recibe(await r.json());
  } catch { if (marca === pidiendo) { falla ||= Date.now(); if (!D) bloquea("Sin conexión con la plataforma", "Se vuelve a intentar cada 15 segundos."); avisa(); } }
}
function bloquea(t, p) { $("#m-t").textContent = t; $("#m-p").textContent = p; $("#mensaje").hidden = false; D = null; E.vistos = E.criticas = null; }
function avisa() { $("#aviso").textContent = falla ? `Sin conexión desde las ${hhmm(falla + desfase)}` : previa ? "Vista previa" : ""; }

function recibe(d) {
  const primera = !D; D = d; falla = 0; desfase = Date.parse(d.ahora) - Date.now(); $("#mensaje").hidden = true; avisa();
  if (primera) { E.abierta = Date.now(); }
  const vis = d.visitas; document.body.classList.toggle("sin-sla", !d.operacion.sla); document.body.classList.toggle("sin-relojes", vis || !d.operacion.bandeja); E.vis = vis;
  const lista = d.pantalla.vistas.filter((v) => VISTAS[v]), nav = $("#nav");
  if (nav.dataset.v !== lista.join()) {
    nav.dataset.v = lista.join(); nav.replaceChildren(...lista.map((v) => { const b = el("button", "nav", "<span></span><i></i>"); b.firstChild.textContent = VISTAS[v][0]; b.dataset.v = v; b.onclick = () => ir(v); return b; }));
    if (primera || !lista.includes(E.v)) return ir(lista[0]), novedades(primera);
  }
  pinta(); novedades(primera);
}

/** Casos nuevos (arco en el globo) y alertas críticas recién llegadas. En la primera respuesta nada es «nuevo». */
function novedades(primera) {
  const clave = `${E.vis}|${E.cli}`, ids = [...D.mapa.recientes, ...D.operacion.ultimos];
  if (primera || E.clave !== clave) { E.clave = clave; E.vistos = new Set(ids.map((c) => c.id)); E.nuevos = []; E.repaso = 0; }
  else for (const c of [...D.operacion.ultimos, ...D.mapa.recientes].reverse()) if (!E.vistos.has(c.id)) { E.vistos.add(c.id); E.nuevos.push(c); }
  if (!E.criticas) E.criticas = new Set(D.criticas.map((c) => c.id));
  else for (const c of D.criticas) if (!E.criticas.has(c.id)) { E.criticas.add(c.id); if (D.pantalla.alerta_critica) E.cola.push(c); }
  sigueCritica();
}

// ---------- paneles
let foco = null, golpe = null;
function pinta() {
  if (!D) return;
  const { mapa: M, operacion: O, pulso: P } = D, cl = D.clientes.find((c) => c.id === D.cliente);
  $("#filtro").textContent = cl && !D.pantalla.cliente_fijo ? `Solo ${cl.nombre}` : cl ? cl.nombre : ""; $("#b-cli").hidden = D.pantalla.cliente_fijo; $("#b-vis").hidden = D.pantalla.visitas; $("#b-cri").hidden = !D.pantalla.alerta_critica;
  if (E.v === "mapa") {
    cuenta($("#g-fuera"), M.fuera); cuenta($("#g-total"), M.total); cuenta($("#g-paises"), M.paises.length); const cp = M.paises;
    filas($("#paises"), cp.slice(0, 9), 84, (x) => x.pais, (x) => { const b = el("button", "pais", '<span class="p"></span><span class="t"></span><span class="n"></span><i><b></b></i>'); b.onclick = () => { foco = foco?.p.pais === x.pais ? null : { p: x, t: performance.now() }; pinta(); }; $(".t", b).textContent = x.pais; return b; },
      (b, x, i) => { $(".p", b).textContent = i + 1; cuenta($(".n", b), x.total); $("i b", b).style.transform = `scaleX(${x.total / cp[0].total})`; b.classList.toggle("sel", foco?.p.pais === x.pais); b.classList.toggle("golpe", golpe === x.pais); });
    vacia($("#paises"), !cp.length, "Sin casos con país en los últimos 30 días"); $("#ultimo").hidden = !E.ult && !M.recientes.length;
  } else if (E.v === "operacion") {
    $("#t-pend").textContent = O.bandeja ? "Alertas por tratar" : "Casos en 30 días"; $("#p-pend").classList.toggle("aten", O.bandeja && O.por_tratar > 0);
    cuenta($("#k-pend"), O.bandeja ? O.por_tratar : M.total); cuenta($("#k-hoy"), O.hoy); cuenta($("#k-cli"), D.cliente ? 1 : D.clientes.length); cuenta($("#k-pa"), M.paises.length);
    if (O.sla) { if (O.sla.con_tiempo) cuenta($("#k-sla"), (100 * O.sla.dentro) / O.sla.con_tiempo, pct); else { anim.delete($("#k-sla")); $("#k-sla").textContent = "--"; } }
    aros();
    const cr = $("#crit"), ks = CRIT, mx = Math.max(1, ...ks.map((c) => O.criticidad[c]));
    if (!cr.firstChild) ks.forEach((c) => { const f = el("div", "barrah " + c, '<span></span><i><b></b></i><span class="n"></span>'); f.firstChild.textContent = c; cr.append(f); });
    ks.forEach((c, i) => { $("b", cr.children[i]).style.transform = `scaleX(${O.criticidad[c] / mx})`; cuenta($(".n", cr.children[i]), O.criticidad[c]); });
    $("#feed-n").textContent = cl ? cl.nombre : "todos los clientes";
    filas($("#feed"), O.ultimos, 96, (c) => c.id, (c) => el("div", "caso nuevo " + k(c.criticidad), '<span class="h"></span><div style="min-width:0"><b></b><small></small></div><span class="tag"></span>'),
      (f, c) => { f.className = "caso nuevo " + k(c.criticidad); $(".h", f).textContent = cuando(c.t); $("b", f).textContent = c.alerta; $("small", f).textContent = [c.cliente, c.paises.map((p) => p.pais).join(", ")].filter(Boolean).join(" · "); $(".tag", f).textContent = c.criticidad || "Sin dato"; }, 120);
    vacia($("#feed"), !O.ultimos.length, "Sin casos en los últimos 30 días");
  } else {
    const max = Math.max(1, P.alertas[0]?.actual || 1), ver = E.tact < 0 ? P.alertas.slice(0, 7) : [...P.alertas].sort((a, b) => b.tacticas.includes(E.tact) - a.tacticas.includes(E.tact)).slice(0, 7);
    filas($("#tipos"), ver, 80, (x) => x.alerta, (x) => { const f = el("div", "tipo", '<span class="t"></span><span class="n"></span><span class="v"></span><i><b></b></i>'); $(".t", f).textContent = x.alerta; return f; },
      (f, x) => { cuenta($(".n", f), x.actual); const v = x.anterior ? Math.round((100 * (x.actual - x.anterior)) / x.anterior) : null, s = $(".v", f); s.textContent = v === null ? "nueva" : v > 0 ? `▲ ${num(v)} %` : v < 0 ? `▼ ${-v} %` : "igual"; s.className = "v " + (v === null || v > 0 ? "sube" : v < 0 ? "baja" : "igual"); $("i b", f).style.transform = `scaleX(${x.actual / max})`; f.classList.toggle("apaga", E.tact >= 0 && !x.tacticas.includes(E.tact)); });
    vacia($("#tipos"), !ver.length, "Sin casos en los últimos 30 días");
    const o = P.tacticas.map((t) => ({ n: t.nombre, d: t.actual - t.anterior })).sort((a, b) => b.d - a.d), g = o[0], b = o[o.length - 1], txt = (n, q) => `${num(Math.abs(n))} ${Math.abs(n) === 1 ? "caso" : "casos"} ${q}`;
    $("#d-sube").textContent = g?.d > 0 ? g.n : "Ninguna"; $("#d-sube-v").textContent = g?.d > 0 ? "▲ " + txt(g.d, "más") : ""; $("#d-baja").textContent = b?.d < 0 ? b.n : "Ninguna"; $("#d-baja-v").textContent = b?.d < 0 ? "▼ " + txt(b.d, "menos") : "";
  }
}
function vacia(cont, si, t) { let z = cont.parentNode.querySelector(".nada"); if (si && !z) { z = el("div", "nada"); z.textContent = t; cont.parentNode.append(z); } else if (!si && z) z.remove(); }

const C = 2 * Math.PI * 84;
/** Relojes del SLA de las alertas por tratar. Las que ya no vienen del servidor se reportaron (o se cerraron en GLPI). */
function aros() {
  const O = D.operacion; if (!O.pendientes || !O.bandeja) return; const cont = $("#aros"), m = (cont._m ||= new Map()), l = O.pendientes.slice(0, 4), v = new Set(), t = ahora();
  for (const a of l) v.add(a.id);
  for (const [c, f] of m) if (!v.has(c)) { m.delete(c); cont._salen = (cont._salen || 0) + 1; f.className += " lista"; $(".n", f).textContent = "Atendida"; $(".n", f).style.fontSize = "28px"; $(".s", f).textContent = ""; setTimeout(() => { f.style.opacity = 0; f.style.transform += " translateY(-40px)"; quita(f, 800); setTimeout(() => { cont._salen--; }, 500); }, 1800); }
  l.forEach((a, i) => {
    let f = m.get(a.id); if (cont._salen) { if (!f) return; i = f._i; }   // los demás se corren cuando la atendida ya salió
    if (!f) { f = el("div", "aro", `<svg viewBox="0 0 186 186"><circle class="f" cx="93" cy="93" r="84"/><circle class="v" cx="93" cy="93" r="84" stroke-dasharray="${C}"/></svg><div class="n"></div><div class="s"></div><h3></h3><p></p>`); f.style.opacity = 0; f.style.transform = "translateX(1080px)"; cont.append(f); m.set(a.id, f); f.getBoundingClientRect(); }
    const r = (Date.parse(a.vence) - t) / 1000, tot = a.minutos * 60; f._i = i; f.style.opacity = 1; f.style.transform = `translateX(${i * 270}px)`; f.className = `aro ${a.criticidad} ${r < 0 ? "vencida" : r < Math.max(180, tot * 0.2) ? "urge" : ""}`;
    $(".v", f).style.strokeDashoffset = r < 0 ? 0 : C * (1 - acota(r / tot, 0, 1)); $(".n", f).textContent = (r < 0 ? "−" : "") + reloj(r); $(".n", f).style.fontSize = Math.abs(r) >= 3600 ? "32px" : ""; $(".s", f).textContent = r < 0 ? "vencida" : a.en_gestion ? "en gestión" : a.criticidad; $("h3", f).textContent = a.titulo; $("p", f).textContent = a.cliente;
  });
  let z = $(".vacio", cont.parentNode); if (!l.length && !cont._salen && !z) { z = el("div", "vacio"); z.textContent = "Sin alertas por tratar"; cont.parentNode.append(z); } else if (l.length && z) z.remove();
  $("#k-prox").textContent = l.length ? (Date.parse(l[0].vence) < t ? "Vencida" : reloj((Date.parse(l[0].vence) - t) / 1000)) : "--"; $("#k-prox").style.fontSize = $("#k-prox").textContent.length > 6 ? "66px" : "";
}

// ---------- mapa: los casos nuevos salen primero; si no hay, se repasan los más recientes
const arcos = [];
function muestra(c, nuevo) {
  E.ult = c; const u = $("#ult"); u.innerHTML = '<div class="q"><span class="tag"></span><span class="h"></span></div><h3></h3><div class="r"><b class="o"></b><span>→</span><b class="d"></b></div>'; u.className = ""; u.getBoundingClientRect(); u.className = "entra";
  $("#ultimo").hidden = false; $("#ultimo").style.setProperty("--k", COLOR[k(c.criticidad)]); const g = $(".tag", u); g.className = "tag " + k(c.criticidad); g.textContent = c.criticidad || "Sin dato";
  $(".h", u).textContent = nuevo ? `Caso nuevo · ${hhmm(c.t)}` : `Caso del ${corto(c.t)} · ${hhmm(c.t)}`; $("h3", u).textContent = c.alerta; $(".o", u).textContent = c.paises.length ? c.paises.map((p) => p.pais).join(", ") : "Sin país"; $(".d", u).textContent = c.cliente;
  const t = performance.now(); c.paises.forEach((p, i) => arcos.push({ p, c: k(c.criticidad), t: t + i * 350 })); if (!c.paises.length) return;
  golpe = c.paises[0].pais; cam.obj = c.paises[0]; cam.t = t; pinta(); setTimeout(() => { golpe = null; pinta(); }, 3500);
}
function pasoMapa() {
  if (!D || E.v !== "mapa" || document.hidden || enCritica()) return;
  if (E.nuevos.length) return muestra(E.nuevos.shift(), true);
  const r = D.mapa.recientes; if (r.length) muestra(r[E.repaso++ % r.length], false);
}

// ---------- alerta crítica
const enCritica = () => $("#critica").classList.contains("on");
function sigueCritica() { if (E.cola.length && !enCritica()) critica(E.cola.shift()); }
function critica(c) {
  $("#c-k").textContent = c.tipo === "prueba" ? "Prueba de alerta crítica" : c.tipo === "alerta" ? "Alerta crítica por reportar" : "Caso crítico reportado"; $("#c-t").textContent = c.titulo || "Atención del equipo SOC"; $("#c-o").textContent = c.pais || ""; $("#c-o").hidden = !c.pais; $("#c-f").style.display = c.pais ? "" : "none"; $("#c-t").style.fontSize = $("#c-t").textContent.length > 80 ? "56px" : $("#c-t").textContent.length > 36 ? "78px" : ""; $("#c-d").textContent = c.cliente || "";
  $("#c-x").textContent = c.tipo === "prueba" ? "Así se verá cuando entre una alerta de criticidad crítica" : ""; $("#critica").classList.add("on"); if (E.son) pito(); clearTimeout(critica.t); critica.t = setTimeout(finCritica, 9000);
}
function finCritica() { if (!enCritica()) return; clearTimeout(critica.t); $("#critica").classList.remove("on"); setTimeout(sigueCritica, 800); }
let au;
function pito() { au ||= new AudioContext(); au.resume(); [0, 0.28, 0.56].forEach((d, i) => { const o = au.createOscillator(), g = au.createGain(), t = au.currentTime + d; o.frequency.value = [660, 880, 1100][i]; o.connect(g).connect(au.destination); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25); o.start(t); o.stop(t + 0.27); }); }

// ---------- globo
const R = Math.PI / 180, dots = [];
{ let lat = 77.25; for (const f of TIERRA) { const paso = 360 / Math.max(1, Math.round((360 * Math.cos(lat * R)) / 1.5)); for (const [a, n] of f) for (let i = a; i < a + n; i++) dots.push([Math.sin(lat * R), Math.cos(lat * R), (-180 + (i + 0.5) * paso) * R]); lat -= 1.5; } }
const cam = { lon: -60, lat: 16, obj: null, t: -1e9, man: 0 }, gc = $("#globo"), GX = gc.getContext("2d"), RG = 400;
const vec = (la, lo) => [Math.cos(la * R) * Math.cos(lo * R), Math.cos(la * R) * Math.sin(lo * R), Math.sin(la * R)], VC = vec(COL.lat, COL.lon);
let s0, c0, l0;
const proy = (v, h = 1) => { const cl = Math.cos(l0), sl = Math.sin(l0), x = -v[0] * sl + v[1] * cl, q = v[0] * cl + v[1] * sl; return [x * h, (c0 * v[2] - s0 * q) * h, (s0 * v[2] + c0 * q) * h]; };
const disco = (x, y, r) => { GX.beginPath(); GX.arc(x, y, r, 0, 7); };
function globo(t, dt) {
  const kk = gc.width / 940; GX.setTransform(kk, 0, 0, kk, 0, 0); GX.clearRect(0, 0, 940, 940); GX.translate(470, 470);
  // la cámara sigue el caso que se muestra; sin nada, se mece alrededor de América
  let ol = -58 + 34 * Math.sin(t / 11000), oa = 16; const f = foco && t - foco.t < 15000 ? foco.p : null; if (foco && !f) { foco = null; pinta(); }
  if (f) { ol = f.lon; oa = f.lat * 0.5; } else if (cam.obj && t - cam.t < 6000) { ol = acota(COL.lon + acota(cam.obj.lon - COL.lon, -160, 175) * 0.42, -115, -8); oa = acota((cam.obj.lat + COL.lat) / 2, -8, 26); }
  if (t > cam.man) { const v = 1 - Math.exp(-dt / 1100); cam.lon += (ol - cam.lon) * v; cam.lat += (oa - cam.lat) * v; }
  l0 = cam.lon * R; s0 = Math.sin(cam.lat * R); c0 = Math.cos(cam.lat * R);
  let g = GX.createRadialGradient(0, 0, RG * 0.94, 0, 0, RG * 1.17); g.addColorStop(0, "rgba(76,125,255,.42)"); g.addColorStop(0.3, "rgba(76,125,255,.13)"); g.addColorStop(1, "rgba(76,125,255,0)"); GX.fillStyle = g; disco(0, 0, RG * 1.17); GX.fill();
  g = GX.createRadialGradient(-130, -170, 40, 0, 0, RG); g.addColorStop(0, "#14224a"); g.addColorStop(0.65, "#0a1228"); g.addColorStop(1, "#070b1a"); GX.fillStyle = g; disco(0, 0, RG); GX.fill(); GX.strokeStyle = "rgba(130,165,255,.55)"; GX.lineWidth = 1.5; GX.stroke();
  const cubos = [[], [], [], []];
  for (const d of dots) { const dl = d[2] - l0, q = d[1] * Math.cos(dl), z = s0 * d[0] + c0 * q; if (z > 0.02) cubos[z > 0.75 ? 3 : z > 0.5 ? 2 : z > 0.25 ? 1 : 0].push(d[1] * Math.sin(dl) * RG, -(c0 * d[0] - s0 * q) * RG); }
  cubos.forEach((b, i) => { GX.fillStyle = ["rgba(104,136,214,.35)", "rgba(116,150,232,.55)", "rgba(130,163,245,.75)", "rgba(150,180,255,.92)"][i]; const w = 2.6 + i * 0.7; for (let j = 0; j < b.length; j += 2) GX.fillRect(b[j] - w / 2, b[j + 1] - w / 2, w, w); });
  const cp = D?.mapa.paises || [], max = cp[0]?.total || 1;
  for (const x of cp) { const p = proy(vec(x.lat, x.lon)); if (p[2] < 0.05) continue; GX.fillStyle = "rgba(255,0,61,.24)"; disco(p[0] * RG, -p[1] * RG, (5 + 17 * Math.sqrt(x.total / max)) * (1 + 0.13 * Math.sin(t / 420 + x.lon))); GX.fill(); GX.fillStyle = "#ff5b7d"; disco(p[0] * RG, -p[1] * RG, 4); GX.fill(); }
  const pc = proy(VC);
  if (pc[2] > 0) { for (let i = 0; i < 3; i++) { const q = (t / 2400 + i / 3) % 1; GX.strokeStyle = `rgba(255,255,255,${0.6 * (1 - q)})`; GX.lineWidth = 2; disco(pc[0] * RG, -pc[1] * RG, 7 + 42 * q); GX.stroke(); } GX.fillStyle = "#fff"; disco(pc[0] * RG, -pc[1] * RG, 7); GX.fill(); }
  for (let i = arcos.length - 1; i >= 0; i--) if (t - arcos[i].t > 5200) arcos.splice(i, 1);
  GX.lineCap = "round";
  for (const a of arcos) {
    if (t < a.t) continue;
    const A = (a.v ||= vec(a.p.lat, a.p.lon)), om = Math.max(0.01, Math.acos(acota(A[0] * VC[0] + A[1] * VC[1] + A[2] * VC[2], -1, 1))), q = (t - a.t) / 2300, sale = acota((t - a.t - 3600) / 1500, 0, 1), s = Math.sin(om);
    const pt = (u) => { const m = Math.sin((1 - u) * om) / s, n = Math.sin(u * om) / s; return proy([A[0] * m + VC[0] * n, A[1] * m + VC[1] * n, A[2] * m + VC[2] * n], 1 + 0.12 * om * Math.sin(Math.PI * u)); }, seVe = (p) => p[2] > 0 || Math.hypot(p[0], p[1]) > 1;
    const fin = Math.min(1, q); let ant = null; GX.strokeStyle = COLOR[a.c]; GX.lineWidth = 3.4;
    for (let j = 0; j <= 60 * fin; j++) { const u = j / 60, p = pt(u); if (ant && seVe(p)) { GX.globalAlpha = (q < 1 ? 0.2 + 0.8 * Math.max(0, 1 - (fin - u) * 3) : 0.75) * (1 - sale); GX.beginPath(); GX.moveTo(ant[0] * RG, -ant[1] * RG); GX.lineTo(p[0] * RG, -p[1] * RG); GX.stroke(); } ant = p; }
    if (q < 1) { const p = pt(fin); if (seVe(p)) { GX.globalAlpha = 1; GX.shadowColor = COLOR[a.c]; GX.shadowBlur = 26; GX.fillStyle = "#fff"; disco(p[0] * RG, -p[1] * RG, 7); GX.fill(); GX.shadowBlur = 0; } }
    else if (pc[2] > 0) { const z = Math.min(1, (q - 1) * 1.6); GX.globalAlpha = 1 - z; GX.lineWidth = 6; disco(pc[0] * RG, -pc[1] * RG, 10 + 95 * z); GX.stroke(); }
    GX.globalAlpha = 1;
  }
  const nn = $("#nombres"); if (!nn.firstChild) { nn.append(el("div", "rot"), el("div", "rot")); nn.firstChild.textContent = COL.pais; }
  const act = f || (arcos.length ? arcos[arcos.length - 1].p : null);
  [COL, act].forEach((p, i) => { const e = nn.children[i]; if (!p) { e.style.opacity = 0; return; } const q = proy(vec(p.lat, p.lon)); if (i) e.textContent = p.pais; e.style.opacity = q[2] > 0.08 ? 1 : 0; e.style.left = 720 + q[0] * RG + "px"; e.style.top = 424 - q[1] * RG - (i ? 12 : -62) + "px"; });
}
{ let a = null; gc.onpointerdown = (e) => { a = [e.clientX, e.clientY]; gc.setPointerCapture(e.pointerId); }; gc.onpointermove = (e) => { if (!a) return; cam.lon -= ((e.clientX - a[0]) * 0.22) / esc; cam.lat = acota(cam.lat + ((e.clientY - a[1]) * 0.22) / esc, -60, 60); a = [e.clientX, e.clientY]; cam.man = performance.now() + 4000; }; gc.onpointerup = gc.onpointercancel = () => (a = null); }

// ---------- ritmo por día
const rc = $("#ritmo"), RX = rc.getContext("2d");
function ritmo(t) {
  const W = 1074, H = 166, kk = rc.width / W, h = D.operacion.por_dia, N = h.length, base = H - 30, mx = Math.max(3, ...h.map((x) => x.total)) * 1.12; RX.setTransform(kk, 0, 0, kk, 0, 0); RX.clearRect(0, 0, W, H);
  if (E.hs?.length !== N) E.hs = h.map(() => 0); h.forEach((x, i) => (E.hs[i] += (x.total - E.hs[i]) * 0.07)); const x = (i) => 8 + (i * (W - 26)) / (N - 1), y = (v) => base - (v / mx) * (base - 10);
  const traza = () => { RX.beginPath(); RX.moveTo(x(0), y(E.hs[0])); for (let i = 1; i < N; i++) { const m = (x(i - 1) + x(i)) / 2; RX.bezierCurveTo(m, y(E.hs[i - 1]), m, y(E.hs[i]), x(i), y(E.hs[i])); } };
  traza(); RX.lineTo(x(N - 1), base); RX.lineTo(x(0), base); let g = RX.createLinearGradient(0, 0, 0, base); g.addColorStop(0, "rgba(76,125,255,.5)"); g.addColorStop(1, "rgba(76,125,255,0)"); RX.fillStyle = g; RX.fill(); traza(); RX.strokeStyle = "#7f9fff"; RX.lineWidth = 4; RX.stroke();
  const br = ((t / 5000) % 1) * W; RX.save(); RX.beginPath(); RX.rect(br - 120, 0, 120, H); RX.clip(); traza(); g = RX.createLinearGradient(br - 120, 0, br, 0); g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(1, "#fff"); RX.strokeStyle = g; RX.lineWidth = 5; RX.stroke(); RX.restore();
  const q = (t / 1300) % 1, xf = x(N - 1), yf = y(E.hs[N - 1]); RX.fillStyle = "#ff003d"; RX.beginPath(); RX.arc(xf, yf, 7, 0, 7); RX.fill(); RX.strokeStyle = `rgba(255,0,61,${1 - q})`; RX.lineWidth = 3; RX.beginPath(); RX.arc(xf, yf, 7 + 18 * q, 0, 7); RX.stroke();
  RX.fillStyle = "#a3acc0"; RX.font = "18px Aspekta"; for (let i = 0; i < N - 2; i += 5) { RX.textAlign = i ? "center" : "left"; RX.fillText(h[i].dia.slice(8) + "/" + h[i].dia.slice(5, 7), x(i), H - 4); } RX.textAlign = "right"; RX.fillText("hoy", W - 6, H - 4);
}

// ---------- radar de tácticas MITRE
const dc = $("#radar"), DX = dc.getContext("2d"), CX = 450, CY = 440, RR = 300;
function radar(t) {
  const l = D.pulso.tacticas, N = l.length || 1, ang = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / N, kk = dc.width / 900; DX.setTransform(kk, 0, 0, kk, 0, 0); DX.clearRect(0, 0, 900, 890); DX.translate(CX, CY);
  if (E.as?.length !== l.length) { E.as = l.map(() => 0); E.bs = l.map(() => 0); } l.forEach((x, i) => { E.as[i] += (x.actual - E.as[i]) * 0.06; E.bs[i] += (x.anterior - E.bs[i]) * 0.06; });
  const mx = Math.max(1, ...l.flatMap((x) => [x.actual, x.anterior])), rad = (v) => 26 + Math.sqrt(v / mx) * (RR - 26), gi = ((t / 4200) * Math.PI * 2) % (Math.PI * 2);
  let g = DX.createRadialGradient(0, 0, 0, 0, 0, RR); g.addColorStop(0, "rgba(255,0,61,.12)"); g.addColorStop(1, "rgba(76,125,255,.05)"); DX.fillStyle = g; DX.beginPath(); DX.arc(0, 0, RR, 0, 7); DX.fill();
  DX.strokeStyle = "rgba(255,255,255,.13)"; DX.lineWidth = 1.2; for (let i = 1; i <= 4; i++) { DX.beginPath(); DX.arc(0, 0, (RR * i) / 4, 0, 7); DX.stroke(); } for (let i = 0; i < N; i++) { DX.beginPath(); DX.moveTo(0, 0); DX.lineTo(Math.cos(ang(i)) * RR, Math.sin(ang(i)) * RR); DX.stroke(); }
  if (DX.createConicGradient) { g = DX.createConicGradient(gi - Math.PI * 2, 0, 0); g.addColorStop(0, "rgba(255,0,61,0)"); g.addColorStop(0.8, "rgba(255,0,61,0)"); g.addColorStop(1, "rgba(255,40,90,.42)"); DX.fillStyle = g; DX.beginPath(); DX.arc(0, 0, RR, 0, 7); DX.fill(); }
  DX.strokeStyle = "#ff5b7d"; DX.lineWidth = 3; DX.beginPath(); DX.moveTo(0, 0); DX.lineTo(Math.cos(gi) * RR, Math.sin(gi) * RR); DX.stroke();
  const poli = (v) => { DX.beginPath(); v.forEach((n, i) => DX[i ? "lineTo" : "moveTo"](Math.cos(ang(i)) * rad(n), Math.sin(ang(i)) * rad(n))); DX.closePath(); };
  poli(E.bs); DX.setLineDash([9, 8]); DX.strokeStyle = "#8b95b0"; DX.lineWidth = 2.5; DX.stroke(); DX.setLineDash([]); poli(E.as); DX.fillStyle = "rgba(255,0,61,.2)"; DX.fill(); DX.strokeStyle = "#ff003d"; DX.lineWidth = 4; DX.stroke();
  l.forEach(({ nombre }, i) => {
    const a = ang(i), d = (((gi - a) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2), b = Math.max(0, 1 - d / 1.5), s = E.tact === i, x = Math.cos(a), y = Math.sin(a), r = rad(E.as[i]); DX.fillStyle = "#fff"; DX.shadowColor = "#ff003d"; DX.shadowBlur = 30 * b; DX.beginPath(); DX.arc(x * r, y * r, 6 + 8 * b + (s ? 5 : 0), 0, 7); DX.fill(); DX.shadowBlur = 0;
    const p = nombre.split(" "), m = Math.ceil(p.length / 2), li = nombre.length > 14 && p.length > 1 ? [p.slice(0, m).join(" "), p.slice(m).join(" ")] : [nombre], lx = x * (RR + 30), y0 = y * (RR + 34) - (li.length * 24 + 28) / 2 + 20 + (y < -0.95 ? -14 : y > 0.95 ? 14 : 0); DX.textAlign = Math.abs(x) < 0.1 ? "center" : x > 0 ? "left" : "right";
    DX.fillStyle = s ? "#ff8aa3" : `rgb(${195 + 60 * b},${202 + 53 * b},${218 + 37 * b})`; DX.font = "500 20px Aspekta"; li.forEach((z, j) => DX.fillText(z, lx, y0 + j * 23)); DX.fillStyle = "#fff"; DX.font = `600 ${27 + 6 * b}px Sora`; DX.fillText(num(E.as[i]), lx, y0 + li.length * 23 + 7);
  });
}
dc.onclick = (e) => { if (!D) return; const N = D.pulso.tacticas.length, b = dc.getBoundingClientRect(), x = (e.clientX - b.left) / esc - CX, y = (e.clientY - b.top) / esc - CY, i = (Math.round((Math.atan2(y, x) + Math.PI / 2) / ((2 * Math.PI) / N)) + N) % N; E.tact = Math.hypot(x, y) < 26 || E.tact === i ? -1 : i; pinta(); };

// ---------- navegación y controles
function ajusta() { esc = Math.min(innerWidth / 1920, innerHeight / 1080); $("#stage").style.transform = `translate(-50%,-50%) scale(${esc})`; const q = acota(esc * devicePixelRatio, 0.6, 2); [[gc, 940, 940], [rc, 1074, 166], [dc, 900, 890]].forEach(([c, w, h]) => { c.width = w * q; c.height = h * q; }); }
function ir(v) {
  E.v = v; E.t0 = performance.now(); E.tact = -1; for (const s of document.querySelectorAll(".vista")) s.classList.toggle("on", s.id === "v-" + v);
  for (const b of $("#nav").children) { b.classList.toggle("on", b.dataset.v === v); b.lastChild.style.transform = ""; }
  const [a, b, c] = VISTAS[v][1], h = $("#titulo"), em = el("em"); h.replaceChildren(); em.textContent = c || a; if (c) h.append(b, em); else h.append(em, b);
  E.hs = E.as = E.bs = null; anim.clear(); pinta(); if (v === "mapa") setTimeout(pasoMapa, 900);
}
function mueve(n) { const l = [...$("#nav").children].map((b) => b.dataset.v); if (l.length) ir(l[(l.indexOf(E.v) + n + l.length) % l.length]); }
function tecla(t) {
  t = t.toLowerCase(); const l = $("#nav").children;
  if (t === "escape") finCritica(); else if (t === "f") document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {});
  else if (!D) return; else if (/^[1-9]$/.test(t)) { if (l[t - 1]) ir(l[t - 1].dataset.v); } else if (t === "arrowright") mueve(1); else if (t === "arrowleft") mueve(-1);
  else if (t === " ") { E.pausa = !E.pausa; E.t0 = performance.now(); }
  else if (t === "c") { if (D.pantalla.cliente_fijo) return; const c = [null, ...D.clientes.map((x) => x.id)]; E.cli = c[(c.indexOf(E.cli) + 1) % c.length]; E.usoFiltro = Date.now(); trae(); }
  else if (t === "v") { if (D.pantalla.visitas) return; E.pide = !E.pide; trae(); }
  else if (t === "a") { if (D.pantalla.alerta_critica) critica({ tipo: "prueba", titulo: "Cifrado masivo de archivos", pais: "País de origen", cliente: "Cliente" }); }
  else if (t === "s") { E.son = !E.son; if (E.son) pito(); } else return;
  bot();
}
function bot() { $("#b-pausa").setAttribute("aria-pressed", E.pausa); $("#b-pausa").textContent = E.pausa ? "Reanudar" : "Pausa"; $("#b-vis").setAttribute("aria-pressed", E.pide); $("#b-son").setAttribute("aria-pressed", E.son); }
addEventListener("keydown", (e) => { if (e.ctrlKey || e.altKey || e.metaKey) return; if (e.key === " " || e.key.startsWith("Arrow")) e.preventDefault(); tecla(e.key); });
$("#ctl").onclick = (e) => { const b = e.target.closest("button"); if (b) { b.blur(); tecla(b.dataset.k); } }; $("#critica").onclick = finCritica;
let q; const despierta = () => { document.body.classList.remove("quieto"); clearTimeout(q); q = setTimeout(() => document.body.classList.add("quieto"), 5000); }; for (const x of ["pointermove", "pointerdown", "keydown"]) addEventListener(x, despierta); despierta();
addEventListener("resize", ajusta); addEventListener("hashchange", () => location.reload()); ajusta();

let ta = performance.now();
function cuadro(t) {
  const dt = Math.min(100, t - ta); ta = t; pasoCuentas(t);
  if (D) {
    if (E.v === "mapa") globo(t, dt); else if (E.v === "operacion") ritmo(t); else radar(t);
    if (enCritica()) E.t0 += dt; const una = $("#nav").children.length < 2, p = E.pausa || una ? 0 : (t - E.t0) / (D.pantalla.segundos * 1000), n = $("#nav .on"); if (n) n.lastChild.style.transform = `scaleX(${acota(p, 0, 1)})`; if (p >= 1) mueve(1);
  }
  requestAnimationFrame(cuadro);
}
requestAnimationFrame(cuadro);
function tic() {
  const d = ahora(); $("#hora").textContent = hhmm(d); const f = new Date(d).toLocaleDateString("es-CO", { ...TZ, weekday: "long", day: "numeric", month: "long" }); $("#fecha").textContent = f[0].toUpperCase() + f.slice(1); if (D && E.v === "operacion") aros();
  if (E.cli && Date.now() - E.usoFiltro > 3 * 60e3) { E.cli = null; trae(); }                                       // el filtro se quita solo
  if (D && !falla && !E.son && !enCritica() && !document.fullscreenElement && Date.now() - E.abierta > DIA / 2) location.reload();                  // toma la versión nueva de la plataforma
}
tic(); setInterval(tic, 1000); setInterval(trae, CADA); setInterval(pasoMapa, 6000);
if (previa || llave.startsWith("pan_")) trae(); else bloquea("Falta el enlace de la pantalla", "Cópielo completo desde Configuración → Pantallas del SOC.");
