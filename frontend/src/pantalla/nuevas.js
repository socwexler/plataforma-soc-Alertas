/** Vistas «Portales web», «Infraestructura NOC» y «Clientes». Lo que se toca queda fijo un rato; si nadie toca, la ficha recorre sola. */
export default function nuevas({ $, el, cuenta, filas, vacia, num, acota, hhmm, corto, E, datos, escala, repinta, ahora, filtra, CRIT, COLOR }) {
  const TAU = Math.PI * 2, TINTA = "#eef1f8", SUAVE = "#a3acc0", CADA = 7000;
  const dec = (x) => (x >= 100 ? "100" : (Math.floor(x * 10 + 1e-6) / 10).toLocaleString("es-CO", { minimumFractionDigits: 1 })) + " %";
  const hace = (t) => { const m = Math.max(0, (ahora() - Date.parse(t)) / 60e3); return m < 60 ? `${Math.floor(m)} min` : m < 1440 ? `${Math.floor(m / 60)} h ${Math.floor(m % 60)} min` : `${num(Math.floor(m / 1440))} ${m < 2880 ? "día" : "días"}`; };
  const punto = (c, e) => { const b = c.getBoundingClientRect(); return [(e.clientX - b.left) / escala(), (e.clientY - b.top) / escala()]; };
  const trazo = (c, a) => { const n = parseInt(c.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  /** Un lienzo con su medida, su puntero y el paso de tiempo. */
  function lienzo(id, w, h) { const c = $(id), x = c.getContext("2d"), L = { c, x, w, h, px: -1e4, py: -1e4, listo() { const k = c.width / w; x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, w, h); } }; c.addEventListener("pointermove", (e) => { [L.px, L.py] = punto(c, e); }); c.addEventListener("pointerleave", () => { L.px = L.py = -1e4; }); return L; }
  /** Elección de la ficha: la que se tocó o, si nadie toca, la siguiente cada 7 segundos. */
  function recorrido() {
    const r = { id: null, t: 0, fijo: 0 };
    r.elige = (id) => { r.id = id; r.t = performance.now(); r.fijo = id ? performance.now() + 45e3 : 0; E.espera = r.fijo; repinta(); };
    r.sigue = (t, ids) => { if (!ids.length) { r.id = null; return; } if (r.id && ids.includes(r.id) && (t < r.fijo || E.pausa || t - r.t < CADA)) return; if (r.id && t < r.fijo && r.todos?.includes(r.id)) return; r.id = ids[(ids.indexOf(r.id) + 1) % ids.length]; r.t = t; repinta(); };
    return r;
  }
  /** Mensaje cuando la vista depende de Zabbix y todavía no hay qué mostrar. */
  function sinZabbix(cont, d, que) {
    const t = !d ? "Cargando…" : d.estado === "sin_configurar" ? "Zabbix no está configurado|Se activa en Configuración → Zabbix" : d.estado === "cargando" ? "Consultando Zabbix…|La primera lectura tarda unos segundos" : d.estado === "error" ? "Zabbix no responde|Se vuelve a intentar cada minuto" : !d[que].length ? (que === "lista" ? "Sin portales en Zabbix|Se eligen en Clientes → Conexiones" : "Sin equipos en Zabbix|Necesita un cliente con servicio NOC y su grupo de Zabbix") : "";
    cont.classList.toggle("sin-datos", !!t); const z = $(".sinz", cont), [a, b] = t.split("|"); z.firstChild.textContent = a; z.lastChild.textContent = b || "";
    const f = $(".leido", cont); if (f) f.textContent = !d ? "" : d.falla_desde ? `Zabbix no responde desde las ${hhmm(d.falla_desde)}` : d.actualizado ? `Zabbix, ${hhmm(d.actualizado)}` : ""; if (f) f.classList.toggle("mal", !!d?.falla_desde);
    return !t;
  }
  const botones = (cont, lista, sel, alClic) => { const f = JSON.stringify([lista, sel]); if (cont._f === f) return; cont._f = f; cont.replaceChildren(...lista.map(([v, t, n, color]) => { const b = el("button", "ficha", "<i></i><span></span><b></b>"); if (color) b.firstChild.style.background = color; else b.firstChild.remove(); $("span", b).textContent = t; $("b", b).textContent = n === null ? "" : num(n); b.setAttribute("aria-pressed", v === sel); b.onclick = () => { b.blur(); alClic(v); }; return b; })); };

  // ================================================================== portales web: panal con un hexágono por portal
  const HP = lienzo("#panal", 1180, 764), rp = recorrido(), hex = new Map();
  const VERDE = "#3ddc97", AMBAR = "#ffc21a", NARANJA = "#ff7a1a", ROJO = "#ff1f4b", FUERA = "#8a5a68";
  const estadoP = (p) => (p.prolongada ? "largo" : p.caido ? "caido" : p.disponibilidad >= 99.5 ? "bien" : p.disponibilidad >= 95 ? "regular" : "bajo");
  const ESTADO = { caido: ["Caído ahora", ROJO], bajo: ["Menos de 95 %", NARANJA], regular: ["De 95 a 99,5 %", AMBAR], bien: ["99,5 % o más", VERDE], largo: ["Caída prolongada", FUERA] };
  let tipoP = "todos", ordenP = [], ondas = [];
  function acomoda() {
    const l = ordenP, n = l.length; if (!n) return; const W = HP.w - 20, H = HP.h - 20; let R = 0, col = 1;
    for (let c = 1; c <= n; c++) { const f = Math.ceil(n / c), r = Math.min(W / (Math.sqrt(3) * (c + (f > 1 ? 0.5 : 0))), H / (1.5 * f + 0.5)); if (r > R) { R = r; col = c; } }
    R = Math.min(R, 118); const f = Math.ceil(n / col), w = Math.sqrt(3) * R, x0 = (HP.w - w * (col + (f > 1 ? 0.5 : 0))) / 2 + w / 2, y0 = (HP.h - R * (1.5 * f + 0.5)) / 2 + R;
    l.forEach((p, i) => { const fi = Math.floor(i / col), h = hex.get(p.id) || { x: HP.w / 2, y: HP.h / 2, r: 0, v: 0 }; h.tx = x0 + (i % col) * w + (fi % 2 ? w / 2 : 0); h.ty = y0 + fi * 1.5 * R; h.R = R; h.p = p; h.i = i; hex.set(p.id, h); });
    const vivos = new Set(l.map((p) => p.id)); for (const k of hex.keys()) if (!vivos.has(k)) hex.delete(k);
  }
  const ORDENP = ["caido", "bajo", "regular", "bien", "largo"];
  function pintaP() {
    const d = datos().portales, cont = $("#v-portales"); if (!sinZabbix(cont, d, "lista")) return;
    const T = d.lista, cu = (t) => T.filter((p) => p.tipo === t).length; if (tipoP !== "todos" && !cu(tipoP)) tipoP = "todos";
    botones($("#p-tipos"), [["todos", "Todos", T.length], ...[["externo", "Externos"], ["interno", "Internos"], ["otro", "Sin tipo"]].filter(([t]) => cu(t)).map(([t, n]) => [t, n, cu(t)])], tipoP, (v) => { tipoP = v; E.espera = performance.now() + 45e3; rp.id = null; repinta(); });
    const L = T.filter((p) => tipoP === "todos" || p.tipo === tipoP), e = L.map(estadoP);
    ordenP = [...L].sort((a, b) => ORDENP.indexOf(estadoP(a)) - ORDENP.indexOf(estadoP(b)) || a.disponibilidad - b.disponibilidad || (a.nombre < b.nombre ? -1 : 1)); acomoda(); rp.todos = ordenP.map((p) => p.id);
    const ley = $("#p-ley"), fl = JSON.stringify(e); if (ley._f !== fl) { ley._f = fl; ley.replaceChildren(...ORDENP.filter((k) => e.includes(k)).map((k) => { const s = el("span", "", "<i></i><span></span><b></b>"); s.firstChild.style.background = ESTADO[k][1]; s.children[1].textContent = ESTADO[k][0]; s.lastChild.textContent = num(e.filter((x) => x === k).length); return s; })); }
    const vig = L.filter((p) => !p.prolongada), cai = L.filter((p) => p.caido && !p.prolongada).length, larg = L.length - vig.length;
    cuenta($("#p-ok"), L.filter((p) => !p.caido).length); cuenta($("#p-mal"), cai); $("#p-mal").parentNode.classList.toggle("aten", cai > 0); if (vig.length) cuenta($("#p-prom"), vig.reduce((s, p) => s + p.disponibilidad, 0) / vig.length, dec); $("#p-nota").textContent = larg ? `Disponibilidad sin ${larg === 1 ? "el portal que lleva" : `los ${num(larg)} portales que llevan`} más de ${d.dias_prolongada} días caído${larg === 1 ? "" : "s"}` : "Últimos 30 días";
    const p = L.find((x) => x.id === rp.id) || ordenP[0], k = estadoP(p), f = $("#p-ficha"); if (f._id !== p.id) { f._id = p.id; f.classList.remove("entra"); f.getBoundingClientRect(); f.classList.add("entra"); }
    f.style.setProperty("--k", ESTADO[k][1]); $("h3", f).textContent = p.nombre; $(".q", f).textContent = [p.cliente, { externo: "Monitoreo externo", interno: "Monitoreo interno" }[p.tipo]].filter(Boolean).join(" · ");
    $(".estado", f).textContent = p.caido ? (p.desde ? `Caído hace ${hace(p.desde)}` : k === "largo" ? "Caída prolongada" : "Caído ahora") : "En línea"; $(".gran", f).textContent = dec(p.disponibilidad); $(".cai", f).textContent = p.caidas ? `${num(p.caidas)} ${p.caidas === 1 ? "caída" : "caídas"} en 30 días` : "Sin caídas en 30 días";
    const b = $(".tira", f); while (b.children.length < p.por_dia.length) b.append(el("i")); p.por_dia.forEach((v, i) => { const q = b.children[i]; q.style.background = v >= 99.995 ? "rgba(61,220,151,.75)" : v >= 95 ? AMBAR : v >= 50 ? NARANJA : ROJO; q.style.height = 22 + 78 * (v / 100) + "%"; q.title = dec(v); });
    const bajos = ordenP.filter((x) => !x.prolongada && x.disponibilidad < 100).sort((a, b) => b.caido - a.caido || a.disponibilidad - b.disponibilidad).slice(0, 4);
    filas($("#p-lista"), bajos, 52, (x) => x.id, (x) => { const g = el("button", "linea", '<i></i><span class="t"></span><span class="n"></span>'); g.onclick = () => rp.elige(x.id); return g; }, (g, x) => { g.firstChild.style.background = ESTADO[estadoP(x)][1]; $(".t", g).textContent = x.nombre; $(".n", g).textContent = x.caido ? "Caído" : dec(x.disponibilidad); g.classList.toggle("sel", x.id === p.id); });
    vacia($("#p-lista"), !bajos.length, "Todos al 100 % en 30 días");
  }
  const sel = () => rp.id;
  function forma(x, cx, cy, r) { x.beginPath(); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU - Math.PI / 2; x[i ? "lineTo" : "moveTo"](cx + Math.cos(a) * r, cy + Math.sin(a) * r); } x.closePath(); }
  const partes = new Map();
  function parte(x, t, ancho, max) { const k = `${x.font}|${ancho | 0}|${t}`; let r = partes.get(k); if (r) return r; if (partes.size > 1500) partes.clear(); const pal = t.split(/\s+/); r = [""]; for (const p of pal) { const u = r[r.length - 1], s = u ? u + " " + p : p; if (x.measureText(s).width <= ancho || !u) r[r.length - 1] = s; else r.push(p); } if (r.length > max) { r = r.slice(0, max); r[max - 1] += "…"; } r = r.map((l) => { while (x.measureText(l).width > ancho && l.length > 2) l = l.replace(/.…?$/, "") .slice(0, -1) + "…"; return l; }); partes.set(k, r); return r; }
  function dibujaP(t, dt) {
    const x = HP.x; HP.listo(); if (!ordenP.length || $("#v-portales").classList.contains("sin-datos")) return; rp.sigue(t, ordenP.filter((p) => !p.prolongada).map((p) => p.id).concat(ordenP.every((p) => p.prolongada) ? ordenP.map((p) => p.id) : []));
    E.ip ??= t; ondas = ondas.filter((o) => t - o.t < 1500); const barre = ((t % 6500) / 6500) * (HP.w + 700) - 300, v = 1 - Math.exp(-dt / 170), L = ordenP.map((p) => hex.get(p.id)).filter(Boolean).sort((a, b) => (a.p.id === sel()) - (b.p.id === sel()));
    x.textAlign = "center"; x.textBaseline = "middle"; x.lineJoin = "round";
    for (const h of L) {
      const entra = acota((t - E.ip - h.i * 22) / 500, 0, 1); h.x += (h.tx - h.x) * v; h.y += (h.ty - h.y) * v;
      let dx = 0, dy = 0; for (const o of ondas) { const a = h.x - o.x, b = h.y - o.y, d = Math.hypot(a, b) || 1, f = Math.exp(-(((d - (t - o.t) * 0.95) / 75) ** 2)) * 17 * (1 - (t - o.t) / 1500); dx += (a / d) * f; dy += (b / d) * f; }
      const cerca = Math.exp(-((Math.hypot(h.x - HP.px, h.y - HP.py) / (h.R * 1.5)) ** 2)), s = h.p.id === sel(); h.v += ((s ? 0.1 : 0) + cerca * 0.07 - h.v) * v;
      const e = estadoP(h.p), col = ESTADO[e][1], r = (h.R - 5) * (1 - (1 - entra) ** 3) * (1 + h.v), cx = h.x + dx, cy = h.y + dy, luz = Math.exp(-(((cx + cy * 0.35 - barre) / 110) ** 2)), lat = e === "caido" ? 0.5 + 0.5 * Math.sin(t / 260) : 0;
      if (r < 4) continue; if (e === "caido") { const q = (t / 1700 + h.i * 0.13) % 1; x.strokeStyle = trazo(col, 0.7 * (1 - q)); x.lineWidth = 3; forma(x, cx, cy, r * (1 + 0.28 * q)); x.stroke(); }
      forma(x, cx, cy, r); x.fillStyle = "#0a0f1f"; x.fill(); const g = x.createLinearGradient(cx, cy - r, cx, cy + r), b0 = e === "caido" ? 0.5 + 0.3 * lat : e === "largo" ? 0.16 : 0.26; g.addColorStop(0, trazo(col, b0 + luz * 0.3 + cerca * 0.15)); g.addColorStop(1, trazo(col, b0 * 0.3 + luz * 0.12)); x.fillStyle = g; x.fill();
      x.lineWidth = s ? 4.5 : 2; x.strokeStyle = s ? "#fff" : trazo(col, 0.55 + luz * 0.45); x.stroke();
      if (entra < 0.7) continue; const con = r > 50, fs = Math.max(15, r * 0.19); x.fillStyle = e === "largo" ? "#c9b3ba" : "#fff"; x.font = `600 ${r * (con ? 0.34 : 0.46)}px Sora`; x.fillText(h.p.caido ? "Caído" : dec(h.p.disponibilidad).replace(" ", "\u202f"), cx, cy - (con ? r * 0.3 : 0));
      if (con) { x.font = `500 ${fs}px Aspekta`; x.fillStyle = e === "largo" ? "#b3a0a7" : TINTA; const li = parte(x, h.p.nombre, r * 1.42, 3); li.forEach((l, i) => x.fillText(l, cx, cy + r * 0.06 + i * fs * 1.14)); }
    }
    x.textBaseline = "alphabetic";
  }
  HP.c.onclick = (e) => { const [px, py] = punto(HP.c, e); let m = null, md = 1e9; for (const h of hex.values()) { const d = Math.hypot(h.x - px, h.y - py); if (d < h.R && d < md) { m = h; md = d; } } ondas.push({ x: px, y: py, t: performance.now() }); if (m) rp.elige(rp.id === m.p.id && performance.now() < rp.fijo ? null : m.p.id); };

  // ================================================================== infraestructura NOC: un punto por equipo, agrupados
  const HN = lienzo("#red", 1180, 764), rn = recorrido(), SEV = [...CRIT, "Informativa"], AZUL = "#6ea0ff", GRIS = "#7b849b";
  const colorN = (e) => (e.severidad === "Baja" || e.severidad === "Informativa" ? AZUL : e.severidad ? COLOR[e.severidad] : e.sin_datos ? GRIS : VERDE);
  const claseN = (e) => (e.severidad === "Informativa" ? "Baja" : e.severidad || (e.sin_datos ? "gris" : "ok"));
  const CLASE = [["Crítica", "Crítica"], ["Alta", "Alta"], ["Media", "Media"], ["Baja", "Baja o informativa"], ["gris", "Solo sin datos"], ["ok", "Sin problemas"]];
  let nubes = [], nodos = new Map(), firmaN = "", claseSel = null, camN = { x: 590, y: 382, z: 1 }, zoom = null;
  /** Agrupa por tipo de equipo (o por cliente si hay varios) y reparte los grupos sin que se encimen. */
  function agrupa(L) {
    const porCliente = new Set(L.map((e) => e.cliente)).size > 1, m = new Map(); for (const e of L) { const k = porCliente ? e.cliente : e.tipo; if (!m.has(k)) m.set(k, []); m.get(k).push(e); }
    const base = [...m].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)); let mejor = null;
    for (let z = 0; z < 24; z++) { const p = prueba(base, z); if (!mejor || p.u > mejor.u) mejor = p; }   // el acomodo que deja los puntos más grandes
    const { g, u, x0, x1, y0, y1 } = mejor; for (const a of g) { a.cx = HN.w / 2 + (a.x - (x0 + x1) / 2) * u; a.cy = HN.h / 2 - 22 + (a.y - (y0 + y1) / 2) * u; a.R = a.r * u; a.u = u; a.giro = (a.i % 2 ? -1 : 1) * 0.000018; }
    nubes = g; ubica();
  }
  function prueba(base, z) {
    const g = base.map(([nombre, l], i) => { const a = i * 2.4 + z * 0.55, d = i ? 9 + i * 2 : 0; return { nombre, l, r: Math.sqrt(l.length + 0.6) * 1.04 + 0.7, x: Math.cos(a) * d * 1.7, y: Math.sin(a) * d, i }; });
    for (let k = 0; k < 300; k++) { for (const a of g) { a.x *= 0.985; a.y *= 0.965; } for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) { const a = g[i], b = g[j], dx = b.x - a.x || 0.01, dy = b.y - a.y || 0.01, d = Math.hypot(dx, dy), f = a.r + b.r + 2.2 - d; if (f > 0) { const q = f / d / 2; a.x -= dx * q; a.y -= dy * q; b.x += dx * q; b.y += dy * q; } } }
    const x0 = Math.min(...g.map((a) => a.x - a.r)), x1 = Math.max(...g.map((a) => a.x + a.r)), y0 = Math.min(...g.map((a) => a.y - a.r)), y1 = Math.max(...g.map((a) => a.y + a.r)), u = Math.min((HN.w - 70) / (x1 - x0), (HN.h - 110) / (y1 - y0), 36); return { g, u, x0, x1, y0, y1 };
  }
  const peso = (e) => (e.severidad ? 9 - SEV.indexOf(e.severidad) : e.sin_datos ? 1 : 0);
  function ubica() { const v = new Map(); for (const g of nubes) [...g.l].sort((a, b) => peso(b) - peso(a) || (a.id < b.id ? -1 : 1)).forEach((e, i) => { const d = Math.sqrt(i + 0.35) * 1.02 * g.u, a = i * 2.39996, q = nodos.get(e.id) || { d: 0, a }; v.set(e.id, { ...q, e, g, td: d, ta: a, i }); }); nodos = v; }
  function pintaN() {
    const d = datos().noc, cont = $("#v-noc"); if (!sinZabbix(cont, d, "equipos")) return; const L = d.equipos, f = L.map((e) => e.id + e.tipo + e.cliente).join(), f2 = L.map(peso).join("");
    if (f !== firmaN) { firmaN = f; agrupa(L); zoom = null; } else { const m = new Map(L.map((e) => [e.id, e])); for (const g of nubes) g.l = g.l.map((e) => m.get(e.id)); if (firmaN._ !== f2) ubica(); }
    const cu = (k) => L.filter((e) => claseN(e) === k).length; if (claseSel && !cu(claseSel)) claseSel = null;
    botones($("#n-clases"), CLASE.filter(([k]) => cu(k)).map(([k, t]) => [k, t, cu(k), k === "ok" ? VERDE : k === "gris" ? GRIS : k === "Baja" ? AZUL : COLOR[k]]), claseSel, (v) => { claseSel = claseSel === v ? null : v; E.espera = performance.now() + 45e3; repinta(); });
    cuenta($("#n-eq"), L.length); cuenta($("#n-mal"), L.filter((e) => ["Crítica", "Alta", "Media"].includes(e.severidad)).length); cuenta($("#n-gris"), L.filter((e) => e.sin_datos).length);
    const orden = ordenN(L); rn.todos = L.map((e) => e.id); const e = L.find((x) => x.id === rn.id) || orden[0], c = $("#n-ficha"); if (c._id !== e.id) { c._id = e.id; c.classList.remove("entra"); c.getBoundingClientRect(); c.classList.add("entra"); }
    c.style.setProperty("--k", colorN(e)); $("h3", c).textContent = e.nombre; $(".q", c).textContent = [e.cliente, e.tipo === "Otros" ? "" : e.tipo, e.sin_datos ? "sin datos del agente" : ""].filter(Boolean).join(" · ");
    $(".estado", c).textContent = e.total ? `${num(e.total)} ${e.total === 1 ? "problema abierto" : "problemas abiertos"}` : "Sin problemas abiertos"; const pr = $(".pr", c), tres = e.problemas.slice(0, 3); while (pr.children.length > tres.length) pr.lastChild.remove(); tres.forEach((p, i) => { let g = pr.children[i]; if (!g) { g = el("div", "", '<i></i><span class="t"></span><span class="n"></span>'); pr.append(g); } g.firstChild.style.background = p.severidad === "Informativa" || p.severidad === "Baja" ? AZUL : COLOR[p.severidad]; $(".t", g).textContent = p.nombre; $(".n", g).textContent = hace(p.desde); });
    $("#n-rec").hidden = !d.ultimos; $("#n-sev").hidden = !!d.ultimos;
    if (d.ultimos) { filas($("#n-lista"), d.ultimos.slice(0, 4), 69, (x) => x.equipo + x.nombre + x.desde, (x) => { const g = el("button", "linea dos", '<i></i><span class="t"></span><span class="n"></span><small></small>'); g.onclick = () => rn.elige(x.equipo); return g; }, (g, x) => { g.firstChild.style.background = x.severidad === "Baja" ? AZUL : COLOR[x.severidad]; $(".t", g).textContent = x.nombre; $("small", g).textContent = x.nombre_equipo; $(".n", g).textContent = "hace " + hace(x.desde); g.classList.toggle("sel", x.equipo === e.id); }); vacia($("#n-lista"), !d.ultimos.length, "Sin problemas abiertos"); }
    else { const s = $("#n-barras"), mx = Math.max(1, ...SEV.map((k) => d.por_severidad[k])); SEV.forEach((k, i) => { let g = s.children[i]; if (!g) { g = el("div", "barrah", '<span></span><i><b></b></i><span class="n"></span>'); g.style.setProperty("--k", i > 2 ? AZUL : COLOR[k]); g.firstChild.textContent = k; s.append(g); } $("b", g).style.transform = `scaleX(${d.por_severidad[k] / mx})`; cuenta($(".n", g), d.por_severidad[k]); }); }
  }
  const ordenN = (L) => { const m = L.filter((e) => ["Crítica", "Alta", "Media"].includes(e.severidad)); return (m.length ? m : L).slice().sort((a, b) => peso(b) - peso(a) || b.total - a.total || (a.id < b.id ? -1 : 1)); };
  const enN = (q) => [q.g.cx + Math.cos(q.a) * q.d, q.g.cy + Math.sin(q.a) * q.d];
  function dibujaN(t, dt) {
    const x = HN.x, D = datos().noc; HN.listo(); if (!nubes.length || $("#v-noc").classList.contains("sin-datos")) return; if (zoom && t > E.espera) zoom = null; rn.sigue(t, ordenN(zoom ? zoom.l : D.equipos).slice(0, 40).map((e) => e.id));
    const v = 1 - Math.exp(-dt / 260), obj = zoom ? { x: zoom.cx, y: zoom.cy + 14, z: Math.min(3.2, (HN.h - 130) / (zoom.R * 2)) } : { x: HN.w / 2, y: HN.h / 2, z: 1 }; for (const k of ["x", "y", "z"]) camN[k] += (obj[k] - camN[k]) * v;
    E.inn ??= t; const abre = acota((t - E.inn) / 1300, 0, 1), P = (a, b) => [(a - camN.x) * camN.z + HN.w / 2, (b - camN.y) * camN.z + HN.h / 2]; x.textAlign = "center"; let elegido = null;
    for (const g of nubes) {
      const [cx, cy] = P(g.cx, g.cy), R = g.R * camN.z, on = !zoom || zoom === g; x.globalAlpha = on ? 1 : 0.25; const q = (t / 5200 + g.i * 0.21) % 1; g.onda = q * g.R * 1.1;
      let gr = x.createRadialGradient(cx, cy, 0, cx, cy, R); gr.addColorStop(0, "rgba(76,125,255,.10)"); gr.addColorStop(1, "rgba(76,125,255,.03)"); x.fillStyle = gr; x.beginPath(); x.arc(cx, cy, R, 0, TAU); x.fill(); x.strokeStyle = "rgba(130,165,255,.28)"; x.lineWidth = 1.5; x.stroke();
      x.strokeStyle = `rgba(140,175,255,${0.4 * (1 - q)})`; x.lineWidth = 2; x.beginPath(); x.arc(cx, cy, Math.min(R, g.onda * camN.z), 0, TAU); x.stroke();
    }
    for (const n of nodos.values()) {
      n.d += (n.td - n.d) * v * abre; n.ta += n.g.giro * dt; n.a = n.ta; const [wx, wy] = enN(n), [px, py] = P(wx, wy); n.px = px; n.py = py; const e = n.e, c = colorN(e), on = (!claseSel || claseN(e) === claseSel) && (!zoom || zoom === n.g), pasa = Math.exp(-(((n.d - n.g.onda) / (n.g.u * 0.8)) ** 2)), cerca = Math.exp(-((Math.hypot(px - HN.px, py - HN.py) / 34) ** 2)), grave = e.severidad === "Crítica" || e.severidad === "Alta";
      const r = n.g.u * 0.39 * camN.z * (1 + pasa * 0.22 + cerca * 0.35); n.r = r; if (e.id === rn.id) elegido = n; x.globalAlpha = on ? 1 : 0.13;
      if (grave && on) { const q = (t / 1900 + n.i * 0.17) % 1; x.strokeStyle = trazo(c, 0.55 * (1 - q)); x.lineWidth = 2; x.beginPath(); x.arc(px, py, r * (1 + q * 0.9), 0, TAU); x.stroke(); }
      x.fillStyle = trazo(c, e.severidad ? 0.95 : e.sin_datos ? 0.42 + pasa * 0.4 : 0.62 + pasa * 0.38); x.beginPath(); x.arc(px, py, r, 0, TAU); x.fill();
    }
    x.globalAlpha = 1;
    for (const g of nubes) { const [cx, cy] = P(g.cx, g.cy), y = cy + g.R * camN.z + 25; if (zoom && zoom !== g) continue; const mal = g.l.filter((e) => ["Crítica", "Alta", "Media"].includes(e.severidad)).length; x.shadowColor = "#05070f"; x.shadowBlur = 10; x.fillStyle = "#fff"; x.font = "600 22px Sora"; x.fillText(`${g.nombre} · ${num(g.l.length)}`, cx, y); if (mal) { x.fillStyle = SUAVE; x.font = "400 18px Aspekta"; x.fillText(`${num(mal)} con problemas`, cx, y + 23); } x.shadowBlur = 0; }
    if (elegido) { const p = 0.5 + 0.5 * Math.sin(t / 300); x.strokeStyle = "#fff"; x.lineWidth = 3; x.beginPath(); x.arc(elegido.px, elegido.py, elegido.r + 6 + p * 3, 0, TAU); x.stroke(); }
    // el nombre del equipo que está bajo el puntero
    let b = null, bd = 26; for (const n of nodos.values()) { const d = Math.hypot(n.px - HN.px, n.py - HN.py); if (d < bd) { b = n; bd = d; } }
    if (b) { x.font = "500 19px Aspekta"; const w = x.measureText(b.e.nombre).width + 28, l = acota(b.px - w / 2, 4, HN.w - w - 4), y = b.py - b.r - 48 < 4 ? b.py + b.r + 12 : b.py - b.r - 48; x.fillStyle = TINTA; x.beginPath(); x.roundRect(l, y, w, 36, 9); x.fill(); x.fillStyle = "#0a0d18"; x.fillText(b.e.nombre, l + w / 2, y + 24); }
  }
  HN.c.onclick = (e) => { const [px, py] = punto(HN.c, e); let m = null, md = 1e9; for (const n of nodos.values()) { const d = Math.hypot(n.px - px, n.py - py); if (d < Math.max(15, n.r + 4) && d < md) { m = n; md = d; } } if (m) return rn.elige(m.e.id); const g = nubes.find((q) => Math.hypot((q.cx - camN.x) * camN.z + HN.w / 2 - px, (q.cy - camN.y) * camN.z + HN.h / 2 - py) < q.R * camN.z + 40); zoom = zoom === g || !g ? null : nubes.length > 1 ? g : null; E.espera = performance.now() + 45e3; };

  // ================================================================== clientes: burbujas que se pueden arrastrar y lanzar
  const HC = lienzo("#burbujas", 1180, 820), rc = recorrido(), bolas = new Map(); let toma = null;
  function pintaC() {
    const L = datos().cartera || [], suma = L.reduce((s, c) => s + Math.max(c.total, 1), 0), vivos = new Set(L.map((c) => c.id)); for (const k of bolas.keys()) if (!vivos.has(k)) bolas.delete(k); const esc2 = Math.sqrt((HC.w * HC.h * 0.5) / (Math.PI * Math.max(1, suma)));
    L.forEach((c, i) => { let b = bolas.get(c.id); if (!b) { const a = i * 2.4; b = { x: HC.w / 2 + Math.cos(a) * (120 + i * 22), y: HC.h / 2 + Math.sin(a) * (80 + i * 14), vx: 0, vy: 0, r: 0, s: i * 1.7, seg: {} }; bolas.set(c.id, b); } if (b.c && c.total > b.c.total && c.id === b.c.id) b.golpe = performance.now(); b.c = c; b.R = acota(Math.sqrt(Math.max(c.total, 1)) * esc2, 42, 215); });
    rc.todos = L.map((c) => c.id); const c = L.find((x) => x.id === rc.id) || L[0], f = $("#c-ficha"); f.hidden = !c; if (!c) return; if (f._id !== c.id) { f._id = c.id; $("#c-cab").classList.remove("entra"); $("#c-cab").getBoundingClientRect(); $("#c-cab").classList.add("entra"); }
    $("#c-nom").textContent = c.nombre; cuenta($("#c-tot"), c.total); const d = c.total - c.anterior, v = $("#c-dif"); v.textContent = d ? `${d > 0 ? "▲" : "▼"}\u2002${num(Math.abs(d))} ${d > 0 ? "más" : "menos"} que en los 30 días anteriores` : "igual que en los 30 días anteriores"; v.className = d > 0 ? "sube" : d < 0 ? "baja" : "igual";
    cuenta($("#c-hoy"), c.hoy); $("#c-sin").parentNode.hidden = c.sin_retro === null; if (c.sin_retro !== null) cuenta($("#c-sin"), c.sin_retro); $("#c-pais").textContent = c.paises.join(", ") || "Sin país externo";
    const s = $("#c-crit"), mx = Math.max(1, ...CRIT.map((k) => c.criticidad[k] || 0)); CRIT.forEach((k, i) => { let g = s.children[i]; if (!g) { g = el("div", "barrah " + k, '<span></span><i><b></b></i><span class="n"></span>'); g.firstChild.textContent = k; s.append(g); } $("b", g).style.transform = `scaleX(${(c.criticidad[k] || 0) / mx})`; cuenta($(".n", g), c.criticidad[k] || 0); });
    const b = $("#c-dias"), md = Math.max(1, ...c.dias); while (b.children.length < c.dias.length) b.append(el("i")); c.dias.forEach((n, i) => { b.children[i].style.height = Math.max(3, (100 * n) / md) + "%"; b.children[i].title = num(n); });
    const al = $("#c-al"); while (al.children.length > c.alertas.length) al.lastChild.remove(); c.alertas.forEach((a, i) => { let g = al.children[i]; if (!g) { g = el("div", "", '<span class="t"></span><span class="n"></span>'); al.append(g); } g.firstChild.textContent = a.alerta; g.lastChild.textContent = num(a.total); }); vacia(al, !c.alertas.length, "Sin casos en 30 días");
    const bt = $("#c-solo"), D = datos(); bt.hidden = D.pantalla.cliente_fijo; bt.textContent = D.cliente ? "Ver todos los clientes" : "Ver solo este cliente"; bt.onclick = () => { bt.blur(); rc.id = null; filtra(D.cliente ? null : c.id); };
  }
  function dibujaC(t, dt) {
    const x = HC.x, B = [...bolas.values()]; HC.listo(); if (!B.length) return; rc.sigue(t, (datos().cartera || []).filter((c) => c.total).map((c) => c.id)); const h = Math.min(dt, 40) / 16.7;
    for (const b of B) { b.r += (b.R - b.r) * 0.07 * h; if (b === toma?.b) continue; b.vx += ((HC.w / 2 - b.x) * 0.00042 + Math.cos(t / 2300 + b.s) * 0.028) * h; b.vy += ((HC.h / 2 - b.y) * 0.00075 + Math.sin(t / 1900 + b.s * 1.3) * 0.028) * h; b.vx *= 0.982 ** h; b.vy *= 0.982 ** h; b.x += b.vx * h; b.y += b.vy * h; }
    for (let k = 0; k < 3; k++) { for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) { const a = B[i], b = B[j], dx = b.x - a.x || 0.1, dy = b.y - a.y || 0.1, d = Math.hypot(dx, dy), f = a.r + b.r + 9 - d; if (f <= 0) continue; const nx = dx / d, ny = dy / d, ma = a === toma?.b ? 0 : b === toma?.b ? 1 : (b.r * b.r) / (a.r * a.r + b.r * b.r), mb = 1 - ma; a.x -= nx * f * ma; a.y -= ny * f * ma; b.x += nx * f * mb; b.y += ny * f * mb; const vr = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny; if (vr < 0) { a.vx += vr * nx * ma * 1.3; a.vy += vr * ny * ma * 1.3; b.vx -= vr * nx * mb * 1.3; b.vy -= vr * ny * mb * 1.3; } }
      for (const b of B) { const m = b.r + 10; if (b.x < m) { b.x = m; b.vx = Math.abs(b.vx) * 0.6; } if (b.x > HC.w - m) { b.x = HC.w - m; b.vx = -Math.abs(b.vx) * 0.6; } if (b.y < m) { b.y = m; b.vy = Math.abs(b.vy) * 0.6; } if (b.y > HC.h - m) { b.y = HC.h - m; b.vy = -Math.abs(b.vy) * 0.6; } } }
    x.textAlign = "center"; x.textBaseline = "middle";
    for (const b of B) {
      const c = b.c, s = c.id === rc.id, g = x.createRadialGradient(b.x - b.r * 0.35, b.y - b.r * 0.45, b.r * 0.1, b.x, b.y, b.r), an = Math.min(15, b.r * 0.13); if (b.golpe && t - b.golpe < 4000) { const q = ((t - b.golpe) / 1000) % 1; x.strokeStyle = `rgba(255,255,255,${1 - q})`; x.lineWidth = 4; x.beginPath(); x.arc(b.x, b.y, b.r + 40 * q, 0, TAU); x.stroke(); }
      g.addColorStop(0, s ? "#2b4488" : "#1b2b59"); g.addColorStop(1, s ? "#101c40" : "#0a1229"); x.fillStyle = g; x.beginPath(); x.arc(b.x, b.y, b.r, 0, TAU); x.fill();
      let a = -Math.PI / 2 + t / 26000; const n = Math.max(1, c.total), hay = [...CRIT, "Sin"].filter((k) => c.criticidad[k]), sep = hay.length > 1 ? 3 / b.r : 0; x.lineWidth = an; if (!hay.length) { x.strokeStyle = "rgba(255,255,255,.12)"; x.beginPath(); x.arc(b.x, b.y, b.r - an / 2, 0, TAU); x.stroke(); }
      for (const k of hay) { const w = (c.criticidad[k] / n) * TAU; x.strokeStyle = COLOR[k]; x.beginPath(); x.arc(b.x, b.y, b.r - an / 2, a + sep / 2, a + Math.max(sep, w) - sep / 2); x.stroke(); a += w; }
      if (s) { x.strokeStyle = "#fff"; x.lineWidth = 3; x.beginPath(); x.arc(b.x, b.y, b.r + 5, 0, TAU); x.stroke(); }
      const dentro = (b.r - an) * 1.62; let fs = Math.min(46, b.r * 0.36); x.font = `600 ${fs}px Sora`; const w = x.measureText(c.nombre).width; if (w > dentro) { fs *= dentro / w; x.font = `600 ${fs}px Sora`; } x.fillStyle = "#fff"; x.fillText(c.nombre, b.x, b.y - b.r * 0.14); x.fillStyle = "#c3cada"; x.font = `500 ${Math.max(17, Math.min(34, b.r * 0.27))}px Sora`; x.fillText(num(c.total), b.x, b.y + b.r * 0.3);
    }
    x.textBaseline = "alphabetic";
  }
  HC.c.onpointerdown = (e) => { const [px, py] = punto(HC.c, e), b = [...bolas.values()].find((q) => Math.hypot(q.x - px, q.y - py) < q.r); if (!b) return; HC.c.setPointerCapture(e.pointerId); toma = { b, x: px, y: py, t: performance.now() }; b.vx = b.vy = 0; rc.elige(b.c.id); };
  HC.c.addEventListener("pointermove", (e) => { if (!toma) return; const [px, py] = punto(HC.c, e), t = performance.now(), h = Math.max(1, t - toma.t) / 16.7, b = toma.b; b.vx = acota(((px - toma.x) / h) * 0.6 + b.vx * 0.4, -38, 38); b.vy = acota(((py - toma.y) / h) * 0.6 + b.vy * 0.4, -38, 38); b.x += px - toma.x; b.y += py - toma.y; Object.assign(toma, { x: px, y: py, t }); });
  HC.c.onpointerup = HC.c.onpointercancel = () => { if (toma && performance.now() - toma.t > 120) toma.b.vx = toma.b.vy = 0; toma = null; };

  return { lienzos: [HP, HN, HC], reinicia() { E.ip = E.inn = null; hex.clear(); camN = { x: 590, y: 382, z: 1 }; zoom = null; toma = null; for (const n of nodos.values()) n.d = 0; for (const b of bolas.values()) b.r = 0; },
    portales: { pinta: pintaP, dibuja: dibujaP }, noc: { pinta: pintaN, dibuja: dibujaN }, clientes: { pinta: pintaC, dibuja: dibujaC } };
}
