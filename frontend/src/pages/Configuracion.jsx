import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Campo, Confirmar, Modal, MsgError } from "../components/Ui";
import PasosSharePoint from "../components/PasosSharePoint";
import Pantallas from "../components/Pantallas";
import BitacoraRespaldo from "../components/BitacoraRespaldo";
import { MedicionIA } from "../components/AsistenteIA";
import { copiarTexto, duracion, fecha, fechaHora, num, olvidarGlpi } from "../util";

const SECCIONES = [
  ["Plataforma", [["sistema", "Estado"], ["general", "General"]]],
  ["Correo", [["correo_cliente", "Correo al cliente"], ["avisos", "Avisos internos"]]],
  ["Integraciones", [["glpi", "GLPI"], ["fortisiem", "FortiSIEM"], ["zabbix", "Zabbix"], ["sharepoint", "SharePoint"], ["ia", "Asistente de IA"], ["conexiones", "Otras APIs"]]],
  ["Acceso externo", [["pantallas", "Pantallas del SOC"], ["claves", "Claves de acceso"]]],
];
const PESTANAS = SECCIONES.flatMap(([, l]) => l);
const INTRO = {
  sistema: "Salud de la plataforma y de sus integraciones. Lo que tiene error o falta configurar aparece primero.",
  conexiones: "Registro de otros servicios (VirusTotal, AbuseIPDB…). Se guardan y se prueban; usarlos dentro de los casos requiere desarrollo.",
  pantallas: "Vistas en movimiento para los televisores del SOC. Cada pantalla tiene su propio enlace de solo lectura, que se puede cambiar o deshabilitar. Muestran totales y los últimos casos: nunca analistas, IP internas ni el detalle del caso.",
  claves: "Para que otro sistema (por ejemplo Power BI) consulte esta plataforma. Son de solo lectura, vencen y se pueden revocar. Entregan datos del caso, sin análisis ni registros.",
  general: "Parámetros de toda la plataforma. El SLA es el tiempo entre la alerta del SIEM y el reporte al cliente: cambia el cumplimiento en inicio, tablero, casos e informes en borrador; los finales no cambian.",
  correo_cliente: "Datos fijos del borrador de alerta. Los destinatarios de cada cliente se administran en Clientes → Correos. La plataforma no envía correos a clientes.",
  avisos: "Correos automáticos solo para el equipo de Wexler: casos por revisar, devueltos y fallas de GLPI. Llevan número, cliente, alerta y criticidad, sin el detalle del caso.",
  glpi: "Integración de tickets con GLPI 10 u 11 (API «Legacy»). El estado del ticket sigue al del caso según lo que elija abajo.",
  fortisiem: "Guarda y prueba la conexión. Por ahora los anexos se siguen cargando por archivo en cada informe.",
  zabbix: "Solo lectura, para el informe de los clientes con monitoreo NOC en Zabbix: eventos de los tres periodos, Top 10 de alertas, disponibilidad de portales web y estado de los agentes. Cada cliente se asocia a su grupo de hosts (menú Clientes) y en el informe se usa «Traer de Zabbix».",
  ia: "Propone textos del informe y el análisis de los casos con Gemini. Nunca guarda ni envía nada por su cuenta: el usuario decide qué usa. Solo funciona con los clientes habilitados en su ficha (Conexiones), y antes de enviar se ocultan IP, correos, dominios, usuarios, equipos y el nombre del cliente. Cada consulta queda registrada.",
  sharepoint: "Anexos del informe en las carpetas de SharePoint: se traen de allá o se envían los cargados en el informe; y la bitácora Excel de respaldo, que se envía sola (nunca se borra nada). «Carpeta sincronizada» usa la carpeta de OneDrive montada en el equipo (SHAREPOINT_CARPETA_LOCAL en el .env); «Microsoft Graph» necesita una aplicación de Entra ID con Sites.Selected y rol write sobre el sitio.",
};

