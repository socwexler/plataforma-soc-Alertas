import { useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ModalContrato, ResumenContrato } from "../components/Contrato";
import { ImagenPrivada, subirImagen } from "../components/Imagen";
import { AccionesFila, Campo, Confirmar, Modal, MsgError } from "../components/Ui";
import { fechaHora, num } from "../util";

const NUEVO = { codigo: "", nombre: "", servicio_soc: true, servicio_noc: false, dia_corte: 1, eps_contratados: "",
  fuentes_licencia: "", glpi_entidad_id: "", sharepoint_carpeta: "", zabbix_grupo: "", activo: true };

function PanelGlpi() {
  const { puede } = useAuth();
  const [g, setG] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const cargar = () => api("/glpi/estado").then(setG).catch(setError);
  useEffect(() => { cargar(); }, []);
  if (!g) return null;

  const accion = async (ruta, texto) => {
    setMsg(null); setError(null);
    try { const r = await api(ruta, { metodo: "POST" }); setMsg(texto(r)); cargar(); } catch (e) { setError(e); }
  };
  const ult = g.resultado_sincronizacion;
  return (
    <div className="panel">
      <h2>Integración con GLPI</h2>
      {!g.activo ? (
        <p className="tenue" style={{ margin: 0 }}>Desactivada. Se activa en Configuración → GLPI.</p>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>
            Activa · sincroniza el estado de los tickets cada {g.sync_minutos} min.{" "}
            {g.ultima_sincronizacion
              ? <span className="tenue">Última: {fechaHora(g.ultima_sincronizacion)}{ult && ` (${ult.revisados} revisados, ${ult.cambios} cambios)`}</span>
              : <span className="tenue">Aún no se ha sincronizado desde que inició el servicio.</span>}
          </p>
          {g.error_sincronizacion && <div className="alerta error">Última sincronización con error: {g.error_sincronizacion}</div>}
          {msg && <div className="alerta ok">{msg}</div>}
          <MsgError e={error} />
          <div className="acciones">
            {puede("config.admin") && <button className="btn chico" onClick={() => accion("/glpi/probar", (r) => `Conexión correcta como «${r.usuario}» (entidad activa: ${r.entidad_activa}).`)}>Probar conexión</button>}
            <button className="btn chico" onClick={() => accion("/glpi/sincronizar", (r) => `Sincronización: ${r.resultado.revisados} tickets revisados, ${r.resultado.cambios} cambios.`)}>Sincronizar ahora</button>
          </div>
        </>
      )}
    </div>
  );
}

function ModalCorreos({ cliente, onCerrar, onGuardado }) {
  const [f, setF] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api(`/clientes/${cliente.id}/correos`)
      .then((d) => setF({ ...d, para: d.para.join("\n"), cc: d.cc.join("\n"), dominios: d.dominios.join(", ") })).catch(setError);
  }, [cliente.id]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const guardar = async () => {
    setError(null);
    try { await api(`/clientes/${cliente.id}/correos`, { metodo: "PUT", datos: { para: f.para, cc: f.cc, dominios: f.dominios } }); onGuardado(); }
    catch (e) { setError(e); }
  };
  return (
    <Modal titulo={`Correos de ${cliente.codigo} - ${cliente.nombre}`} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!f} onClick={guardar}>Guardar</button>
    </>}>
      <MsgError e={error} />
      {f && (
        <div className="grid">
          <Campo etiqueta="Dominios del cliente" ayuda="solo se aceptan direcciones de estos dominios o de Wexler">
            <input value={f.dominios} onChange={set("dominios")} placeholder="cliente.gov.co" />
          </Campo>
          <Campo etiqueta="Para" ayuda="uno por línea, o pegue la lista de Outlook"><textarea rows={5} value={f.para} onChange={set("para")} /></Campo>
          <Campo etiqueta="CC" ayuda={`además de ${f.cc_fijo}, que va siempre`}><textarea rows={3} value={f.cc} onChange={set("cc")} /></Campo>
          <p className="tenue" style={{ margin: 0 }}>Copia oculta en todos los correos: {f.cco_fijo}.{f.por && ` Última modificación: ${f.por}, ${fechaHora(f.en)}.`}</p>
        </div>
      )}
    </Modal>
  );
}

