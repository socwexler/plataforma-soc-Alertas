import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../auth";
import { NIVELES, NOVEDADES } from "../util";
import { DetalleEscalamiento } from "./Escalamiento";

const MAX = 3;
const clave = (n) => `${n.id}:${n.en}`;
const leer = (k) => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };

/** Avisos en pantalla a quienes participaron en un escalamiento: lo que pasó y no han leído. Se abren encima, sin salir de lo que esté haciendo. */
export default function Novedades({ lista, oculto }) {
  const { usuario } = useAuth();
  const k = `soc_novedades_${usuario.id}`;
  const [cerrados, setCerrados] = useState(() => leer(k));
  const [ver, setVer] = useState(null);
  const pend = useMemo(() => lista.filter((n) => !cerrados.includes(clave(n))), [lista, cerrados]);

  // si ya lo tiene abierto, la ventana se actualiza sola y no hace falta el aviso
  useEffect(() => { for (const n of lista) window.dispatchEvent(new CustomEvent("escalamiento-novedad", { detail: n.id })); }, [lista]);

  const cerrar = (l) => setCerrados((x) => {
    const vivos = new Set(lista.map(clave)), y = [...x.filter((c) => vivos.has(c)), ...l.map(clave)];
    try { localStorage.setItem(k, JSON.stringify(y)); } catch { /* sin almacenamiento: vuelve a salir al recargar */ }
    return y;
  });

  return (
    <>
      {/* en su propia página ya se ven marcados en la lista */}
      <div className="novedades" role="status" aria-live="polite" hidden={oculto}>
        {pend.slice(0, MAX).map((n) => (
          <div key={clave(n)} className={`novedad nov-${n.novedad}`}>
            <button type="button" className="nov-ver" onClick={() => { cerrar([n]); setVer(n.id); }}>
              <b>{n.novedad === "escalado" ? `${n.por} pasó ${n.numero} a ${NIVELES[n.nivel]}` : `${n.por} ${NOVEDADES[n.novedad]} ${n.numero}`}</b>
              <span>{[n.cliente, n.caso_numero].filter(Boolean).join(" · ")}{(n.cliente || n.caso_numero) && " · "}{n.titulo}</span>
              <em>Ver</em>
            </button>
            <button type="button" className="nov-x" aria-label={`Cerrar el aviso de ${n.numero}`} title="Cerrar: sigue sin leer en Escalamientos" onClick={() => cerrar([n])}>×</button>
          </div>
        ))}
        {pend.length > MAX && <div className="novedad nov-mas"><span>y {pend.length - MAX} más en Escalamientos → Sin leer</span>
          <button type="button" className="nov-x" aria-label="Cerrar todos los avisos" title="Cerrar todos" onClick={() => cerrar(pend)}>×</button></div>}
      </div>
      {ver && <DetalleEscalamiento key={ver} id={ver} onCerrar={() => setVer(null)} />}
    </>
  );
}
