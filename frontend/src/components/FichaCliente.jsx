// Ficha del cliente: todo en una sola ventana (datos, logo, contrato y PMO, correos, conexiones y portales de Zabbix).
// Un solo «Guardar cambios» envía únicamente lo que cambió; el logo y los documentos se guardan al cargarlos.
// admin (Líder, Admin): todo. edita (N2, N3): todo menos código, estado y conexiones. CISO: solo consulta.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { fechaHora } from "../util";
import { descargarDocumento, dia, subirDocumento, TIPOS_DOC, Vigencia } from "./Contrato";
import { peso } from "./Adjuntos";
import { ImagenPrivada, subirImagen } from "./Imagen";
import { Campo, Confirmar, MsgError } from "./Ui";

const DATOS = { codigo: "", nombre: "", servicio_soc: true, servicio_noc: false, dia_corte: 1, eps_contratados: "",
  fuentes_licencia: "", fuente_siem: "FORTISIEM", ia_activa: false, glpi_entidad_id: "", sharepoint_carpeta: "", zabbix_grupo: "", activo: true };
/** SIEM del que se exportan los anexos del informe. */
export const FUENTES_SIEM = { FORTISIEM: "FortiSIEM", WAZUH: "Wazuh", SECURONIX: "Securonix" };
const AYUDA_SIEM = { FORTISIEM: "los anexos se exportan de FortiSIEM", WAZUH: "los anexos se exportan de Wazuh (tablas en CSV)",
  SECURONIX: "aún no se leen sus archivos: se usa el formato general" };
const CONTRATO = { numero: "", inicio: "", fin: "", pmo_nombre: "", pmo_correo: "", pmo_telefono: "" };
const CORREOS = { dominios: "", para: "", cc: "" };
const EXT = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg";
const NOMBRES = { datos: "los datos y las conexiones", contrato: "el contrato", correos: "los correos", portales: "los portales de Zabbix" };

export const periodo = (d) => (Number(d) === 1 ? "Mes calendario" : `Del ${d} al ${d - 1} del mes siguiente`);