function ModalLogo({ cliente, onCerrar, onCambio }) {
  const [c, setC] = useState(cliente);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (fn) => {
    setOcupado(true); setError(null);
    try { setC(await fn()); setVersion((v) => v + 1); onCambio(); } catch (e) { setError(e); }
    setOcupado(false);
  };
  return (
    <Modal titulo={`Logo de ${c.codigo} - ${c.nombre}`} onCerrar={onCerrar} pie={<>
      {c.tiene_logo && <button className="btn peligro" disabled={ocupado} onClick={() => hacer(() => api(`/clientes/${c.id}/logo`, { metodo: "DELETE" }))}>Quitar logo</button>}
      <button className="btn primario" onClick={onCerrar}>Cerrar</button>
    </>}>
      <MsgError e={error} />
      <div className={`logo-previa${c.logo_claro ? " oscura" : ""}`}>{c.tiene_logo ? <ImagenPrivada ruta={`/clientes/${c.id}/logo`} version={version} alt={`Logo de ${c.codigo}`} /> : <span className="tenue">Sin logo</span>}</div>
      <label className="btn" style={{ marginTop: 12 }}>{ocupado ? "Procesando…" : c.tiene_logo ? "Reemplazar logo" : "Cargar logo"}
        <input type="file" accept=".png,.jpg,.jpeg" hidden disabled={ocupado} onChange={(e) => { const a = e.target.files[0]; e.target.value = ""; if (a) hacer(() => subirImagen(`/clientes/${c.id}/logo`, a, "PUT")); }} /></label>
      <p className="tenue" style={{ margin: "10px 0 0" }}>PNG o JPG de hasta 5 MB; lo ideal es un PNG con fondo transparente. Se recortan los bordes vacíos. Aparece en la presentación.</p>
    </Modal>
  );
}