function Entrada({ c, valor, onCambio, borrar, onBorrar }) {
  const set = (e) => onCambio(e.target.value);
  const ayuda = [c.ayuda, c.clave.startsWith("sla_") && Number(valor) >= 60 && duracion(Number(valor)), c.ilegible && "no se pudo leer: escríbala de nuevo"].filter(Boolean).join(" · ") || undefined;
  if (c.tipo === "si_no") return <label className="check"><input type="checkbox" checked={!!valor} onChange={(e) => onCambio(e.target.checked)} /><span>{c.etiqueta}{c.ayuda && <span className="ayuda"> · {c.ayuda}</span>}</span></label>;
  if (c.tipo === "opcion") return <Campo etiqueta={c.etiqueta} ayuda={ayuda}><select value={valor ?? ""} onChange={set}>{c.opciones.map((o) => <option key={o} value={o}>{c.nombres?.[o] || o}</option>)}</select></Campo>;
  if (c.tipo === "correos" && !c.uno) return <Campo etiqueta={c.etiqueta} ayuda={ayuda}><textarea rows={2} value={valor ?? ""} onChange={set} /></Campo>;
  if (c.tipo === "secreto") return (
    <Campo etiqueta={c.etiqueta} ayuda={ayuda}>
      <div className="acciones" style={{ flexWrap: "nowrap" }}>
        <input type="password" autoComplete="new-password" value={valor || ""} disabled={borrar} onChange={set}
               placeholder={borrar ? "se borrará al guardar" : c.definida ? "guardada · escriba para reemplazarla" : "sin definir"} />
        {c.definida && <button type="button" className="btn chico" onClick={(e) => { e.preventDefault(); onBorrar(); }}>{borrar ? "Deshacer" : "Borrar"}</button>}
      </div>
    </Campo>
  );
  return <Campo etiqueta={c.etiqueta} ayuda={ayuda}><input type={c.tipo === "entero" ? "number" : "text"} min={c.min} max={c.max} value={valor ?? ""} onChange={set} autoComplete="off" /></Campo>;
}

function Grupo({ g, onGuardado, children }) {
  const inicial = useCallback(() => Object.fromEntries(g.campos.filter((c) => c.tipo !== "secreto").map((c) => [c.clave, c.valor])), [g]);
  const [f, setF] = useState(inicial);
  const [borrar, setBorrar] = useState([]);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [restablecer, setRestablecer] = useState(false);
  useEffect(() => { setF(inicial()); setBorrar([]); }, [inicial]);
  const cambiada = g.campos.some((c) => c.origen === "pantalla");
  const ultimo = g.campos.filter((c) => c.en).sort((a, b) => (a.en < b.en ? 1 : -1))[0];

  const guardar = async (e) => {
    e.preventDefault();
    setOcupado(true); setError(null); setMsg(null);
    const valores = {};
    g.campos.forEach((c) => {
      const v = f[c.clave];
      if (c.tipo === "secreto") { if (v) valores[c.clave] = v; } else if (c.tipo === "entero") valores[c.clave] = v === "" || v === null ? null : Number(v); else valores[c.clave] = v;
    });
    try { onGuardado(await api(`/config/${g.grupo}`, { metodo: "PUT", datos: { valores, borrar } })); olvidarGlpi(); setMsg("Configuración guardada. Ya está en uso."); }
    catch (err) { setError(err); }
    setOcupado(false);
  };
  return (
    <>
      <form className="panel" onSubmit={guardar} autoComplete="off">
        {msg && <div className="alerta ok">{msg}</div>}
        <MsgError e={error} />
        <div className="grid g2">
          {g.campos.map((c) => <Entrada key={c.clave} c={c} valor={f[c.clave]} onCambio={(v) => { setMsg(null); setF((x) => ({ ...x, [c.clave]: v })); }}
            borrar={borrar.includes(c.clave)} onBorrar={() => { setF((x) => ({ ...x, [c.clave]: "" })); setBorrar((b) => (b.includes(c.clave) ? b.filter((k) => k !== c.clave) : [...b, c.clave])); }} />)}
        </div>
        <div className="acciones" style={{ marginTop: 16 }}>
          <button className="btn primario" disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar"}</button>
          {cambiada && <button type="button" className="btn" onClick={() => setRestablecer(true)}>Restablecer</button>}
          {ultimo && <span className="tenue">Última modificación: {ultimo.por}, {fechaHora(ultimo.en)}</span>}
        </div>
      </form>
      {children}
      {restablecer && (
        <Confirmar titulo={`Restablecer ${g.titulo}`} boton="Restablecer" peligro onCerrar={() => setRestablecer(false)}
                   onAceptar={async () => { onGuardado(await api(`/config/${g.grupo}/restablecer`, { metodo: "POST" })); olvidarGlpi(); setRestablecer(false); setMsg("Se restablecieron los valores de la instalación."); }}>
          <p style={{ margin: 0 }}>Se borran los cambios hechos en esta pantalla, incluidas las claves, y se vuelve a los valores de la instalación.</p>
        </Confirmar>
      )}
    </>
  );
}

