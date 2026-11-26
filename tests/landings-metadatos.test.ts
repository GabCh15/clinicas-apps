import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// El título y la descripción son lo que leen Google y el rastreador de Meta antes
// de aprobar un anuncio. Un "TODO" que se publica no rompe ningún flujo, así que
// nadie lo detecta: por eso lo vigila un test en vez de una revisión a ojo.
const RAICES = ["src/pages", "src/clinics"];

function archivosAstro(raiz) {
  const salida = [];
  for (const entrada of readdirSync(raiz)) {
    const ruta = join(raiz, entrada);
    if (statSync(ruta).isDirectory()) salida.push(...archivosAstro(ruta));
    else if (entrada.endsWith(".astro")) salida.push(ruta);
  }
  return salida;
}

const archivos = RAICES.flatMap((r) => archivosAstro(r));

describe("Metadatos de las landings", () => {
  it("ninguna página publicada lleva un TODO en el título o la descripción", () => {
    const conTodo = archivos
      // `_template` es andamiaje a propósito: se copia y se rellena.
      .filter((f) => !f.includes("_template"))
      .filter((f) => {
        const t = readFileSync(f, "utf8");
        const titulo = t.match(/title="([^"]*)"/)?.[1] ?? "";
        const descripcion = t.match(/description="([^"]*)"/)?.[1] ?? "";
        // Sensible a mayúsculas: el marcador es "TODO", no la palabra "todo".
        return /TODO/.test(titulo) || /TODO/.test(descripcion);
      });
    expect(conTodo).toEqual([]);
  });

  it("cuando una landing declara título, también declara descripción", () => {
    const incompletas = archivos
      .filter((f) => !f.includes("_template"))
      .filter((f) => {
        const t = readFileSync(f, "utf8");
        const tieneTitulo = /title="/.test(t);
        const tieneDescripcion = /description="/.test(t);
        return tieneTitulo !== tieneDescripcion;
      });
    expect(incompletas).toEqual([]);
  });
});
