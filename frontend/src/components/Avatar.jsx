import { Link } from "react-router-dom";
import { ZONA } from "../util";
import bandera from "../assets/avatar/bandera.webp";
import brazos from "../assets/avatar/brazos.webp";
import cabeza from "../assets/avatar/cabeza.webp";
import celular from "../assets/avatar/celular.webp";
import confianza from "../assets/avatar/confianza.webp";
import escudo from "../assets/avatar/escudo.webp";
import espalda from "../assets/avatar/espalda.webp";
import pulgar from "../assets/avatar/pulgar.webp";
import senala from "../assets/avatar/senala.webp";
import trabajo from "../assets/avatar/trabajo.webp";
import victoria from "../assets/avatar/victoria.webp";

// Avatar de Wexler (decoración). Cada pose tiene un uso: no mezclarlas para que cada una diga siempre lo mismo.
//   trabajo: ingreso y «aún no hay» · cabeza: saludo de Inicio · bandera: 20 de julio y 7 de agosto
//   pulgar: todo al día · senala: sin resultados (cambie los filtros) · victoria: caso registrado · escudo: informe final
//   espalda: página que no existe · brazos: sin permiso · celular: falla de conexión con GLPI
export const POSES = { bandera, brazos, cabeza, celular, confianza, escudo, espalda, pulgar, senala, trabajo, victoria };

/** Fiestas patrias de Colombia (hora de Colombia): el avatar saluda con la bandera. */
export function fiestaPatria(fecha = new Date()) {
  const md = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, month: "2-digit", day: "2-digit" }).format(fecha);
  return md === "07-20" || md === "08-07";
}

/** Imagen decorativa: los lectores de pantalla la omiten. */
export function Avatar({ pose, alto = 120, className = "" }) {
  const src = POSES[pose];
  if (!src) return null;
  return <img className={`avatar ${className}`} src={src} alt="" aria-hidden="true" draggable="false" style={{ height: alto }} />;
}

/** Estado vacío con avatar: título, texto y una acción opcional. */
export function Vacio({ pose = "pulgar", titulo, children, accion, alto = 130 }) {
  return (
    <div className="vacio-avatar">
      <Avatar pose={pose} alto={alto} />
      <div>
        <b>{titulo}</b>
        {children && <p>{children}</p>}
        {accion}
      </div>
    </div>
  );
}

/** Mensaje de éxito o error con el avatar al lado. */
export function AlertaAvatar({ tipo = "ok", pose, children }) {
  return (
    <div className={`alerta ${tipo}${pose ? " con-avatar" : ""}`}>
      {pose && <Avatar pose={pose} alto={54} />}
      <div>{children}</div>
    </div>
  );
}

/** Ruta que no existe o a la que el rol no tiene acceso (el menú solo muestra las permitidas). */
export function NoEncontrada() {
  return (
    <div className="panel">
      <Vacio pose="espalda" alto={190} titulo="Por aquí no hay nada"
             accion={<Link className="btn primario" to="/">Ir al inicio</Link>}>
        La página no existe o su rol no tiene acceso a ella. Use el menú de la izquierda.
      </Vacio>
    </div>
  );
}