function Probar({ titulo, boton, ejecutar, children }) {
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const probar = async () => {
    setOcupado(true); setMsg(null); setError(null);
    try { setMsg(await ejecutar()); } catch (e) { setError(e); }
    setOcupado(false);
  };
  return (
    <div className="panel"><h2>{titulo}</h2>
      {msg && <div className="alerta ok">{msg}</div>}
      <MsgError e={error} />
      <div className="acciones">{children}<button className="btn" disabled={ocupado} onClick={probar}>{ocupado ? "Probando…" : boton}</button>
        <span className="tenue">Usa lo que está guardado.</span></div>
    </div>
  );
}

function Avisos() {
  const { usuario } = useAuth();
  const [para, setPara] = useState(usuario.email || "");
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const cargar = () => api("/config/avisos").then(setD).catch(setError);
  useEffect(() => { cargar(); }, []);
  const E = { PENDIENTE: "Pendiente", ENVIADO: "Enviado", ERROR: "Error", DESCARTADO: "Descartado" };
  return (
    <>
      <Probar titulo="Probar el correo" boton="Enviar prueba" ejecutar={async () => { await api("/config/avisos/probar", { metodo: "POST", datos: { para } }); return `Prueba enviada a ${para}.`; }}>
        <input value={para} onChange={(e) => setPara(e.target.value)} placeholder="destinatario" style={{ maxWidth: 300 }} />
      </Probar>
      <div className="panel">
        <div className="cabecera" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Últimos avisos</h2>
          <div className="acciones"><button className="btn chico" onClick={cargar}>Actualizar</button>
            {d && (d.cuenta.ERROR || d.cuenta.PENDIENTE) ? <button className="btn chico" onClick={() => api("/config/avisos/reintentar", { metodo: "POST" }).then(cargar).catch(setError)}>Reintentar pendientes</button> : null}</div></div>
        <MsgError e={error} />
        <div className="tabla-scroll"><table className="tabla"><thead><tr><th>Fecha</th><th>Asunto</th><th>Estado</th><th>Detalle</th></tr></thead><tbody>
          {d?.items.map((a) => <tr key={a.id}><td style={{ whiteSpace: "nowrap" }}>{fechaHora(a.creado_en)}</td><td>{a.asunto}</td><td>{E[a.estado]}</td><td>{a.error ? `${a.error} (intento ${a.intentos})` : a.enviado_en ? fechaHora(a.enviado_en) : "—"}</td></tr>)}
          {d && !d.items.length && <tr><td colSpan={4} className="vacio">Sin avisos.</td></tr>}
        </tbody></table></div>
      </div>
    </>
  );
}

