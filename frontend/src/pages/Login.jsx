import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth";
import { fiestaPatria } from "../components/Avatar";
import logo from "../assets/wexler-horizontal.svg";
import bandera from "../assets/avatar/ingreso/bandera.webp";
import brazos from "../assets/avatar/ingreso/brazos.webp";
import espalda from "../assets/avatar/ingreso/espalda.webp";
import senala from "../assets/avatar/ingreso/senala.webp";
import trabajo from "../assets/avatar/ingreso/trabajo.webp";
import deteccion from "../assets/fondos/deteccion.jpg";
import informes from "../assets/fondos/informes.jpg";
import inteligencia from "../assets/fondos/inteligencia.jpg";
import monitoreo from "../assets/fondos/monitoreo.jpg";
import respuesta from "../assets/fondos/respuesta.jpg";
import "../login.css";

// Ingreso con la línea gráfica de las presentaciones: fondos que cambian solos y el avatar de Wexler al lado.
// Las cuentas las crea el administrador: no hay registro.
const RECORDADO = "soc_usuario";
const leer = () => { try { return localStorage.getItem(RECORDADO) || ""; } catch { return ""; } };
const recordar = (u) => { try { if (u) localStorage.setItem(RECORDADO, u); else localStorage.removeItem(RECORDADO); } catch { /* sin almacenamiento */ } };

const CADA = 7000;   // milisegundos por fondo
const FONDOS = [
  { src: monitoreo, titulo: "Monitoreo 7x24", texto: "Vigilamos su infraestructura todos los días, a toda hora." },
  { src: deteccion, titulo: "Detección temprana", texto: "Correlación de eventos en FortiSIEM para actuar antes del impacto." },
  { src: respuesta, titulo: "Respuesta oportuna", texto: "Escalamiento al cliente dentro del SLA, con evidencias y recomendaciones." },
  { src: inteligencia, titulo: "Inteligencia de amenazas", texto: "Boletines y análisis para anticipar los riesgos." },
  { src: informes, titulo: "Informes ejecutivos", texto: "Resultados claros para la toma de decisiones." },
];

// Avatar de Wexler: reacciona a lo que pasa en el formulario.
const MASCOTA = {
  senala: { src: senala, globo: "¡Hola! Ingrese aquí sus credenciales.", espejo: true },   // señala hacia el formulario
  bandera: { src: bandera, globo: "¡Feliz día de la independencia!" },
  espalda: { src: espalda, globo: "Tranquilo, no miro su contraseña." },
  trabajo: { src: trabajo, globo: "Validando…" },
  brazos: { src: brazos, globo: "Algo no coincide. Revise sus datos." },
};