// Portales de Zabbix que van en el informe del cliente y con qué nombre (N2, N3, Líder, Admin)
function ModalZabbix({ cliente, onCerrar, onGuardado }) {
  const [d, setD] = useState(null);
  const [todos, setTodos] = useState(true);
  const [filas, setFilas] = useState([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    api(`/clientes/${cliente.id}/zabbix`).then((r) => { setD(r); setTodos(r.todos); setFilas(r.portales); }).catch(setError);
  }, [cliente.id]);
  const texto = q.trim().toLowerCase();
  const visibles = filas.filter((p) => !texto || `${p.sugerido} ${p.nombre} ${p.disparador} ${p.host}`.toLowerCase().includes(texto));
  const cambiar = (id, k, v) => setFilas((f) => f.map((p) => (p.id === id ? { ...p, [k]: v } : p)));
  const marcar = (v) => { const ids = new Set(visibles.map((p) => p.id)); setFilas((f) => f.map((p) => (ids.has(p.id) ? { ...p, elegido: v } : p))); };
  const elegidos = filas.filter((p) => p.elegido).length;
  const guardar = async () => {
    setError(null); setOcupado(true);
    try {
      await api(`/clientes/${cliente.id}/zabbix/portales`, { metodo: "PUT", datos: {
        portales: todos ? null : filas.filter((p) => p.elegido).map((p) => ({ id: p.id, disparador: p.disparador, nombre: p.nombre || null })) } });
      onGuardado();
    } catch (e) { setError(e); }
    setOcupado(false);
  };
  return (
    <Modal titulo={`Zabbix de ${cliente.codigo} - ${cliente.nombre}`} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!d || ocupado || (!todos && !elegidos)} onClick={guardar}>{ocupado ? "Guardando…" : "Guardar"}</button>
    </>}>
      <MsgError e={error} />
      {!d ? <p className="tenue">{error ? "" : "Consultando Zabbix…"}</p> : <>
        <p style={{ marginTop: 0 }}>Grupo de hosts: <b>{d.grupo || "sin grupo"}</b>. Portales web que Zabbix monitorea en el grupo: <b>{filas.filter((p) => p.en_zabbix).length}</b>.
          {" "}<span className="tenue">Se elige qué portales salen en el informe (disponibilidad, anexo y presentación) y con qué nombre; no cambia nada en Zabbix.</span></p>
        {d.error && <div className="alerta error">{d.error}{filas.length ? ". Se muestra la elección guardada." : ""}</div>}
        <div className="acciones" style={{ flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
          <label className="check"><input type="radio" name="zbx-modo" checked={todos} onChange={() => setTodos(true)} /> <b>Todos los portales del grupo</b>
            <span className="tenue">&nbsp;(también los que se agreguen después en Zabbix)</span></label>
          <label className="check"><input type="radio" name="zbx-modo" checked={!todos} onChange={() => setTodos(false)} /> <b>Solo los elegidos</b>
            <span className="tenue">&nbsp;({elegidos} de {filas.length})</span></label>
        </div>
        {!todos && <>
          <div className="filtros" style={{ marginTop: 12 }}>
            <Campo etiqueta="Buscar" className="busqueda"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, «externo», «interno», host…" /></Campo>
            <div className="acciones" style={{ alignSelf: "flex-end" }}>
              <button className="btn chico" onClick={() => marcar(true)}>Marcar {texto ? "los visibles" : "todos"}</button>
              <button className="btn chico" onClick={() => marcar(false)}>Desmarcar {texto ? "los visibles" : "todos"}</button>
            </div>
          </div>
          <div className="tabla-scroll" style={{ maxHeight: "50vh", marginTop: 8 }}>
            <table className="tabla">
              <thead><tr><th></th><th>Portal en Zabbix</th><th>Nombre en el informe</th></tr></thead>
              <tbody>
                {visibles.map((p) => (
                  <tr key={p.id} className={p.elegido ? "" : "inactiva"}>
                    <td><input type="checkbox" checked={p.elegido} onChange={(e) => cambiar(p.id, "elegido", e.target.checked)} aria-label={`Incluir ${p.sugerido}`} /></td>
                    <td><b>{p.sugerido}</b>{!p.en_zabbix && <span className="badge etq" style={{ marginLeft: 6 }}>no está en Zabbix</span>}
                      <div className="tenue" style={{ fontSize: 12 }}>{p.disparador}{p.host && ` · ${p.host}`}</div></td>
                    <td><input value={p.nombre} maxLength={150} placeholder={p.sugerido} disabled={!p.elegido} onChange={(e) => cambiar(p.id, "nombre", e.target.value)} /></td>
                  </tr>
                ))}
                {!visibles.length && <tr><td colSpan={3} className="tenue">{filas.length ? "Ningún portal coincide con la búsqueda." : "No hay portales para elegir."}</td></tr>}
              </tbody>
            </table>
          </div>
        </>}
        <p className="tenue" style={{ margin: "10px 0 0" }}>Se aplica la próxima vez que se use «Traer de Zabbix» en un informe; los informes finales no cambian.</p>
      </>}
    </Modal>
  );
}