const CX = { nombre: "", url: "", autenticacion: "cabecera", cabecera: "x-apikey", usuario: "", notas: "", activo: true, clave: "" };
function Conexiones() {
  const [lista, setLista] = useState([]);
  const [editar, setEditar] = useState(null);
  const [quitar, setQuitar] = useState(null);
  const [error, setError] = useState(null);
  const [prueba, setPrueba] = useState({});
  const cargar = () => api("/config/conexiones").then(setLista).catch(setError);
  useEffect(() => { cargar(); }, []);
  const set = (k) => (e) => setEditar((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const guardar = async () => {
    setError(null);
    const d = { ...editar }; ["clave", "cabecera", "usuario", "notas"].forEach((k) => { d[k] = d[k] || null; });
    try { await api(d.id ? `/config/conexiones/${d.id}` : "/config/conexiones", { metodo: d.id ? "PUT" : "POST", datos: d }); setEditar(null); cargar(); } catch (e) { setError(e); }
  };
  const probar = async (c) => {
    setPrueba((p) => ({ ...p, [c.id]: "Probando…" }));
    try { const r = await api(`/config/conexiones/${c.id}/probar`, { metodo: "POST" }); setPrueba((p) => ({ ...p, [c.id]: `Respondió ${r.codigo} en ${r.ms} ms` })); } catch (e) { setPrueba((p) => ({ ...p, [c.id]: e.message })); }
  };
  return (
    <div className="panel">
      <div className="cabecera" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>APIs registradas</h2>
        <button className="btn primario" onClick={() => { setError(null); setEditar({ ...CX }); }}>+ Agregar API</button></div>
      <MsgError e={!editar && error} />
      <div className="tabla-scroll"><table className="tabla"><thead><tr><th>Nombre</th><th>Dirección</th><th>Clave</th><th>Prueba</th><th>Acciones</th></tr></thead><tbody>
        {lista.map((c) => <tr key={c.id} className={c.activo ? "" : "inactiva"}><td><b>{c.nombre}</b>{c.notas && <div className="tenue">{c.notas}</div>}</td><td className="mono" style={{ overflowWrap: "anywhere" }}>{c.url}</td>
          <td>{c.autenticacion === "ninguna" ? "No requiere" : c.definida ? "Guardada" : <span className="badge crit-Media">Falta</span>}</td><td>{prueba[c.id] || "—"}</td>
          <td><div className="acciones fila"><button className="btn chico" onClick={() => probar(c)}>Probar</button><button className="btn chico" onClick={() => { setError(null); setEditar({ ...CX, ...c, cabecera: c.cabecera || "", usuario: c.usuario || "", notas: c.notas || "", clave: "" }); }}>Editar</button><button className="btn chico peligro" onClick={() => setQuitar(c)}>Eliminar</button></div></td></tr>)}
        {!lista.length && <tr><td colSpan={5} className="vacio">Sin conexiones.</td></tr>}
      </tbody></table></div>
      {quitar && <Confirmar titulo={`Eliminar ${quitar.nombre}`} boton="Eliminar" peligro onCerrar={() => setQuitar(null)} onAceptar={async () => { await api(`/config/conexiones/${quitar.id}`, { metodo: "DELETE" }); setQuitar(null); cargar(); }}><p style={{ margin: 0 }}>Se borra la conexión con su clave.</p></Confirmar>}
      {editar && (
        <Modal titulo={editar.id ? `Editar ${editar.nombre}` : "Agregar API"} onCerrar={() => setEditar(null)} pie={<><button className="btn" onClick={() => setEditar(null)}>Cancelar</button><button className="btn primario" onClick={guardar}>Guardar</button></>}>
          <MsgError e={error} />
          <div className="grid g2">
            <Campo etiqueta="Nombre"><input value={editar.nombre} onChange={set("nombre")} /></Campo>
            <Campo etiqueta="Autenticación"><select value={editar.autenticacion} onChange={set("autenticacion")}><option value="cabecera">Clave en una cabecera</option><option value="bearer">Token Bearer</option><option value="basica">Usuario y contraseña</option><option value="ninguna">Ninguna</option></select></Campo>
            <Campo etiqueta="Dirección" ayuda="la que se consulta al probar" className="span-todo"><input value={editar.url} onChange={set("url")} placeholder="https://" /></Campo>
            {editar.autenticacion === "cabecera" && <Campo etiqueta="Nombre de la cabecera"><input value={editar.cabecera} onChange={set("cabecera")} /></Campo>}
            {editar.autenticacion === "basica" && <Campo etiqueta="Usuario"><input value={editar.usuario} onChange={set("usuario")} autoComplete="off" /></Campo>}
            {editar.autenticacion !== "ninguna" && <Campo etiqueta="Clave" ayuda={editar.definida ? "guardada; vacío = no cambiar" : undefined}><input type="password" value={editar.clave} onChange={set("clave")} autoComplete="new-password" /></Campo>}
            <Campo etiqueta="Notas" className="span-todo"><input value={editar.notas} onChange={set("notas")} /></Campo>
            <label className="check"><input type="checkbox" checked={editar.activo} onChange={set("activo")} /> Activa</label>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Claves() {
  const [lista, setLista] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [nueva, setNueva] = useState(null);
  const [creada, setCreada] = useState(null);
  const [revocar, setRevocar] = useState(null);
  const [error, setError] = useState(null);
  const cargar = () => api("/config/claves").then(setLista).catch(setError);
  useEffect(() => { cargar(); api("/clientes").then(setClientes).catch(() => {}); }, []);
  const set = (k) => (e) => setNueva((x) => ({ ...x, [k]: e.target.value }));
  const permiso = (p) => (e) => setNueva((x) => ({ ...x, permisos: e.target.checked ? [...x.permisos, p] : x.permisos.filter((y) => y !== p) }));
  const crear = async () => {
    setError(null);
    try { const r = await api("/config/claves", { metodo: "POST", datos: { nombre: nueva.nombre, permisos: nueva.permisos, cliente_id: nueva.cliente_id ? Number(nueva.cliente_id) : null, dias: Number(nueva.dias) } }); setNueva(null); setCreada(r); cargar(); } catch (e) { setError(e); }
  };
  return (
    <div className="panel">
      <div className="cabecera" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Claves emitidas</h2>
        <button className="btn primario" onClick={() => { setError(null); setNueva({ nombre: "", permisos: ["resumen"], cliente_id: "", dias: 180 }); }}>+ Crear clave</button></div>
      <MsgError e={!nueva && error} />
      <div className="tabla-scroll"><table className="tabla"><thead><tr><th>Nombre</th><th>Clave</th><th>Permisos</th><th>Cliente</th><th>Vence</th><th>Último uso</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>
        {lista.map((k) => <tr key={k.id} className={k.estado === "Activa" ? "" : "inactiva"}><td><b>{k.nombre}</b><div className="tenue">{k.creada_por}</div></td><td className="mono">{k.prefijo}…</td><td>{k.permisos.join(", ")}</td><td>{k.cliente || "Todos"}</td><td>{fecha(k.vence_en)}</td><td>{k.ultimo_uso ? fechaHora(k.ultimo_uso) : "Sin uso"}</td><td>{k.estado}</td>
          <td>{k.estado === "Activa" && <div className="acciones fila"><button className="btn chico peligro" onClick={() => setRevocar(k)}>Revocar</button></div>}</td></tr>)}
        {!lista.length && <tr><td colSpan={8} className="vacio">Sin claves.</td></tr>}
      </tbody></table></div>
      <p className="tenue" style={{ margin: "10px 0 0" }}>Uso: cabecera <span className="mono">X-Api-Key</span> en <span className="mono">/api/externo/casos?desde=AAAA-MM-DD&hasta=AAAA-MM-DD</span> o <span className="mono">/api/externo/resumen?desde=…&hasta=…</span></p>
      {revocar && <Confirmar titulo={`Revocar ${revocar.nombre}`} boton="Revocar" peligro onCerrar={() => setRevocar(null)} onAceptar={async () => { await api(`/config/claves/${revocar.id}/revocar`, { metodo: "POST" }); setRevocar(null); cargar(); }}><p style={{ margin: 0 }}>El sistema que la usa dejará de consultar de inmediato. No se puede deshacer.</p></Confirmar>}
      {nueva && (
        <Modal titulo="Crear clave de acceso" onCerrar={() => setNueva(null)} pie={<><button className="btn" onClick={() => setNueva(null)}>Cancelar</button><button className="btn primario" disabled={!nueva.permisos.length} onClick={crear}>Crear</button></>}>
          <MsgError e={error} />
          <div className="grid g2">
            <Campo etiqueta="Nombre" ayuda="qué sistema la usará"><input value={nueva.nombre} onChange={set("nombre")} /></Campo>
            <Campo etiqueta="Vigencia"><select value={nueva.dias} onChange={set("dias")}>{[30, 90, 180, 365].map((d) => <option key={d} value={d}>{d} días</option>)}</select></Campo>
            <Campo etiqueta="Cliente"><select value={nueva.cliente_id} onChange={set("cliente_id")}><option value="">Todos</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select></Campo>
            <div><label className="check"><input type="checkbox" checked={nueva.permisos.includes("resumen")} onChange={permiso("resumen")} /> Totales (resumen)</label><label className="check"><input type="checkbox" checked={nueva.permisos.includes("casos")} onChange={permiso("casos")} /> Lista de casos</label></div>
          </div>
        </Modal>
      )}
      {creada && (
        <Modal titulo="Clave creada" onCerrar={() => setCreada(null)} pie={<><button className="btn" onClick={() => copiarTexto(creada.clave)}>Copiar</button><button className="btn primario" onClick={() => setCreada(null)}>Ya la guardé</button></>}>
          <div className="alerta aviso">Guárdela ahora: no se puede volver a mostrar.</div>
          <p className="mono" style={{ overflowWrap: "anywhere", userSelect: "all", margin: 0 }}>{creada.clave}</p>
        </Modal>
      )}
    </div>
  );
}

const valorDe = (g, clave) => g?.campos.find((c) => c.clave === clave)?.valor;
const MODOS_SP = { carpeta: "Carpeta sincronizada", graph: "Microsoft Graph" };

/** Estado de una sección del menú, según lo guardado: "ok" (activa), "off" (sin configurar), "error" (clave ilegible) o null (sin estado). */
function estadoDe(grupos, k) {
  const g = grupos?.find((x) => x.grupo === k);
  if (!g) return null;
  if (g.campos.some((c) => c.ilegible)) return "error";
  if (k === "avisos") return valorDe(g, "avisos_activo") ? "ok" : "off";
  if (k === "ia") return valorDe(g, "ia_activa") ? "ok" : "off";
  if (k === "sharepoint") return MODOS_SP[valorDe(g, "sharepoint_modo")] ? "ok" : "off";
  const url = g.campos.find((c) => c.clave.endsWith("_url"));
  return url ? (url.valor ? "ok" : "off") : null;
}
const NOMBRE_ESTADO = { ok: "Activa", off: "Sin configurar o desactivada", error: "Con error" };

function Estado({ e, children }) {
  return <span className={`estado-pill ${e}`}><span className={`punto ${e}`} />{children}</span>;
}

function Sistema({ grupos, ir }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const { puede } = useAuth();
  useEffect(() => { api("/config/sistema").then(setS).catch(setError); }, []);
  if (!s) return error ? <MsgError e={error} /> : <div className="vacio">Cargando…</div>;

  const g = (k) => grupos?.find((x) => x.grupo === k);
  const configurada = (k, si = "Configurada") => {
    const e = estadoDe(grupos, k);
    return e === "error" ? ["error", "Clave ilegible", "Escriba la clave de nuevo"] : e === "ok" ? ["ok", si] : ["off", "Sin configurar"];
  };
  const servicios = [
    { n: "Convertidor de PDF", d: "Word y presentaciones a PDF", e: s.convertidor ? ["ok", "Responde"] : ["error", "No responde", "Revise el contenedor «convertidor»"] },
    { n: "GLPI", d: "Tickets y alertas del SIEM", ir: "glpi",
      e: !s.glpi.activo ? ["off", "Desactivado"] : s.glpi.error_sincronizacion ? ["error", "Con error", s.glpi.error_sincronizacion]
        : ["ok", "Activo", s.glpi.ultima_sincronizacion ? `Última sincronización: ${fechaHora(s.glpi.ultima_sincronizacion)}` : "Sin sincronizar desde el inicio"] },
    { n: "Avisos internos", d: "Correos al equipo de Wexler", ir: "avisos", e: s.avisos_activos ? ["ok", "Activos"] : ["off", "Desactivados"] },
    { n: "FortiSIEM", d: "Conexión para los anexos", ir: "fortisiem", e: configurada("fortisiem") },
    { n: "Zabbix", d: "Eventos NOC, portales y agentes", ir: "zabbix", e: configurada("zabbix") },
    { n: "SharePoint", d: "Anexos y bitácora de respaldo", ir: "sharepoint",
      e: (() => { const r = configurada("sharepoint"); return r[0] === "ok" ? ["ok", MODOS_SP[valorDe(g("sharepoint"), "sharepoint_modo")]] : r[0] === "off" ? ["off", "Desactivado"] : r; })() },
    { n: "Asistente de IA", d: "Gemini, solo con clientes habilitados", ir: "ia", e: (() => { const r = configurada("ia", "Activo"); return r[0] === "off" ? ["off", "Desactivado"] : r; })() },
  ];
  const orden = { error: 0, off: 1, ok: 2 };
  servicios.sort((a, b) => orden[a.e[0]] - orden[b.e[0]]);
  const errores = servicios.filter((x) => x.e[0] === "error").length + s.claves_ilegibles.length;
  const activos = servicios.filter((x) => x.e[0] === "ok").length;

  const atajos = [
    ["usuarios.admin", "/usuarios", "Usuarios y roles", "Accesos, roles y contraseñas"],
    ["clientes.admin", "/clientes", "Clientes", "Ficha, correos, logos y contrato"],
    ["kb.editar", "/conocimiento", "Base de conocimiento", "Casos de uso y plantillas"],
    ["importar", "/importar", "Importar bitácora", "Carga del Excel del SOC/NOC"],
    ["usuarios.admin", "/cambios", "Registro de cambios", "Auditoría de la plataforma"],
  ].filter(([p]) => puede(p));

  return (
    <>
      {s.claves_ilegibles.length > 0 && <div className="alerta error">Hay claves guardadas que ya no se pueden leer (cambió JWT_SECRET). Escríbalas de nuevo: {s.claves_ilegibles.join(", ")}.</div>}
      <div className={`panel cfg-salud ${errores ? "error" : "ok"}`}>
        <span className={`punto grande ${errores ? "error" : "ok"}`} />
        <div>
          <b>{errores ? `${errores === 1 ? "Hay 1 servicio" : `Hay ${errores} servicios`} con error` : "La plataforma funciona con normalidad"}</b>
          <div className="tenue">{activos} de {servicios.length} servicios activos · esquema {s.esquema} · hora del servidor {fechaHora(s.hora)}</div>
        </div>
      </div>

      <div className="cfg-metricas">
        <div className="cfg-metrica"><div className="etiqueta">Casos vigentes</div><div className="valor">{num(s.casos)}</div><div className="sub">{s.casos_anulados ? `${num(s.casos_anulados)} anulados` : "sin anulados"}</div></div>
        <div className="cfg-metrica"><div className="etiqueta">Base de datos</div><div className="valor">{num(s.base_mb)} <small>MB</small></div><div className="sub">{num(s.adjuntos_mb)} MB en adjuntos</div></div>
        <div className="cfg-metrica"><div className="etiqueta">Usuarios con acceso</div><div className="valor">{num(s.usuarios_activos)}</div><div className="sub">activos y con contraseña</div></div>
        <div className={`cfg-metrica ${s.clientes_sin_correos ? "aviso" : ""}`}><div className="etiqueta">Clientes sin correos</div><div className="valor">{num(s.clientes_sin_correos)}</div>
          <div className="sub">{s.clientes_sin_correos ? (puede("clientes.admin") ? <Link to="/clientes">Completar en Clientes</Link> : "faltan destinatarios") : "todos tienen destinatarios"}</div></div>
      </div>

      <div className="panel sin-relleno cfg-servicios">
        <div className="cfg-panel-cabeza"><h2>Servicios e integraciones</h2></div>
        {servicios.map((x) => (
          <div key={x.n} className="cfg-servicio">
            <div className="nombre"><b>{x.n}</b><span>{x.d}</span></div>
            <div><Estado e={x.e[0]}>{x.e[1]}</Estado></div>
            <div className="detalle">{x.e[2] || ""}</div>
            <div>{x.ir && <button className="btn chico" onClick={() => ir(x.ir)}>Configurar</button>}</div>
          </div>
        ))}
      </div>

      {atajos.length > 0 && (
        <div className="panel">
          <h2>Otras tareas de administración</h2>
          <div className="cfg-atajos">{atajos.map(([, a, t, d]) => <Link key={a} className="cfg-atajo" to={a}><b>{t}</b><span>{d}</span></Link>)}</div>
        </div>
      )}
    </>
  );
}

export default function Configuracion() {
  const [sp, setSp] = useSearchParams();
  const tab = PESTANAS.some(([k]) => k === sp.get("t")) ? sp.get("t") : "sistema";
  const [grupos, setGrupos] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api("/config").then(setGrupos).catch(setError); }, []);
  const g = grupos?.find((x) => x.grupo === tab);
  const titulo = PESTANAS.find(([k]) => k === tab)[1];
  const ir = (k) => { setSp({ t: k }); window.scrollTo({ top: 0 }); };
  return (
    <>
      <div className="cabecera"><div><h1>Configuración</h1><p>Parámetros, integraciones, avisos y estado de la plataforma. Las claves se guardan cifradas y no se vuelven a mostrar.</p></div></div>
      <MsgError e={error} />
      <div className="cfg">
        <nav className="cfg-nav" aria-label="Secciones de la configuración">
          {SECCIONES.map(([s, l]) => (
            <div key={s} className="cfg-grupo">
              <h3>{s}</h3>
              {l.map(([k, t]) => {
                const e = estadoDe(grupos, k);
                return (
                  <button key={k} className={`cfg-item ${tab === k ? "activo" : ""}`} aria-current={tab === k ? "page" : undefined} onClick={() => ir(k)}>
                    <span>{t}</span>{e && <span className={`punto ${e}`} title={NOMBRE_ESTADO[e]} aria-label={NOMBRE_ESTADO[e]} />}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="cfg-contenido">
          <div className="cfg-cabeza">
            <div><h2>{g && tab !== "sharepoint" ? g.titulo : titulo}</h2>{INTRO[tab] && <p>{INTRO[tab]}</p>}</div>
            {estadoDe(grupos, tab) && <Estado e={estadoDe(grupos, tab)}>{NOMBRE_ESTADO[estadoDe(grupos, tab)]}</Estado>}
          </div>
          {tab === "sistema" && <Sistema grupos={grupos} ir={ir} />}
          {tab === "conexiones" && <Conexiones />}
          {tab === "claves" && <Claves />}
          {tab === "pantallas" && <Pantallas />}
          {tab === "sharepoint" && grupos && <PasosSharePoint version={grupos} />}
          {tab === "sharepoint" && grupos && <BitacoraRespaldo version={grupos} />}
          {g && (
            <Grupo key={g.grupo} g={g} onGuardado={setGrupos}>
              {tab === "avisos" && <Avisos />}
              {tab === "glpi" && <Probar titulo="Probar la conexión" boton="Probar GLPI" ejecutar={async () => { const r = await api("/glpi/probar", { metodo: "POST" }); return `Conexión correcta como «${r.usuario}» (entidad activa: ${r.entidad_activa}).`; }} />}
              {tab === "sharepoint" && <Probar titulo="Probar la conexión" boton="Probar SharePoint" ejecutar={async () => {
                const r = await api("/config/sharepoint/probar", { metodo: "POST" });
                return <div>Conexión correcta: {r.carpetas_base} carpetas en la carpeta base.
                  {r.tipos.map((t) => <div key={t.tipo}>· <b>{t.nombre}:</b> {t.error || `${t.carpeta}${t.sin_carpeta.length ? ` · sin subcarpeta: ${t.sin_carpeta.join(", ")}` : " · todos los clientes tienen subcarpeta"}`}</div>)}</div>;
              }} />}
              {tab === "zabbix" && <Probar titulo="Probar la conexión" boton="Probar Zabbix" ejecutar={async () => { const r = await api("/config/zabbix/probar", { metodo: "POST" }); return `Conexión correcta con Zabbix ${r.version}: el token ve ${r.grupos} grupos de hosts.`; }} />}
              {tab === "ia" && <Probar titulo="Probar la conexión" boton="Probar Gemini" ejecutar={async () => { const r = await api("/ia/probar", { metodo: "POST" }); return `Gemini respondió con el modelo ${r.modelo} en ${(r.ms / 1000).toFixed(1).replace(".", ",")} s.`; }} />}
              {tab === "ia" && <MedicionIA />}
              {tab === "fortisiem" && <Probar titulo="Probar la conexión" boton="Probar FortiSIEM" ejecutar={async () => { const r = await api("/config/fortisiem/probar", { metodo: "POST" }); return `FortiSIEM aceptó las credenciales (${r.ms} ms).`; }} />}
            </Grupo>
          )}
        </div>
      </div>
    </>
  );
}