const Icono = ({ children }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

function Mascota({ pose, refMovil }) {
  return (
    <div className="login-mascota" aria-hidden="true">
      <div className="masc-movil" ref={refMovil}>
        <div className="masc-halo" /><div className="masc-anillo" /><div className="masc-anillo dos" />
        <div className="masc-flota">
          {Object.entries(MASCOTA).map(([k, m]) => (
            <img key={k} src={m.src} alt="" draggable="false" className={`${k === pose ? "activa" : ""}${m.espejo ? " espejo" : ""}`} />
          ))}
        </div>
        <div className="masc-sombra" />
      </div>
      <div className="masc-globo" key={pose}>{MASCOTA[pose].globo}</div>
    </div>
  );
}

export default function Login() {
  const { entrar } = useAuth();
  const [inicial] = useState(leer);
  const [u, setU] = useState(inicial);
  const [p, setP] = useState("");
  const [guardar, setGuardar] = useState(!!inicial);
  const [ver, setVer] = useState(false);
  const [ayuda, setAyuda] = useState(false);
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [enClave, setEnClave] = useState(false);
  const [fondo, setFondo] = useState(0);
  const [vistos, setVistos] = useState(() => new Set([0, 1]));   // solo se descargan el actual y el siguiente
  const movil = useRef(null);
  const [fiesta] = useState(() => fiestaPatria());
  const pose = error ? "brazos" : enviando ? "trabajo" : enClave ? "espalda" : fiesta ? "bandera" : "senala";

  useEffect(() => {
    const t = setTimeout(() => setFondo((f) => (f + 1) % FONDOS.length), CADA);
    return () => clearTimeout(t);
  }, [fondo]);
  useEffect(() => {
    setVistos((v) => {
      const n = new Set([...v, fondo, (fondo + 1) % FONDOS.length]);
      return n.size === v.size ? v : n;
    });
  }, [fondo]);

  // el avatar sigue el puntero (sin volver a pintar React: solo dos variables CSS)
  const seguir = (e) => {
    const m = movil.current;
    if (!m) return;
    m.style.setProperty("--mx", (e.clientX / window.innerWidth * 2 - 1).toFixed(3));
    m.style.setProperty("--my", (e.clientY / window.innerHeight * 2 - 1).toFixed(3));
  };

  const enviar = async (e) => {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    recordar(guardar ? u.trim() : "");   // solo el usuario, nunca la contraseña
    try { await entrar(u, p); } catch (err) { setError(err); }
    setEnviando(false);
  };

  return (
    <div className="login" onPointerMove={seguir}>
      <div className="login-fondos" aria-hidden="true">
        {FONDOS.map((f, i) => (
          <div key={f.titulo} className={`login-fondo${i === fondo ? " activo" : ""}`} style={vistos.has(i) ? { backgroundImage: `url(${f.src})` } : undefined} />
        ))}
      </div>
      <div className="login-velo" aria-hidden="true" />
      <div className="login-scan" aria-hidden="true" />

      <header className="login-top">
        <img src={logo} alt="Wexler" className="login-logo" />
        <span className="login-vivo"><i aria-hidden="true" />Monitoreo 7x24</span>
      </header>

      <main className="login-centro">
        <div className="login-izq">
          <div className="login-kicker">Centro de Operaciones de Seguridad</div>
          <h1 className="login-titulo">Plataforma <em>SOC</em></h1>
          <form className="login-caja" onSubmit={enviar}>
            <p className="login-intro">Ingrese con las credenciales que le fueron asignadas.</p>
            <label className="login-campo">
              <Icono><circle cx="12" cy="8" r="4" /><path d="M4 20c1.2-4 4.3-6 8-6s6.8 2 8 6" /></Icono>
              <input aria-label="Usuario" placeholder="Usuario" autoFocus={!inicial} value={u} onChange={(e) => { setU(e.target.value); setError(null); }}
                     autoComplete="username" autoCapitalize="none" spellCheck={false} required />
            </label>
            <label className="login-campo">
              <Icono><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Icono>
              <input aria-label="Contraseña" placeholder="Contraseña" autoFocus={!!inicial} type={ver ? "text" : "password"} value={p}
                     onChange={(e) => { setP(e.target.value); setError(null); }} onFocus={() => setEnClave(true)} onBlur={() => setEnClave(false)}
                     autoComplete="current-password" required />
              <button type="button" onClick={() => setVer(!ver)} aria-label={ver ? "Ocultar contraseña" : "Mostrar contraseña"}>
                {ver
                  ? <Icono><path d="M3 3l18 18" /><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c7 0 10.5 7 10.5 7a13.2 13.2 0 0 1-3.1 4.1M6.6 6.6C3.5 8.6 1.5 12 1.5 12S5 19 12 19a10.6 10.6 0 0 0 4.1-.8" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></Icono>
                  : <Icono><path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z" /><circle cx="12" cy="12" r="3" /></Icono>}
              </button>
            </label>
            <div className="login-fila">
              <label><input type="checkbox" checked={guardar} onChange={(e) => setGuardar(e.target.checked)} />Recordar mi usuario</label>
              <button type="button" className="login-enlace" aria-expanded={ayuda} onClick={() => setAyuda(!ayuda)}>¿Olvidó su contraseña?</button>
            </div>
            {ayuda && <p className="login-ayuda">Pida al líder SOC o al administrador que se la restablezca.</p>}
            {error && <p className="login-error" role="alert">{error.message || String(error)}</p>}
            <button className="login-entrar" disabled={enviando}>{enviando ? "Validando…" : "Ingresar"}</button>
          </form>
        </div>
        <Mascota pose={pose} refMovil={movil} />
      </main>

      <footer className="login-pie">
        <div className="login-leyenda" key={fondo}>
          <b>{FONDOS[fondo].titulo}</b>
          <span>{FONDOS[fondo].texto}</span>
        </div>
        <div className="login-pasos">
          {FONDOS.map((f, i) => (
            <button key={f.titulo} type="button" className={i === fondo ? "activo" : i < fondo ? "visto" : ""} onClick={() => setFondo(i)}
                    aria-label={`Mostrar: ${f.titulo}`} style={{ "--cada": `${CADA}ms` }}><i /></button>
          ))}
        </div>
      </footer>
    </div>
  );
}
