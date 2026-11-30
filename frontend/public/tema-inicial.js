// Modo día/noche antes de pintar (ver src/tema.js). Archivo aparte: la CSP no admite scripts en línea.
try { document.documentElement.dataset.tema = localStorage.getItem("soc_tema") || (matchMedia("(prefers-color-scheme: dark)").matches ? "oscuro" : "claro"); } catch (e) { /* sin almacenamiento */ }
