import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, token } from "../api";
import { useAuth } from "../auth";
import { imagenesPegadas } from "../components/Adjuntos";
import { ImagenPrivada, subirImagen } from "../components/Imagen";
import TraerSharePoint from "../components/SharePoint";
import { PropuestaInforme } from "../components/AsistenteIA";
import { Campo, MsgError } from "../components/Ui";
import { AlertaAvatar } from "../components/Avatar";
import { duracion, fechaHora, num } from "../util";

const CRITS = ["Crítica", "Alta", "Media", "Baja"];
const FINAL_OK = "Informe marcado como final.";
const NOMBRE_ANEXO = { paises_entrantes: "Países entrantes", paises_salientes: "Países salientes", vpn: "Inicios de sesión VPN fuera de Colombia",
  puertos: "Puertos no comunes", ips: "Ataques IPS", fuentes: "Fuentes integradas (SOC)", fuentes_noc: "Fuentes integradas (NOC)",
  eps_actual: "EPS del periodo", eps: "Histórico de EPS" };
// Lo que trae «Traer de Zabbix» (solo para los clientes con grupo de Zabbix)
const NOMBRE_ZABBIX = { noc_zabbix: "Eventos NOC (Zabbix)", portales_web: "Disponibilidad de portales web (Zabbix)", agentes_noc: "Fuentes NOC: agentes de Zabbix" };
// El EPS del periodo no es un anexo guardado: es el «Promedio de EPS» de los datos del servicio (lo llena el archivo de una columna)
// anexos cargados sin archivo para enviar (envio_sin_archivo)
const SIN_ARCHIVO = {
  sharepoint: "Se trajo de SharePoint: no hace falta enviarlo.",
  excel: "Vino en el Excel del informe: cargue el CSV de este anexo para poder enviarlo.",
  antes: "Se cargó antes de que la plataforma guardara los archivos: vuelva a cargarlo para poder enviarlo.",
};
const SIN_CARGAR = { eps_actual: "sin cargar (sin el promedio se omite la sección de EPS)" };

