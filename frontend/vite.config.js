import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // pantalla.html: las vistas de los televisores, aparte de la aplicación (sin React ni sus estilos)
  build: { rollupOptions: { input: { index: "index.html", pantalla: "pantalla.html" } } },
  server: { proxy: { "/api": "http://localhost:8000" } },
});