const tomar = (vacio, o) => Object.fromEntries(Object.keys(vacio).map((k) => [k, o?.[k] ?? vacio[k]]));
const distinto = (a, b) => !!a && !!b && Object.keys(a).some((k) => String(a[k] ?? "") !== String(b[k] ?? ""));
const textoCorreos = (d) => ({ dominios: d.dominios.join(", "), para: d.para.join("\n"), cc: d.cc.join("\n") });
const eleccion = (z) => (z.todos ? "todos" : JSON.stringify(z.filas.filter((p) => p.elegido).map((p) => [p.id, (p.nombre || "").trim()])));
const enumerar = (l) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} y ${l[l.length - 1]}`);

function Tarjeta({ titulo, nota, error, children, className = "" }) {
  return (
    <section className={`ficha-tarjeta ${className}`}>
      <div className="ficha-titulo"><h3>{titulo}</h3>{nota && <span className="tenue">{nota}</span>}</div>
      <MsgError e={error} />
      {children}
    </section>
  );
}

/** Etiqueta del portal según su nombre: «Intranet (externo)» → externo. */
const etiqueta = (p) => (/\((externo|interno)\)$/i.exec(p.sugerido)?.[1] || "").toLowerCase();

/** Portales web de Zabbix que van en el informe. z: { todos, filas, error, base }. */
function Portales({ z, setZ }) {
  const [q, setQ] = useState("");
  const [tipo, setTipo] = useState("");        // "" = todos | externo | interno
  const texto = q.trim().toLowerCase();
  const tipos = ["externo", "interno"].map((t) => [t, z.filas.filter((p) => etiqueta(p) === t).length]).filter(([, n]) => n);
  const visibles = z.filas.filter((p) => !tipo || etiqueta(p) === tipo).filter((p) => !texto || `${p.sugerido} ${p.nombre} ${p.disparador} ${p.host}`.toLowerCase().includes(texto));
  const elegidos = z.filas.filter((p) => p.elegido).length;
  const marcados = visibles.filter((p) => p.elegido).length;
  const fila = (id, k, v) => setZ((x) => ({ ...x, filas: x.filas.map((p) => (p.id === id ? { ...p, [k]: v } : p)) }));
  const marcar = (v) => { const ids = new Set(visibles.map((p) => p.id)); setZ((x) => ({ ...x, filas: x.filas.map((p) => (ids.has(p.id) ? { ...p, elegido: v } : p)) })); };
  return (
    <>
      {z.error && <div className="alerta error">{z.error}{z.filas.length ? ". Se muestra la elección guardada." : ""}</div>}
      <div className="ficha-opciones">
        <label className="check"><input type="radio" name="zbx-modo" checked={z.todos} onChange={() => setZ((x) => ({ ...x, todos: true }))} />
          <span><b>Todos los portales del grupo</b> <span className="tenue">(también los que se agreguen después en Zabbix)</span></span></label>
        <label className="check"><input type="radio" name="zbx-modo" checked={!z.todos} onChange={() => setZ((x) => ({ ...x, todos: false }))} />
          <span><b>Solo los elegidos</b> <span className="tenue">({elegidos} de {z.filas.length})</span></span></label>
      </div>
      {!z.todos && <>
        <div className="filtros" style={{ margin: "12px 0 8px" }}>
          <Campo etiqueta="Buscar" className="busqueda"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, «externo», «interno», host…" /></Campo>
          {tipos.length > 0 && <div className="acciones ficha-chips" role="group" aria-label="Filtrar por etiqueta">
            {[["", "Todos", z.filas.length], ...tipos.map(([t, n]) => [t, `${t[0].toUpperCase()}${t.slice(1)}s`, n])].map(([t, nombre, n]) => (
              <button key={t} className={`btn chico${tipo === t ? " activo" : ""}`} aria-pressed={tipo === t} onClick={() => setTipo(t)}>{nombre} ({n})</button>))}
          </div>}
        </div>
        <label className="check ficha-todos">
          <input type="checkbox" disabled={!visibles.length} checked={!!visibles.length && marcados === visibles.length}
                 ref={(el) => { if (el) el.indeterminate = marcados > 0 && marcados < visibles.length; }} onChange={(e) => marcar(e.target.checked)} />
          <b>Seleccionar {texto ? "los que coinciden con la búsqueda" : tipo ? `todos los ${tipo}s` : "todos"}</b>
          <span className="tenue">{marcados} de {visibles.length} seleccionados</span>
        </label>
        <div className="tabla-scroll ficha-portales">
          <table className="tabla">
            <thead><tr><th aria-label="Incluir" /><th>Portal en Zabbix</th><th>Nombre en el informe</th></tr></thead>
            <tbody>
              {visibles.map((p) => (
                <tr key={p.id}>
                  <td><input type="checkbox" checked={p.elegido} onChange={(e) => fila(p.id, "elegido", e.target.checked)} aria-label={`Incluir ${p.sugerido}`} /></td>
                  <td><b>{p.sugerido}</b>{!p.en_zabbix && <span className="badge etq" style={{ marginLeft: 6 }}>no está en Zabbix</span>}
                    <div className="tenue" style={{ fontSize: 12 }}>{p.disparador}{p.host && ` · ${p.host}`}</div></td>
                  <td><input value={p.nombre} maxLength={150} placeholder={p.sugerido} disabled={!p.elegido} aria-label={`Nombre de ${p.sugerido} en el informe`}
                    onChange={(e) => fila(p.id, "nombre", e.target.value)} /></td>
                </tr>
              ))}
              {!visibles.length && <tr><td colSpan={3} className="tenue">{z.filas.length ? "Ningún portal coincide con la búsqueda." : "No hay portales para elegir."}</td></tr>}
            </tbody>
          </table>
        </div>
      </>}
      <p className="tenue ficha-nota">Se aplica en el siguiente «Traer de Zabbix» de un informe; los informes finales no cambian.</p>
    </>
  );
}

/** Documentos del contrato: se cargan y se quitan de inmediato. */
function Documentos({ cliente, documentos, edita, ocupado, hacer, onQuitar, onError }) {
  const [abierto, setAbierto] = useState(false);
  const vacio = { tipo: "CONTRATO", fecha: "", descripcion: "", archivo: null };
  const [n, setN] = useState({ ...vacio, clave: 0 });
  const set = (k) => (e) => setN((v) => ({ ...v, [k]: e.target.value }));
  const cargar = async () => {
    const ok = await hacer(() => subirDocumento(cliente.id, n.archivo, n.tipo, n.fecha, n.descripcion), "Documento cargado.");
    if (ok) { setN((v) => ({ ...vacio, clave: v.clave + 1 })); setAbierto(false); }
  };
  return (
    <div className="ficha-docs">
      <div className="ficha-titulo">
        <h3>Documentos{documentos.length ? ` (${documentos.length})` : ""}</h3>
        {edita && <button className="btn chico" onClick={() => setAbierto((v) => !v)}>{abierto ? "Cancelar" : "+ Agregar documento"}</button>}
      </div>
      {abierto && (
        <div className="grid g2 ficha-carga">
          <Campo etiqueta="Tipo"><select value={n.tipo} onChange={set("tipo")}>{Object.entries(TIPOS_DOC).map(([x, t]) => <option key={x} value={x}>{t}</option>)}</select></Campo>
          <Campo etiqueta="Fecha del documento"><input type="date" value={n.fecha} onChange={set("fecha")} /></Campo>
          <Campo etiqueta="Descripción" className="span-todo"><input value={n.descripcion} maxLength={300} placeholder="Opcional" onChange={set("descripcion")} /></Campo>
          <Campo etiqueta="Archivo" ayuda="PDF, Word, Excel o imagen; hasta 30 MB" className="span-todo">
            <input key={n.clave} type="file" accept={EXT} onChange={(e) => { const a = e.target.files[0] || null; setN((v) => ({ ...v, archivo: a })); }} /></Campo>
          <div className="span-todo"><button className="btn" disabled={!n.archivo || ocupado} onClick={cargar}>{ocupado ? "Procesando…" : "Cargar documento"}</button></div>
        </div>
      )}
      {documentos.map((d) => (
        <div key={d.id} className="ficha-doc">
          <span className="badge etq">{TIPOS_DOC[d.tipo]}</span>
          <div>
            <button className="enlace" title="Descargar" onClick={() => descargarDocumento(cliente.id, d).catch(onError)}>{d.nombre}</button>
            <div className="tenue">{[d.fecha && dia(d.fecha), d.descripcion, peso(d.tamano), `${d.subido_por}, ${fechaHora(d.creado_en)}`].filter(Boolean).join(" · ")}</div>
          </div>
          {edita && <button className="btn chico peligro" disabled={ocupado} onClick={() => onQuitar(d)}>Quitar</button>}
        </div>
      ))}
      {!documentos.length && !abierto && <p className="tenue" style={{ margin: 0 }}>No hay documentos cargados.</p>}
    </div>
  );
}

export function FichaCliente({ cliente, admin, edita, verContrato, onCerrar, onCambio }) {
  const [c, setC] = useState(cliente);                                   // lo guardado; null = cliente nuevo
  const [f, setF] = useState(() => tomar(DATOS, cliente));
  const [contrato, setContrato] = useState(null);                        // { g: guardado, f: formulario }
  const [correos, setCorreos] = useState(null);                          // { g: guardado, b: texto guardado, f: formulario }
  const [zbx, setZbx] = useState(null);                                  // portales: se consultan al abrirlos
  const [version, setVersion] = useState(0);                             // del logo
  const [errores, setErrores] = useState({});
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [pregunta, setPregunta] = useState(null);                        // { tipo, doc? }
  const cuerpo = useRef(null);
  const id = c?.id;

  const error = (k) => (e) => setErrores((x) => ({ ...x, [k]: e }));
  useEffect(() => {
    if (!id) return;
    if (verContrato) api(`/clientes/${id}/contrato`).then((g) => setContrato({ g, f: tomar(CONTRATO, g) })).catch(error("contrato"));
    if (edita) api(`/clientes/${id}/correos`).then((g) => setCorreos({ g, b: textoCorreos(g), f: textoCorreos(g) })).catch(error("correos"));
  }, [id]);

  const sucio = {
    datos: edita && distinto(f, tomar(DATOS, c)),
    contrato: edita && !!contrato && distinto(contrato.f, tomar(CONTRATO, contrato.g)),
    correos: edita && !!correos && distinto(correos.f, correos.b),
    portales: edita && !!zbx?.filas && eleccion(zbx) !== zbx.base,
  };
  const cambios = Object.keys(sucio).filter((k) => sucio[k]);
  const grupoCambio = (f.zabbix_grupo || "").trim() !== (c?.zabbix_grupo || "");

  const cerrar = () => { if (!ocupado) { if (cambios.length) setPregunta({ tipo: "descartar" }); else onCerrar(); } };
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && !pregunta && cerrar();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  });

  // al corregir un recuadro se quita su error
  const tocar = (k) => { setMsg(null); error(k)(null); };
  const set = (k) => (e) => { const v = e.target.type === "checkbox" ? e.target.checked : e.target.value; tocar("datos"); setF((x) => ({ ...x, [k]: v })); };
  const setDe = (cual, poner) => (k) => (e) => { const v = e.target.value; tocar(cual); poner((x) => ({ ...x, f: { ...x.f, [k]: v } })); };
  const setK = setDe("contrato", setContrato), setM = setDe("correos", setCorreos);
  // la API devuelve el cliente sin el uso ni el resumen del contrato: se conservan los de la lista
  const poner = (r) => setC((x) => ({ ...r, uso: x?.uso ?? null, contrato: x?.contrato ?? null }));

  const guardarDatos = async () => {
    const d = { ...f };
    ["eps_contratados", "fuentes_licencia", "glpi_entidad_id"].forEach((k) => { d[k] = d[k] === "" || d[k] === null ? null : Number(d[k]); });
    d.dia_corte = Number(d.dia_corte);
    const r = id ? await api(`/clientes/${id}`, { metodo: "PUT", datos: d }) : await api("/clientes", { metodo: "POST", datos: d });
    if (r.zabbix_grupo !== (c?.zabbix_grupo ?? null)) setZbx(null);     // los portales eran de otro grupo
    poner(r); setF(tomar(DATOS, r));
  };
  const guardarContrato = async () => {
    const g = await api(`/clientes/${id}/contrato`, { metodo: "PUT", datos: Object.fromEntries(Object.entries(contrato.f).map(([k, v]) => [k, v === "" ? null : v])) });
    setContrato({ g, f: tomar(CONTRATO, g) });
  };
  const guardarCorreos = async () => {
    const g = await api(`/clientes/${id}/correos`, { metodo: "PUT", datos: correos.f });
    setCorreos({ g, b: textoCorreos(g), f: textoCorreos(g) });
  };
  const guardarPortales = async () => {
    const filas = zbx.filas.filter((p) => p.elegido);
    if (!zbx.todos && !filas.length) throw new Error("Elija al menos un portal, o «Todos los portales del grupo».");
    const r = await api(`/clientes/${id}/zabbix/portales`, { metodo: "PUT", datos: {
      portales: zbx.todos ? null : filas.map((p) => ({ id: p.id, disparador: p.disparador, nombre: (p.nombre || "").trim() || null })) } });
    poner(r); setZbx((x) => ({ ...x, base: eleccion(x) }));
  };

  const guardar = async () => {
    setOcupado(true); setMsg(null);
    const nuevo = !id, bien = [], mal = {};
    const tareas = { datos: guardarDatos, contrato: guardarContrato, correos: guardarCorreos, portales: guardarPortales };
    for (const k of Object.keys(tareas)) {
      // si cambió el grupo de Zabbix, la elección que había en pantalla ya no corresponde
      if (!sucio[k] || (k === "portales" && grupoCambio && !mal.datos)) continue;
      try { await tareas[k](); bien.push(k); } catch (e) { mal[k] = e; }
    }
    setErrores(mal);
    if (bien.length) { setMsg(nuevo ? "Cliente creado. Ya puede completar el resto de la ficha." : `Se guardaron ${enumerar(bien.map((k) => NOMBRES[k]))}.`); onCambio(); }
    if (Object.keys(mal).length) setTimeout(() => cuerpo.current?.querySelector(".alerta.error")?.scrollIntoView({ block: "center" }), 0);
    setOcupado(false);
  };

  // acciones inmediatas (logo y documentos): devuelven true si salieron bien
  const hacer = async (k, fn, texto) => {
    setOcupado(true); setMsg(null); error(k)(null);
    try { await fn(); setMsg(texto); onCambio(k === "datos"); setOcupado(false); return true; } catch (e) { error(k)(e); setOcupado(false); return false; }
  };
  const ponerLogo = (fn, texto) => hacer("datos", async () => { poner(await fn()); setVersion((v) => v + 1); }, texto);
  // del contrato solo se refresca lo guardado: no se pierde lo que se esté escribiendo
  const ponerDocs = (fn, texto) => hacer("contrato", async () => { const g = await fn(); setContrato((x) => ({ ...x, g })); }, texto);
  const abrirPortales = () => {
    error("portales")(null); setZbx({ cargando: true });
    api(`/clientes/${id}/zabbix`).then((r) => {
      const z = { todos: r.todos, filas: r.portales, error: r.error };
      setZbx({ ...z, base: eleccion(z) });
    }).catch((e) => { setZbx(null); error("portales")(e); });
  };

  const responder = async () => {
    if (pregunta.tipo === "descartar") return onCerrar();
    if (pregunta.tipo === "eliminar") { await api(`/clientes/${id}`, { metodo: "DELETE" }); onCambio(); return onCerrar(); }
    if (pregunta.tipo === "estado") {
      const r = await api(`/clientes/${id}/estado`, { metodo: "PATCH", datos: { activo: !c.activo } });
      setC((x) => ({ ...x, activo: r.activo })); setF((x) => ({ ...x, activo: r.activo }));
      setMsg(r.activo ? "Cliente habilitado." : "Cliente deshabilitado."); onCambio();
    }
    if (pregunta.tipo === "doc") {
      const d = pregunta.doc;
      const g = await api(`/clientes/${id}/contrato/documentos/${d.id}`, { metodo: "DELETE" });
      setContrato((x) => ({ ...x, g })); setMsg("Documento quitado."); onCambio();
    }
    setPregunta(null);
  };

  const titulo = id ? `${c.codigo} - ${c.nombre}` : "Nuevo cliente";
  const listo = f.codigo.trim().length >= 2 && f.nombre.trim().length >= 2;
  const ce = !edita;         // solo consulta
  const ca = !admin;         // solo Líder y Admin
  return (
    <>
      {createPortal(
        <div className="modal-fondo ficha-fondo" onMouseDown={(e) => e.target === e.currentTarget && cerrar()}>
          <div className="modal ficha" role="dialog" aria-modal="true" aria-label={titulo}>
            <header className="ficha-cab">
              {id && c.tiene_logo && <span className={`ficha-logo${c.logo_claro ? " oscura" : ""}`}><ImagenPrivada ruta={`/clientes/${id}/logo`} version={version} alt="" /></span>}
              <div className="ficha-nombre">
                <h2>{id ? c.nombre : "Nuevo cliente"}</h2>
                {id && <div className="ficha-etiquetas">
                  <span className="badge etq">{c.codigo}</span>
                  {c.servicio_soc && <span className="badge etq">SOC</span>}{c.servicio_noc && <span className="badge etq">NOC</span>}
                  <span className={`badge ${c.activo ? "contrato-vigente" : "contrato-vencido"}`}>{c.activo ? "Habilitado" : "Deshabilitado"}</span>
                  {c.uso && <span className="tenue">{c.uso}</span>}
                </div>}
              </div>
              <button className="btn fantasma ficha-x" aria-label="Cerrar" title="Cerrar" onClick={cerrar}>✕</button>
            </header>

            <div className="ficha-cuerpo" ref={cuerpo}>
              <div className="ficha-col">
                <Tarjeta titulo="Datos del cliente" error={errores.datos}>
                  <div className="grid g4">
                    <Campo etiqueta="Código"><input value={f.codigo} onChange={set("codigo")} maxLength={20} disabled={ca} /></Campo>
                    <Campo etiqueta="Nombre" className="ficha-3"><input value={f.nombre} onChange={set("nombre")} maxLength={200} disabled={ce} /></Campo>
                    <Campo etiqueta="Día de corte" ayuda={periodo(f.dia_corte || 1)} className="span2"><input type="number" min={1} max={28} value={f.dia_corte} onChange={set("dia_corte")} disabled={ce} /></Campo>
                    <div className="span2 ficha-checks">
                      <label className="check"><input type="checkbox" checked={f.servicio_soc} onChange={set("servicio_soc")} disabled={ce} /> Servicio SOC</label>
                      <label className="check"><input type="checkbox" checked={f.servicio_noc} onChange={set("servicio_noc")} disabled={ce} /> Servicio NOC</label>
                    </div>
                    <Campo etiqueta="EPS contratados" className="span2"><input type="number" value={f.eps_contratados} onChange={set("eps_contratados")} disabled={ce} /></Campo>
                    <Campo etiqueta="Fuentes por licencia" className="span2"><input type="number" value={f.fuentes_licencia} onChange={set("fuentes_licencia")} disabled={ce} /></Campo>
                  </div>
                  {id && edita && (
                    <div className="ficha-fila">
                      <span className={`ficha-logo grande${c.logo_claro ? " oscura" : ""}`}>{c.tiene_logo ? <ImagenPrivada ruta={`/clientes/${id}/logo`} version={version} alt={`Logo de ${c.codigo}`} /> : <span>Sin logo</span>}</span>
                      <div>
                        <div className="acciones">
                          <label className="btn chico">{c.tiene_logo ? "Reemplazar logo" : "Cargar logo"}
                            <input type="file" accept=".png,.jpg,.jpeg" hidden disabled={ocupado} onChange={(e) => { const a = e.target.files[0]; e.target.value = ""; if (a) ponerLogo(() => subirImagen(`/clientes/${id}/logo`, a, "PUT"), "Logo cargado."); }} /></label>
                          {c.tiene_logo && <button className="btn chico peligro" disabled={ocupado} onClick={() => ponerLogo(() => api(`/clientes/${id}/logo`, { metodo: "DELETE" }), "Logo quitado.")}>Quitar</button>}
                        </div>
                        <p className="tenue ficha-nota">PNG o JPG de hasta 5 MB, mejor con fondo transparente. Sale en la presentación.</p>
                      </div>
                    </div>
                  )}
                </Tarjeta>

                {id && edita && (
                  <Tarjeta titulo="Correos de las alertas" error={errores.correos}>
                    {correos ? <div className="grid">
                      <Campo etiqueta="Dominios del cliente" ayuda="solo se aceptan direcciones de estos dominios o de Wexler">
                        <input value={correos.f.dominios} onChange={setM("dominios")} placeholder="cliente.gov.co" /></Campo>
                      <Campo etiqueta="Para" ayuda="uno por línea, o pegue la lista de Outlook"><textarea rows={4} value={correos.f.para} onChange={setM("para")} /></Campo>
                      <Campo etiqueta="CC" ayuda={`además de ${correos.g.cc_fijo}, que va siempre`}><textarea rows={3} value={correos.f.cc} onChange={setM("cc")} /></Campo>
                      <p className="tenue ficha-nota">Copia oculta en todos los correos: {correos.g.cco_fijo}.{correos.g.por && ` Última modificación: ${correos.g.por}, ${fechaHora(correos.g.en)}.`}</p>
                    </div> : !errores.correos && <p className="tenue">Cargando…</p>}
                  </Tarjeta>
                )}
              </div>

              <div className="ficha-col">
                {id && verContrato && (
                  <Tarjeta titulo="Contrato y PMO" error={errores.contrato} nota={contrato && <Vigencia c={contrato.g} />}>
                    {contrato ? <>
                      <div className="grid g3">
                        <Campo etiqueta="Número de contrato"><input value={contrato.f.numero} onChange={setK("numero")} maxLength={60} disabled={ce} /></Campo>
                        <Campo etiqueta="Inicio"><input type="date" value={contrato.f.inicio} onChange={setK("inicio")} disabled={ce} /></Campo>
                        <Campo etiqueta="Finalización"><input type="date" value={contrato.f.fin} min={contrato.f.inicio || undefined} onChange={setK("fin")} disabled={ce} /></Campo>
                        <Campo etiqueta="PMO"><input value={contrato.f.pmo_nombre} onChange={setK("pmo_nombre")} maxLength={120} placeholder="Nombre" disabled={ce} /></Campo>
                        <Campo etiqueta="Correo del PMO"><input type="email" value={contrato.f.pmo_correo} onChange={setK("pmo_correo")} maxLength={160} disabled={ce} /></Campo>
                        <Campo etiqueta="Teléfono del PMO"><input value={contrato.f.pmo_telefono} onChange={setK("pmo_telefono")} maxLength={40} placeholder="+57 300 000 0000" disabled={ce} /></Campo>
                      </div>
                      <p className="tenue ficha-nota">Se marca «por vencer» {contrato.g.aviso_dias} días antes. Lo ven N2, N3, Líder, Administrador y CISO; el N1 no.</p>
                      <Documentos cliente={c} documentos={contrato.g.documentos} edita={edita} ocupado={ocupado} hacer={ponerDocs}
                                  onQuitar={(doc) => setPregunta({ tipo: "doc", doc })} onError={error("contrato")} />
                    </> : !errores.contrato && <p className="tenue">Cargando…</p>}
                  </Tarjeta>
                )}

                {edita && (
                  <Tarjeta titulo="Conexiones" nota={ca && "Las cambia el Líder SOC o el Administrador"}>
                    <div className="grid g2">
                      <Campo etiqueta="Fuente de los anexos del informe" ayuda={AYUDA_SIEM[f.fuente_siem]} className="span-todo">
                        <select value={f.fuente_siem} onChange={set("fuente_siem")} disabled={ca}>{Object.entries(FUENTES_SIEM).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Campo>
                      <Campo etiqueta="ID de entidad en GLPI"><input type="number" value={f.glpi_entidad_id} onChange={set("glpi_entidad_id")} placeholder="sin asignar" disabled={ca} /></Campo>
                      <Campo etiqueta="Carpeta en SharePoint" ayuda="vacío = el código"><input value={f.sharepoint_carpeta} onChange={set("sharepoint_carpeta")} maxLength={80} placeholder={f.codigo || "código"} disabled={ca} /></Campo>
                      <Campo etiqueta="Grupo de hosts en Zabbix" ayuda="vacío = sin Zabbix" className="span-todo"><input value={f.zabbix_grupo} onChange={set("zabbix_grupo")} maxLength={200} disabled={ca} /></Campo>
                      <label className="check span-todo"><input type="checkbox" checked={!!f.ia_activa} onChange={set("ia_activa")} disabled={ca} />
                        <span><b>Asistente de IA</b> <span className="tenue">· sus datos, anonimizados, pueden ir al servicio de IA para proponer análisis y textos del informe. Habilítelo solo si está aprobado.</span></span></label>
                    </div>
                  </Tarjeta>
                )}

                {id && edita && (c.zabbix_grupo || grupoCambio) && (
                  <Tarjeta titulo="Portales web en el informe (Zabbix)" error={errores.portales}
                           nota={c.zabbix_grupo && !grupoCambio && !zbx && (c.zabbix_portales_elegidos == null ? "Todos los del grupo" : `${c.zabbix_portales_elegidos} elegidos`)}>
                    {grupoCambio ? <p className="tenue" style={{ margin: 0 }}>Guarde el cambio de grupo para ver sus portales.</p>
                      : !zbx ? <button className="btn chico" onClick={abrirPortales}>Elegir portales</button>
                        : zbx.cargando ? <p className="tenue" style={{ margin: 0 }}>Consultando Zabbix…</p>
                          : <Portales z={zbx} setZ={(fn) => { tocar("portales"); setZbx(fn); }} />}
                  </Tarjeta>
                )}
              </div>
            </div>

            <footer className="ficha-pie">
              {id && admin && <div className="acciones">
                <button className="btn chico" disabled={ocupado} onClick={() => setPregunta({ tipo: "estado" })}>{c.activo ? "Deshabilitar" : "Habilitar"}</button>
                <button className="btn chico peligro" disabled={ocupado || !!c.uso} title={c.uso ? `No se puede eliminar: tiene ${c.uso}. Deshabilítelo.` : undefined} onClick={() => setPregunta({ tipo: "eliminar" })}>Eliminar</button>
              </div>}
              <span className="ficha-estado" role="status">
                {cambios.length ? <span className="badge contrato-por_vencer">Sin guardar: {cambios.length === 1 && !id ? "cliente nuevo" : enumerar(cambios.map((k) => NOMBRES[k]))}</span>
                  : msg ? <span className="badge contrato-vigente">{msg}</span> : null}
              </span>
              <button className="btn" disabled={ocupado} onClick={cerrar}>Cerrar</button>
              {edita && <button className="btn primario" disabled={!cambios.length || ocupado || !listo} onClick={guardar}>{ocupado ? "Procesando…" : id ? "Guardar cambios" : "Crear cliente"}</button>}
            </footer>
          </div>
        </div>, document.body)}

      {pregunta?.tipo === "descartar" && (
        <Confirmar peligro titulo="Hay cambios sin guardar" boton="Descartar cambios" onCerrar={() => setPregunta(null)} onAceptar={responder}>
          <p style={{ margin: 0 }}>{id ? `No se han guardado ${enumerar(cambios.map((k) => NOMBRES[k]))} de ${c.codigo}.` : "El cliente nuevo no se ha creado."} Si cierra la ficha, se pierden.</p>
        </Confirmar>
      )}
      {pregunta?.tipo === "doc" && (
        <Confirmar peligro titulo="Quitar documento" boton="Quitar" onCerrar={() => setPregunta(null)} onAceptar={responder}>
          <p style={{ margin: 0 }}>Se elimina «{pregunta.doc.nombre}» de la plataforma y no se puede recuperar. Queda registrado en la auditoría.</p>
        </Confirmar>
      )}
      {(pregunta?.tipo === "estado" || pregunta?.tipo === "eliminar") && (
        <Confirmar peligro={pregunta.tipo === "eliminar" || c.activo} onCerrar={() => setPregunta(null)} onAceptar={responder}
                   titulo={`${pregunta.tipo === "eliminar" ? "Eliminar" : c.activo ? "Deshabilitar" : "Habilitar"} ${c.codigo}`}
                   boton={pregunta.tipo === "eliminar" ? "Eliminar" : c.activo ? "Deshabilitar" : "Habilitar"}>
          <p style={{ margin: 0 }}>{pregunta.tipo === "eliminar" ? "Se borra el cliente con su lista de correos y no se puede recuperar. Si sigue en el Excel, una importación lo vuelve a crear."
            : c.activo ? "No se podrán registrar casos nuevos ni generar correos para este cliente. Sus casos e informes se conservan y los casos abiertos se pueden seguir gestionando."
              : "Volverá a aparecer al registrar casos y crear informes."}</p>
        </Confirmar>
      )}
    </>
  );
}
