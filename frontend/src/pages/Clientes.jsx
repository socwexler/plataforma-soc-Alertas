import { useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ResumenContrato } from "../components/Contrato";
import { FichaCliente, FUENTES_SIEM, periodo } from "../components/FichaCliente";
import { ImagenPrivada } from "../components/Imagen";
import { Campo, MsgError } from "../components/Ui";
import { clave, fechaHora } from "../util";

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

const Marca = ({ ok, children, title }) => <span className={`badge ${ok ? "contrato-vigente" : "etq"}`} title={title}>{children}</span>;

/** Qué tiene configurado el cliente: de dónde salen sus anexos, correos, GLPI y Zabbix. */
function Configuracion({ c }) {
  const n = c.zabbix_portales_elegidos;
  return (
    <span className="resumen-contrato">
      <Marca ok title="Fuente de los anexos del informe">{FUENTES_SIEM[c.fuente_siem] || c.fuente_siem}</Marca>
      <Marca ok={c.total_correos > 0} title="Destinatarios del correo de alerta">{c.total_correos ? `${c.total_correos} correo${c.total_correos > 1 ? "s" : ""}` : "Sin correos"}</Marca>
      <Marca ok={c.glpi_entidad_id != null} title={c.glpi_entidad_id != null ? `Entidad ${c.glpi_entidad_id}` : "Sin entidad de GLPI"}>{c.glpi_entidad_id != null ? `GLPI ${c.glpi_entidad_id}` : "Sin GLPI"}</Marca>
      {c.ia_activa && <Marca ok title="Asistente de IA habilitado">IA</Marca>}
      {c.zabbix_grupo && <Marca ok title={`Grupo «${c.zabbix_grupo}»`}>Zabbix{n != null && ` · ${n} portal${n === 1 ? "" : "es"}`}</Marca>}
    </span>
  );
}

export default function Clientes() {
  const { puede } = useAuth();
  // admin (Líder, Admin): todo. edita (N2, N3): datos, correos, logo, contrato y portales. CISO: solo consulta
  const admin = puede("clientes.admin"), edita = puede("clientes.editar"), verContrato = puede("contratos.ver");
  const [lista, setLista] = useState(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState(null);
  const [ficha, setFicha] = useState(null);      // { c } cliente abierto; c null = nuevo
  const [version, setVersion] = useState(0);     // para refrescar los logos

  const cargar = (logo) => api("/clientes").then((l) => { setLista(l); if (logo) setVersion((v) => v + 1); }).catch(setError);
  useEffect(() => { cargar(); }, []);

  const palabras = clave(q).split(/\s+/).filter(Boolean);
  const visibles = (lista || []).filter((c) => { const k = clave(`${c.codigo} ${c.nombre}`); return palabras.every((p) => k.includes(p)); });
  const abrir = (c) => { setError(null); setFicha({ c }); };

  return (
    <>
      <div className="cabecera">
        <div><h1>Clientes</h1><p>{edita ? "Abra un cliente para ver y cambiar todo en una sola ficha: datos, contrato, correos y conexiones."
          : "Abra un cliente para consultar sus servicios, contrato y PMO."}</p></div>
        {admin && <button className="btn primario" onClick={() => abrir(null)}>+ Nuevo cliente</button>}
      </div>
      <MsgError e={error} />
      <div className="panel">
        <div className="filtros"><Campo etiqueta="Buscar" className="busqueda"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código o nombre" /></Campo></div>
        <div className="tabla-scroll">
        <table className="tabla">
          <thead><tr><th>Logo</th><th>Cliente</th><th>Servicios</th>{verContrato && <th>Contrato</th>}<th>Periodo del informe</th>
            {edita && <th>Configuración</th>}<th>Estado</th></tr></thead>
          <tbody>
            {visibles.map((c) => (
              <tr key={c.id} className={`click${c.activo ? "" : " inactiva"}`} onClick={() => abrir(c)}>
                <td><span className={`logo-mini${c.logo_claro ? " oscura" : ""}`}>{c.tiene_logo ? <ImagenPrivada ruta={`/clientes/${c.id}/logo`} version={version} alt="" /> : "Sin logo"}</span></td>
                <td><button className="enlace sin-subrayado cliente-nombre" onClick={(e) => { e.stopPropagation(); abrir(c); }}><b>{c.codigo}</b><span>{c.nombre}</span></button></td>
                <td>{[c.servicio_soc && "SOC", c.servicio_noc && "NOC"].filter(Boolean).join(" + ") || "—"}</td>
                {verContrato && <td><ResumenContrato c={c.contrato} /></td>}
                <td>{periodo(c.dia_corte)}</td>
                {edita && <td><Configuracion c={c} /></td>}
                <td>{c.activo ? "Habilitado" : <span className="badge etq">Deshabilitado</span>}</td>
              </tr>
            ))}
            {lista && !visibles.length && <tr><td colSpan={7} className="tenue">{lista.length ? "Ningún cliente coincide con la búsqueda." : "No hay clientes."}</td></tr>}
          </tbody>
        </table>
        </div>
      </div>
      {admin && <PanelGlpi />}
      {ficha && <FichaCliente key={ficha.c?.id ?? "nuevo"} cliente={ficha.c} admin={admin} edita={edita} verContrato={verContrato}
                              onCerrar={() => setFicha(null)} onCambio={cargar} />}
    </>
  );
}