export default function Clientes() {
  const { puede } = useAuth();
  // admin (Líder, Admin): todo. edita (N2, N3): datos, correos, logo y contrato. CISO: solo consulta el contrato
  const admin = puede("clientes.admin"), edita = puede("clientes.editar"), verContrato = puede("contratos.ver");
  const [contrato, setContrato] = useState(null);
  const [lista, setLista] = useState([]);
  const [editar, setEditar] = useState(null);
  const [error, setError] = useState(null);
  const [correos, setCorreos] = useState(null);
  const [logo, setLogo] = useState(null);
  const [zbx, setZbx] = useState(null);
  const [version, setVersion] = useState(0);
  const [confirmar, setConfirmar] = useState(null);  // { tipo, c }
  const ejecutar = async () => {
    const { tipo, c } = confirmar;
    if (tipo === "eliminar") await api(`/clientes/${c.id}`, { metodo: "DELETE" });
    else await api(`/clientes/${c.id}/estado`, { metodo: "PATCH", datos: { activo: !c.activo } });
    setConfirmar(null);
    cargar();
  };

  const cargar = () => api("/clientes").then(setLista).catch(setError);
  useEffect(() => { cargar(); }, []);

  const set = (k) => (e) => setEditar((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const guardar = async () => {
    setError(null);
    const d = { ...editar };
    ["eps_contratados", "fuentes_licencia", "glpi_entidad_id"].forEach((k) => { d[k] = d[k] === "" || d[k] === null ? null : Number(d[k]); });
    d.dia_corte = Number(d.dia_corte);
    try {
      if (d.id) await api(`/clientes/${d.id}`, { metodo: "PUT", datos: d });
      else await api("/clientes", { metodo: "POST", datos: d });
      setEditar(null);
      cargar();
    } catch (e) { setError(e); }
  };

  const periodo = (d) => (Number(d) === 1 ? "Mes calendario" : `Del ${d} al ${d - 1} del mes siguiente`);

  return (
    <>
      <div className="cabecera">
        <div><h1>Clientes</h1><p>{edita ? "Servicios contratados, contrato y PMO, destinatarios de las alertas y datos usados para los informes y GLPI."
          : "Servicios, contrato y PMO de cada cliente (solo consulta)."}</p></div>
        {admin && <button className="btn primario" onClick={() => { setError(null); setEditar({ ...NUEVO }); }}>+ Nuevo cliente</button>}
      </div>
      <MsgError e={!editar && error} />
      {admin && <PanelGlpi />}
      <div className="panel">
        <div className="tabla-scroll">
        <table className="tabla">
          <thead><tr><th>Logo</th><th>Código</th><th>Nombre</th><th>Servicios</th>{verContrato && <th>Contrato</th>}<th>Periodo del informe</th><th className="num">EPS contratados</th>
            {edita && <><th className="num">Entidad GLPI</th><th>Correos</th><th>Zabbix</th></>}<th>Estado</th>{edita && <th>Acciones</th>}</tr></thead>
          <tbody>
            {lista.map((c) => (
              <tr key={c.id} className={c.activo ? "" : "inactiva"}>
                <td>{edita ? <button className="logo-mini" title={c.tiene_logo ? "Ver o cambiar el logo" : "Cargar logo"} onClick={() => setLogo(c)}>
                  {c.tiene_logo ? <ImagenPrivada ruta={`/clientes/${c.id}/logo`} version={version} alt="" /> : "+ Logo"}</button>
                  : c.tiene_logo ? <span className="logo-mini"><ImagenPrivada ruta={`/clientes/${c.id}/logo`} version={version} alt="" /></span> : <span className="tenue">—</span>}</td>
                <td><b>{c.codigo}</b></td>
                <td>{c.nombre}</td>
                <td>{[c.servicio_soc && "SOC", c.servicio_noc && "NOC"].filter(Boolean).join(" + ") || "—"}</td>
                {verContrato && <td><button className="enlace sin-subrayado" title={edita ? "Ver o editar el contrato, el PMO y sus documentos" : "Ver el contrato"} onClick={() => setContrato(c)}>
                  <ResumenContrato c={c.contrato} /></button></td>}
                <td>{periodo(c.dia_corte)}</td>
                <td className="num">{num(c.eps_contratados)}</td>
                {edita && <>
                <td className="num">{c.glpi_entidad_id ?? <span className="tenue">sin asignar</span>}</td>
                <td><button className="btn chico" onClick={(e) => { e.stopPropagation(); setCorreos(c); }}>
                  {c.total_correos ? `${c.total_correos} destinatario${c.total_correos > 1 ? "s" : ""}` : "Configurar"}</button></td>
                <td>{c.zabbix_grupo ? <button className="btn chico" title={`Grupo «${c.zabbix_grupo}»: elegir los portales que van en el informe`} onClick={() => setZbx(c)}>
                  {c.zabbix_portales_elegidos == null ? "Todos los portales" : `${c.zabbix_portales_elegidos} portal${c.zabbix_portales_elegidos === 1 ? "" : "es"}`}</button>
                  : <span className="tenue">—</span>}</td>
                </>}
                <td>{c.activo ? "Habilitado" : <span className="badge etq">Deshabilitado</span>}</td>
                {edita && <td><AccionesFila activo={c.activo} uso={c.uso}
                  onEditar={() => { setError(null); setEditar({ ...NUEVO, ...c, eps_contratados: c.eps_contratados ?? "", fuentes_licencia: c.fuentes_licencia ?? "", glpi_entidad_id: c.glpi_entidad_id ?? "", sharepoint_carpeta: c.sharepoint_carpeta ?? "", zabbix_grupo: c.zabbix_grupo ?? "" }); }}
                  onEstado={admin ? () => setConfirmar({ tipo: "estado", c }) : null} onEliminar={admin ? () => setConfirmar({ tipo: "eliminar", c }) : null} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      {confirmar && (
        <Confirmar peligro={confirmar.tipo === "eliminar" || confirmar.c.activo} onCerrar={() => setConfirmar(null)} onAceptar={ejecutar}
                   titulo={`${confirmar.tipo === "eliminar" ? "Eliminar" : confirmar.c.activo ? "Deshabilitar" : "Habilitar"} ${confirmar.c.codigo}`}
                   boton={confirmar.tipo === "eliminar" ? "Eliminar" : confirmar.c.activo ? "Deshabilitar" : "Habilitar"}>
          <p style={{ margin: 0 }}>{confirmar.tipo === "eliminar" ? "Se borra el cliente con su lista de correos y no se puede recuperar. Si sigue en el Excel, una importación lo vuelve a crear."
            : confirmar.c.activo ? "No se podrán registrar casos nuevos ni generar correos para este cliente. Sus casos e informes se conservan y los casos abiertos se pueden seguir gestionando."
              : "Volverá a aparecer al registrar casos y crear informes."}</p>
        </Confirmar>
      )}
      {contrato && <ModalContrato cliente={contrato} editable={edita} onCerrar={() => setContrato(null)} onCambio={cargar} />}
      {logo && <ModalLogo cliente={logo} onCerrar={() => setLogo(null)} onCambio={() => { cargar(); setVersion((v) => v + 1); }} />}
      {zbx && <ModalZabbix cliente={zbx} onCerrar={() => setZbx(null)} onGuardado={() => { setZbx(null); cargar(); }} />}
      {correos && <ModalCorreos cliente={correos} onCerrar={() => setCorreos(null)} onGuardado={() => { setCorreos(null); cargar(); }} />}
      {editar && (
        <Modal titulo={editar.id ? `Editar ${editar.codigo}` : "Nuevo cliente"} onCerrar={() => setEditar(null)} pie={<>
          <button className="btn" onClick={() => setEditar(null)}>Cancelar</button>
          <button className="btn primario" onClick={guardar}>Guardar</button>
        </>}>
          <MsgError e={error} />
          <div className="grid g4">
            <Campo etiqueta="Código"><input value={editar.codigo} onChange={set("codigo")} disabled={!admin} /></Campo>
            <Campo etiqueta="Nombre" className="span-todo" ><input value={editar.nombre} onChange={set("nombre")} /></Campo>
            <label className="check"><input type="checkbox" checked={editar.servicio_soc} onChange={set("servicio_soc")} /> Servicio SOC</label>
            <label className="check"><input type="checkbox" checked={editar.servicio_noc} onChange={set("servicio_noc")} /> Servicio NOC</label>
            <label className="check span2"><input type="checkbox" checked={editar.activo} onChange={set("activo")} disabled={!admin} /> Cliente activo</label>
            <Campo etiqueta="Día de corte" ayuda={periodo(editar.dia_corte || 1)}><input type="number" min={1} max={28} value={editar.dia_corte} onChange={set("dia_corte")} /></Campo>
            <Campo etiqueta="EPS contratados"><input type="number" value={editar.eps_contratados} onChange={set("eps_contratados")} /></Campo>
            <Campo etiqueta="Fuentes por licencia"><input type="number" value={editar.fuentes_licencia} onChange={set("fuentes_licencia")} /></Campo>
            <Campo etiqueta="ID de entidad en GLPI"><input type="number" value={editar.glpi_entidad_id} onChange={set("glpi_entidad_id")} disabled={!admin} /></Campo>
            <Campo etiqueta="Carpeta en SharePoint" ayuda="vacío = el código"><input value={editar.sharepoint_carpeta || ""} onChange={set("sharepoint_carpeta")} maxLength={80} placeholder={editar.codigo || "código"} disabled={!admin} /></Campo>
            <Campo etiqueta="Grupo de hosts en Zabbix" ayuda="vacío = sin Zabbix; los portales se eligen en la columna Zabbix"><input value={editar.zabbix_grupo || ""} onChange={set("zabbix_grupo")} maxLength={200} disabled={!admin} /></Campo>
          </div>
          {!admin && <p className="tenue" style={{ margin: "10px 0 0" }}>El código, el estado, la entidad de GLPI, la carpeta de SharePoint y el grupo de Zabbix los cambia el Líder SOC o el Administrador.</p>}
        </Modal>
      )}
    </>
  );
}