async function descargar(ruta, nombre) {
  const r = await fetch(`/api${ruta}`, { headers: { Authorization: `Bearer ${token.get()}` } });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail || `Error ${r.status}`);
  const blob = await r.blob();
  const nombreServidor = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "")?.[1];
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = nombreServidor || nombre; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function TablaServicio({ s, d, clienteId }) {
  const casos = (p) => `/casos?cliente_id=${clienteId}&servicio=${s}&desde=${p.inicio}&hasta=${p.fin}`;
  return (
    <div className="tabla-scroll">
      <table className="tabla">
        <thead><tr><th>{s}</th>{d.periodos.map((p) => <th key={p.inicio} className="num">{p.corta}</th>)}</tr></thead>
        <tbody>
          <tr><td><b>Eventos escalados</b></td>{d.periodos.map((p) => (
            <td key={p.inicio} className="num"><Link to={casos(p)} target="_blank" title="Ver los casos de este periodo"><b>{num(p.total)}</b></Link></td>))}</tr>
          {CRITS.map((c) => <tr key={c}><td>{c}</td>{d.periodos.map((p) => <td key={p.inicio} className="num">{num(p.criticidad[c])}</td>)}</tr>)}
          <tr><td>Con retroalimentación</td>{d.periodos.map((p) => <td key={p.inicio} className="num">{num(p.con_retro)}</td>)}</tr>
          <tr><td>Tiempo mediano de reporte</td>{d.periodos.map((p) => <td key={p.inicio} className="num">{duracion(p.mediana_minutos)}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

export default function InformeEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const { puede } = useAuth();
  const [inf, setInf] = useState(null);
  const [f, setF] = useState(null);           // campos editables
  const [sucio, setSucio] = useState(false);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  const [carga, setCarga] = useState(null);
  const [sp, setSp] = useState(false);       // ventana «Traer de SharePoint»
  const archivo = useRef(null);

  const aplicar = useCallback((d) => {
    setInf(d);
    setF({ eps_promedio: d.eps_promedio ?? "", fuentes_integradas: d.fuentes_integradas ?? "", boletines_enviados: d.boletines_enviados ?? "",
      boletines: d.boletines, actividades: d.actividades, textos: { ...d.textos } });
    setSucio(false);
  }, []);
  useEffect(() => { api(`/informes/${id}`).then(aplicar).catch(setError); }, [id, aplicar]);

  useEffect(() => {
    const aviso = (e) => { if (sucio) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [sucio]);

  if (!inf || !f) return error ? <MsgError e={error} /> : <div className="vacio">Cargando…</div>;
  const final = inf.estado === "FINAL";
  const editable = !final && puede("informes.editar");
  const cambiar = (k, v) => { setF((x) => ({ ...x, [k]: v })); setSucio(true); };
  const cambiarTexto = (k, v) => { setF((x) => ({ ...x, textos: { ...x.textos, [k]: v } })); setSucio(true); };
  // forma funcional: la carga de la imagen termina después y no debe pisar lo que se escribió mientras tanto
  const cambiarBoletin = (i, k, v) => { setF((x) => ({ ...x, boletines: x.boletines.map((b, j) => (j === i ? { ...b, [k]: v } : b)) })); setSucio(true); };
  const imagenBoletin = async (i, archivo) => {
    if (!archivo) return;
    setOcupado(`img${i}`); setError(null);
    try { cambiarBoletin(i, "imagen_id", (await subirImagen(`/informes/${id}/imagenes`, archivo)).id); } catch (e) { setError(e); }
    setOcupado(null);
  };

  const accion = async (nombre, fn, ok) => {
    setOcupado(nombre); setError(null); setMsg(null);
    try { const r = await fn(); if (r) aplicar(r.informe || r); if (ok) setMsg(ok); } catch (e) { setError(e); }
    setOcupado(null);
  };
  // envío a SharePoint de los anexos cargados a mano (todos los pendientes o uno)
  const enviarSp = async (tipos) => {
    setOcupado("sharepoint"); setError(null); setMsg(null);
    try {
      const r = await api(`/informes/${id}/sharepoint/enviar`, { metodo: "POST", datos: tipos ? { tipos } : {} });
      aplicar(r.informe);
      if (r.errores.length) setError(new Error(`Enviados: ${r.enviados}. No se enviaron: ${r.errores.join("; ")}`));
      else setMsg(r.enviados === 1 ? "Se envió 1 anexo a SharePoint." : `Se enviaron ${r.enviados} anexos a SharePoint.`);
    } catch (e) { setError(e); }
    setOcupado(null);
  };
  const datosGuardar = () => ({
    eps_promedio: f.eps_promedio === "" ? null : Number(f.eps_promedio),
    fuentes_integradas: f.fuentes_integradas === "" ? null : Number(f.fuentes_integradas),
    boletines_enviados: f.boletines_enviados === "" ? null : Number(f.boletines_enviados),
    boletines: f.boletines.filter((b) => b.nombre?.trim()),
    actividades: f.actividades.filter((a) => a.actividad?.trim()).map((a) => ({ ...a, frente: a.frente?.trim() || "General", avance: Number(a.avance) || 0, compromiso: a.compromiso || null })),
    textos: f.textos,
  });
  const guardar = () => accion("guardar", () => api(`/informes/${id}`, { metodo: "PUT", datos: datosGuardar() }), "Cambios guardados.");
  const conGuardado = async (fn) => { if (sucio && editable) await api(`/informes/${id}`, { metodo: "PUT", datos: datosGuardar() }).then(aplicar); return fn(); };

  const subir = async (lista) => {
    if (!lista?.length) return;
    const fd = new FormData();
    [...lista].forEach((a) => fd.append("archivos", a));
    setOcupado("anexos"); setError(null); setMsg(null); setCarga(null);
    try {
      const r = await fetch(`/api/informes/${id}/anexos`, { method: "POST", headers: { Authorization: `Bearer ${token.get()}` }, body: fd });
      const c = await r.json();
      if (!r.ok) throw new Error(c?.detail || `Error ${r.status}`);
      aplicar(c.informe);
      setCarga(c);
    } catch (e) { setError(e); }
    setOcupado(null);
    if (archivo.current) archivo.current.value = "";
  };
  const regenerar = (claves) => {
    if (!claves && !window.confirm("Se reemplazarán todos los textos por la redacción automática con los datos actuales. ¿Continuar?")) return;
    accion("regenerar", () => conGuardado(() => api(`/informes/${id}/textos/regenerar`, { metodo: "POST", datos: { claves } })),
      claves ? "Texto regenerado." : "Textos regenerados.");
  };
  const servicios = Object.entries(inf.metricas.servicios);
  const clavesVisibles = Object.entries(inf.claves_textos).filter(([k]) => {
    const s = k.split("_").pop();
    return !["SOC", "NOC"].includes(s) || inf.metricas.servicios[s];
  });

  return (
    <>
      <div className="cabecera">
        <div>
          <h1>Informe {inf.cliente.codigo} · {inf.nombre}</h1>
          <p>{inf.cliente.nombre} · {inf.periodo} · {final ? <span className="badge est-CON_RETRO">Final</span> : <span className="badge etq">Borrador</span>}</p>
        </div>
        <div className="acciones">
          <Link className="btn" to="/informes">Volver</Link>
          <button className="btn primario" disabled={!!ocupado} onClick={() => accion("docx", () => conGuardado(() => descargar(`/informes/${id}/docx`, "informe.docx")))}>
            {ocupado === "docx" ? "Generando…" : "Descargar Word"}</button>
          <button className="btn primario" disabled={!!ocupado} onClick={() => accion("pdf", () => conGuardado(() => descargar(`/informes/${id}/pdf`, "informe.pdf")))}>
            {ocupado === "pdf" ? "Generando…" : "Descargar PDF"}</button>
          <button className="btn" disabled={!!ocupado} title="Libro con una hoja por anexo: eventos, fuentes, países, puertos, IPS, VPN, NOC y portales" onClick={() => accion("anexo", () => conGuardado(() => descargar(`/informes/${id}/anexo.xlsx`, "anexo.xlsx")))}>
            {ocupado === "anexo" ? "Generando…" : "Descargar anexo Excel"}</button>
        </div>
      </div>
      <div className="panel">
        <h2>Presentaciones</h2>
        <div className="grid g2">{[["ejecutiva", "Ejecutiva", "Fondo claro y con detalle, para enviar al cliente en PDF: comportamiento, pendientes, actividades y anexo de eventos.", "Informe ejecutivo"],
          ["interactiva", "Interactiva", "Fondo oscuro y animada, para exponer en reunión.", "Presentación"]].map(([k, t, d, nom]) => (
          <div key={k}>
            <b>{t}</b><p className="tenue" style={{ margin: "2px 0 8px" }}>{d}</p>
            <div className="acciones">
              <Link className={`btn chico ${k === "ejecutiva" ? "primario" : ""}`} to={`/informes/${id}/presentacion?estilo=${k}`} target="_blank" rel="noopener"
                    onClick={(e) => { if (sucio) { e.preventDefault(); window.alert("Guarde los cambios antes de ver la presentación."); } }}>Ver</Link>
              <button className={`btn chico ${k === "ejecutiva" ? "primario" : ""}`} disabled={!!ocupado} onClick={() => accion(`pdf_${k}`, () => conGuardado(() => descargar(`/informes/${id}/presentacion.pdf?estilo=${k}`, `${nom}.pdf`)))}>{ocupado === `pdf_${k}` ? "Generando…" : "Descargar PDF"}</button>
              <button className="btn chico" disabled={!!ocupado} title="Un solo archivo que se abre con doble clic" onClick={() => accion(`html_${k}`, () => conGuardado(() => descargar(`/informes/${id}/presentacion?descargar=true&estilo=${k}`, `${nom}.html`)))}>{ocupado === `html_${k}` ? "Generando…" : "Descargar HTML"}</button>
            </div>
          </div>
        ))}</div>
      </div>
      {msg && <AlertaAvatar pose={msg === FINAL_OK ? "escudo" : null}>{msg}</AlertaAvatar>}
      <MsgError e={error} />
      {final && <div className="alerta aviso">Informe final: las cifras quedaron congeladas el {fechaHora(inf.metricas.calculado_en)} y no se puede editar.</div>}

      <div className="panel">
        <h2>1. Casos del periodo (desde la bitácora)</h2>
        <p className="tenue" style={{ marginTop: 0 }}>Se comparan los tres últimos periodos según el día de corte del cliente. Haga clic en un total para ver esos casos y conciliarlos.{!final && " Las cifras se recalculan cada vez que se genera el informe."}</p>
        <div className={servicios.length > 1 ? "grid g2" : ""}>{servicios.map(([s, d]) => <TablaServicio key={s} s={s} d={d} clienteId={inf.cliente.id} />)}</div>
        {!servicios.length && <p className="tenue">El cliente no tiene casos en estos periodos.</p>}
      </div>

      <div className="panel">
        <h2>2. Anexos de {inf.fuente_siem.nombre}</h2>
        <p className="tenue" style={{ marginTop: 0 }}>
          Cargue los CSV exportados de {inf.fuente_siem.nombre} (países entrantes y salientes, puertos, ataques IPS, fuentes, EPS) o el Excel del informe con sus hojas.
          El tipo se reconoce por los encabezados. Un archivo nuevo del mismo tipo reemplaza al anterior.
          {inf.fuente_siem.codigo === "WAZUH" && " De Wazuh se leen las tablas de países, puertos e IPS exportadas en CSV; los puertos entrantes y los salientes pueden venir en archivos separados. Solo se cuenta el tráfico permitido con direcciones públicas."}
          {inf.fuente_siem.codigo === "SECURONIX" && " Los archivos de Securonix aún no se leen: solo si tienen las columnas del formato general."}
        </p>
        {editable && (
          <div className="acciones" style={{ marginBottom: 12 }}>
            <input ref={archivo} type="file" multiple accept=".csv,.txt,.xlsx,.xlsm" style={{ display: "none" }} onChange={(e) => subir(e.target.files)} />
            <button className="btn primario" disabled={!!ocupado} onClick={() => archivo.current.click()}>{ocupado === "anexos" ? "Procesando…" : "Cargar archivos"}</button>
            {inf.sharepoint && <button className="btn" disabled={!!ocupado} onClick={() => { setError(null); setMsg(null); setCarga(null); setSp(true); }}>Traer de SharePoint</button>}
            {inf.zabbix?.activo && inf.zabbix.grupo && <button className="btn" disabled={!!ocupado} onClick={() => accion("zabbix", () => api(`/informes/${id}/zabbix`, { metodo: "POST" }), "Datos de Zabbix actualizados.")}>{ocupado === "zabbix" ? "Consultando Zabbix…" : "Traer de Zabbix"}</button>}
          </div>
        )}
        {sp && <TraerSharePoint id={id} onCerrar={() => setSp(false)} onCargado={(c) => { setSp(false); aplicar(c.informe); setCarga(c); }} />}
        {carga && (
          <div className={`alerta ${carga.errores.length || carga.resultados.some((r) => r.tablas.some((t) => t.avisos)) ? "aviso" : "ok"}`}>
            {carga.resultados.map((r) => <div key={r.ruta || r.archivo}><b>{r.archivo}:</b> {r.tablas.map((t) => `${t.nombre} (${t.resumen})`).join(" · ")}{r.ruta && <span className="tenue"> · SharePoint: {r.ruta}</span>}
              {[...new Set(r.tablas.flatMap((t) => t.avisos || []))].map((a) => <div key={a} className="tenue">⚠ {a}</div>)}</div>)}
            {carga.errores.map((e) => <div key={e}>⚠ {e}</div>)}
          </div>
        )}
        <table className="tabla">
          <thead><tr><th>Anexo</th><th>Contenido</th><th></th></tr></thead>
          <tbody>
            {[...Object.entries(NOMBRE_ANEXO), ...(inf.zabbix?.grupo || Object.keys(NOMBRE_ZABBIX).some((k) => inf.anexos_resumen[k]) ? Object.entries(NOMBRE_ZABBIX) : [])].map(([k, nombre]) => {
              const r = k === "eps_actual" ? (inf.eps_promedio != null ? `${num(inf.eps_promedio)} EPS · se puede corregir en «3. Datos del servicio»` : null) : inf.anexos_resumen[k];
              const vacio = SIN_CARGAR[k] || (k === "eps" && inf.eps_promedio != null ? "sin cargar (la gráfica muestra solo este periodo; los siguientes informes lo heredan)"
                : NOMBRE_ZABBIX[k] ? (inf.zabbix?.activo ? (inf.zabbix.traido_en ? "Zabbix no devolvió datos" : "sin traer: use «Traer de Zabbix»") : "Zabbix no está configurado (Configuración → Zabbix)")
                  : "sin cargar (la sección se omite del informe)");
              return (
                <tr key={k}>
                  <td>{nombre}</td>
                  <td>{r || <span className="tenue">{vacio}</span>}</td>
                  <td style={{ textAlign: "right" }}>{r && editable && !["eps", "eps_actual"].includes(k) &&
                    <button className="btn chico peligro" onClick={() => accion("quitar", () => api(`/informes/${id}/anexos/${k}`, { metodo: "DELETE" }))}>Quitar</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {(() => {
          const lista = inf.envio_sharepoint || [], sin = inf.envio_sin_archivo || [];
          const pendientes = lista.filter((a) => !a.enviado_en).length;
          const envia = inf.sharepoint && puede("informes.editar");
          return (
            <div className="envio-sp">
              <div className="cabecera" style={{ margin: "18px 0 8px" }}>
                <div><h3 style={{ margin: 0 }}>Enviar a SharePoint</h3>
                  <p className="tenue">Los archivos cargados a mano van a la carpeta de su anexo y del cliente, con el nombre del periodo. Si ya hay uno, SharePoint lo reemplaza y guarda la versión anterior.</p></div>
                {envia && pendientes > 0 && <button className="btn primario" disabled={!!ocupado} onClick={() => enviarSp()}>
                  {ocupado === "sharepoint" ? "Enviando…" : `Enviar ${pendientes === 1 ? "1 anexo" : `${pendientes} anexos`} a SharePoint`}</button>}
              </div>
              {!inf.sharepoint && <div className="alerta aviso">SharePoint no está activado: para enviar o traer anexos, actívelo en{" "}
                {puede("config.admin") ? <Link to="/configuracion">Configuración → SharePoint</Link> : "Configuración → SharePoint (lo hace un administrador)"}.</div>}
              {!lista.length && !sin.length && <p className="tenue">Aún no hay archivos para enviar: cargue los anexos con «Cargar archivos».</p>}
              {(lista.length > 0 || sin.length > 0) && <div className="tabla-scroll"><table className="tabla">
                <thead><tr><th>Anexo</th><th>Archivo cargado</th><th>En SharePoint</th><th>Estado</th><th></th></tr></thead>
                <tbody>{inf.envio_sharepoint.map((a) => (
                  <tr key={a.tipo}>
                    <td>{a.nombre_tipo}</td>
                    <td>{a.archivo}<div className="tenue" style={{ fontSize: 12 }}>{Math.max(1, Math.round(a.tamano / 1024))} KB · {a.subido_por}</div></td>
                    <td className="mono" style={{ overflowWrap: "anywhere" }}>{a.ruta || a.destino}</td>
                    <td>{a.enviado_en
                      ? <><span className="badge est-CON_RETRO">Enviado</span><div className="tenue" style={{ fontSize: 12 }}>{fechaHora(a.enviado_en)} · {a.enviado_por}</div></>
                      : a.error ? <><span className="badge crit-Alta">No se envió</span><div className="tenue" style={{ fontSize: 12 }}>{a.error}</div></>
                        : <span className="badge etq">Pendiente</span>}</td>
                    <td style={{ textAlign: "right" }}>{envia && a.enviado_en && <button className="btn chico" disabled={!!ocupado} onClick={() => enviarSp([a.tipo])}>Reenviar</button>}</td>
                  </tr>
                ))}
                {sin.map((a) => (
                  <tr key={`sin-${a.tipo}`}>
                    <td>{a.nombre_tipo}</td>
                    <td colSpan={2} className="tenue">{SIN_ARCHIVO[a.motivo]}</td>
                    <td><span className={`badge ${a.motivo === "sharepoint" ? "est-CON_RETRO" : "etq"}`}>{a.motivo === "sharepoint" ? "Ya está allá" : "Vuelva a cargarlo"}</span></td>
                    <td></td>
                  </tr>
                ))}</tbody>
              </table></div>}
            </div>
          );
        })()}
      </div>

      <div className="panel">
        <h2>3. Datos del servicio</h2>
        <div className="grid g3">
          <Campo etiqueta="Promedio de EPS del periodo" ayuda={inf.eps_contratados ? `${num(inf.eps_contratados)} contratados` : undefined}>
            <input type="number" step="0.01" min="0" value={f.eps_promedio} disabled={!editable} onChange={(e) => cambiar("eps_promedio", e.target.value)} />
          </Campo>
          <Campo etiqueta="Fuentes integradas"><input type="number" min="0" value={f.fuentes_integradas} disabled={!editable} onChange={(e) => cambiar("fuentes_integradas", e.target.value)} /></Campo>
          <Campo etiqueta="Boletines enviados en el periodo"><input type="number" min="0" value={f.boletines_enviados} disabled={!editable} onChange={(e) => cambiar("boletines_enviados", e.target.value)} /></Campo>
        </div>
        {inf.eps_historico.length > 0 && <p className="tenue" style={{ marginBottom: 0 }}>EPS de periodos anteriores: {inf.eps_historico.map((x) => `${x.periodo} ${num(x.valor)}`).join(" · ")}</p>}
      </div>

      <div className="panel">
        <div className="cabecera" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>4. Boletines de inteligencia de amenazas</h2>
          {editable && <button className="btn chico" onClick={() => cambiar("boletines", [...f.boletines, { nombre: "", tipo: "", fecha: "", resumen: "" }])}>+ Agregar boletín</button>}
        </div>
        {!f.boletines.length && <p className="tenue">Sin boletines: la sección se omite del informe.</p>}
        {f.boletines.map((b, i) => (
          <div key={i} className="grid g4" style={{ borderTop: "1px solid var(--borde)", paddingTop: 12, marginTop: 12 }}
               onPaste={(e) => { const p = editable ? imagenesPegadas(e) : []; if (p.length) { e.preventDefault(); imagenBoletin(i, p[0]); } }}>
            <Campo etiqueta="Nombre de la amenaza" className="span2"><input value={b.nombre} disabled={!editable} onChange={(e) => cambiarBoletin(i, "nombre", e.target.value)} /></Campo>
            <Campo etiqueta="Tipo"><input value={b.tipo || ""} disabled={!editable} onChange={(e) => cambiarBoletin(i, "tipo", e.target.value)} /></Campo>
            <Campo etiqueta="Fecha"><input type="date" value={b.fecha || ""} disabled={!editable} onChange={(e) => cambiarBoletin(i, "fecha", e.target.value)} /></Campo>
            <Campo etiqueta="Resumen e impacto" className="span-todo"><textarea rows={3} value={b.resumen || ""} disabled={!editable} onChange={(e) => cambiarBoletin(i, "resumen", e.target.value)} /></Campo>
            <div className="span-todo boletin-img">
              {b.imagen_id ? <ImagenPrivada ruta={`/informes/${id}/imagenes/${b.imagen_id}`} alt={`Imagen de ${b.nombre}`} /> : <span className="tenue">Sin imagen</span>}
              {editable && <div className="acciones">
                <label className="btn chico">{ocupado === `img${i}` ? "Cargando…" : b.imagen_id ? "Cambiar imagen" : "Cargar imagen"}
                  <input type="file" accept=".png,.jpg,.jpeg" hidden disabled={!!ocupado} onChange={(e) => { const a = e.target.files[0]; e.target.value = ""; imagenBoletin(i, a); }} /></label>
                {b.imagen_id && <button type="button" className="btn chico" onClick={() => cambiarBoletin(i, "imagen_id", null)}>Quitar imagen</button>}
                <span className="tenue">PNG o JPG; también puede pegarla con Ctrl+V en cualquier campo del boletín.</span>
              </div>}
            </div>
            {editable && <div><button className="btn chico peligro" onClick={() => cambiar("boletines", f.boletines.filter((_, j) => j !== i))}>Quitar boletín</button></div>}
          </div>
        ))}
      </div>

      <div className="panel">
        <div className="cabecera" style={{ marginBottom: 8 }}>
          <div><h2 style={{ margin: 0 }}>5. Actividades y pendientes</h2>
            <p className="tenue" style={{ margin: "4px 0 0" }}>Solo en la presentación ejecutiva. Las que no estén al 100 % pasan al informe siguiente.</p></div>
          {editable && <button className="btn chico" onClick={() => cambiar("actividades", [...f.actividades, { frente: f.actividades.at(-1)?.frente || "", actividad: "", responsable: "WX", avance: 0, compromiso: "" }])}>+ Agregar actividad</button>}
        </div>
        {!f.actividades.length && <p className="tenue" style={{ margin: 0 }}>Sin actividades: la página se omite.</p>}
        {f.actividades.map((a, i) => {
          const set = (k) => (e) => cambiar("actividades", f.actividades.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));
          return (
            <div key={i} className="fila-act">
              <input value={a.frente} disabled={!editable} onChange={set("frente")} placeholder="Frente (SIEM, SOAR…)" list="frentes" maxLength={80} />
              <input value={a.actividad} disabled={!editable} onChange={set("actividad")} placeholder="Actividad" maxLength={300} />
              <select value={a.responsable} disabled={!editable} onChange={set("responsable")}><option value="WX">Wexler</option><option value="CLIENTE">{inf.cliente.codigo}</option><option value="AMBOS">Ambos</option></select>
              <select value={a.avance} disabled={!editable} onChange={set("avance")}>{[...new Set([0, 10, 25, 50, 75, 90, 100, Number(a.avance)])].sort((x, y) => x - y).map((v) => <option key={v} value={v}>{v} %</option>)}</select>
              <input type="date" value={a.compromiso || ""} disabled={!editable} onChange={set("compromiso")} title="Fecha de compromiso" />
              {editable && <button className="btn chico peligro" onClick={() => cambiar("actividades", f.actividades.filter((_, j) => j !== i))}>Quitar</button>}
            </div>
          );
        })}
        <datalist id="frentes">{[...new Set(f.actividades.map((a) => a.frente).filter(Boolean))].map((x) => <option key={x} value={x} />)}</datalist>
      </div>

      <div className="panel">
        <div className="cabecera" style={{ marginBottom: 8 }}>
          <div><h2 style={{ margin: 0 }}>6. Textos del informe</h2>
            <p className="tenue" style={{ margin: "4px 0 0" }}>Redactados automáticamente con los datos; revíselos y ajústelos antes de generar. Separe párrafos con una línea en blanco.</p></div>
          {editable && <button className="btn chico" disabled={!!ocupado} onClick={() => regenerar(null)}>Regenerar todos</button>}
        </div>
        {editable && inf.ia?.activo && (inf.ia.cliente
          ? <PropuestaInforme id={id} etiquetas={inf.claves_textos} actuales={f.textos} onUsar={cambiarTexto} />
          : <p className="tenue" style={{ marginTop: 0 }}>El asistente de IA no está habilitado para {inf.cliente.codigo} (ficha del cliente → Conexiones).</p>)}
        <div className="grid">
          {clavesVisibles.map(([k, etiqueta]) => (
            <Campo key={k} etiqueta={<span className="acciones" style={{ justifyContent: "space-between", width: "100%" }}>{etiqueta}
              {editable && <button type="button" className="btn fantasma chico" onClick={(e) => { e.preventDefault(); regenerar([k]); }}>Regenerar</button>}</span>}>
              <textarea rows={k === "recomendaciones" ? 8 : 4} value={f.textos[k] || ""} disabled={!editable} onChange={(e) => cambiarTexto(k, e.target.value)}
                        placeholder="Sin texto: la parte correspondiente queda vacía." />
            </Campo>
          ))}
        </div>
      </div>

      <div className="panel acciones" style={{ position: "sticky", bottom: 0, justifyContent: "space-between", zIndex: 4 }}>
        <div className="acciones">
          {editable && <button className="btn primario" disabled={!sucio || !!ocupado} onClick={guardar}>{ocupado === "guardar" ? "Guardando…" : sucio ? "Guardar cambios" : "Sin cambios"}</button>}
          {sucio && <span className="tenue">Hay cambios sin guardar</span>}
        </div>
        <div className="acciones">
          {puede("informes.cerrar") && !final && (
            <button className="btn" disabled={!!ocupado} onClick={() => window.confirm("Al marcarlo como final se congelan las cifras y ya no se puede editar. ¿Continuar?") &&
              accion("estado", () => conGuardado(() => api(`/informes/${id}/estado`, { metodo: "POST", datos: { estado: "FINAL" } })), FINAL_OK)}>Marcar como final</button>
          )}
          {puede("informes.cerrar") && final && (
            <button className="btn" disabled={!!ocupado} onClick={() => accion("estado", () => api(`/informes/${id}/estado`, { metodo: "POST", datos: { estado: "BORRADOR" } }), "El informe volvió a borrador.")}>Volver a borrador</button>
          )}
          {puede("informes.cerrar") && !final && (
            <button className="btn peligro" disabled={!!ocupado} onClick={async () => {
              if (!window.confirm("¿Eliminar este informe borrador?")) return;
              try { await api(`/informes/${id}`, { metodo: "DELETE" }); nav("/informes"); } catch (e) { setError(e); }
            }}>Eliminar</button>
          )}
        </div>
      </div>
    </>
  );
}
