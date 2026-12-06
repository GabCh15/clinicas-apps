import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Un nombre no puede casar dos clínicas.
 *
 * `GOI_SANCHEZ_SHARED_SLUGS` declaraba un parentesco en vez de una propiedad: el
 * día que Sánchez se retiró, el nombre mentía, y con una tercera clínica habría
 * hecho falta `GOI_SANCHEZ_TRINIDAD_SHARED`. Lo compartido se deduce de las
 * listas de cada clínica, no se declara en un tercer sitio.
 *
 * Y una pieza con el nombre de una clínica no debe servir a otra: cuando pasa,
 * retirar la primera se lleva por delante el formulario de la segunda.
 *
 * Esta prueba es prevención, no detección: si alguien vuelve a introducir el
 * patrón, la suite se pone roja nombrando el fichero.
 */

const RAIZ = join(import.meta.dirname, "..");

/** Clínicas que ya no se mantienen: su nombre no debe aparecer en código vivo. */
const RETIRADAS = ["sanchez-arranz", "dentalara"];

/** El mismo criterio por fragmento, que es como aparece en nombres de fichero. */
const RETIRADAS_MARCAS = ["sanchez", "dentalara"];

/** Fragmentos que identifican a una clínica dentro de un identificador. */
const MARCAS = [
  "sanchez",
  "dentalara",
  "goi",
  "barbara",
  "trinidad",
  "lahera",
  "touron",
  "fades",
  "moratalaz",
  "asturias",
  "kp",
];

/**
 * El único acoplamiento que hoy es real: `FormLeadSanchez.astro` es el motor de
 * formulario de GOI. Se congela aquí para que no crezca; cuando se renombre a un
 * nombre neutro, esta lista queda vacía y la prueba sigue valiendo.
 */
const PIEZAS_AJENAS_CONOCIDAS = ["src/clinics/goi/estetica.astro", "src/clinics/goi/implantes.astro"];

function recorrer(dir: string, salida: string[] = []): string[] {
  let entradas: string[];
  try {
    entradas = readdirSync(join(RAIZ, dir));
  } catch {
    return salida;
  }
  for (const entrada of entradas) {
    const rel = `${dir}/${entrada}`;
    if (statSync(join(RAIZ, rel)).isDirectory()) recorrer(rel, salida);
    else if (/\.(ts|astro)$/.test(entrada)) salida.push(rel);
  }
  return salida;
}

function leer(rel: string): string {
  return readFileSync(join(RAIZ, rel), "utf8");
}

describe("nombres compartidos entre clínicas", () => {
  const ficheros = [...recorrer("src"), ...recorrer("functions")];

  it("ningún identificador lleva dos clínicas dentro", () => {
    const culpables: string[] = [];
    for (const rel of ficheros) {
      const texto = leer(rel);
      for (const identificador of texto.match(/\b[A-Z][A-Z0-9_]{4,}\b/g) ?? []) {
        const normalizado = identificador.toLowerCase();
        const marcas = MARCAS.filter((marca) => normalizado.includes(marca));
        if (marcas.length >= 2) culpables.push(`${rel}: ${identificador} (${marcas.join(" + ")})`);
      }
    }
    expect(culpables).toEqual([]);
  });

  it("el código vivo no importa nada de una clínica retirada", () => {
    const culpables: string[] = [];
    for (const rel of ficheros) {
      for (const ruta of leer(rel).match(/from\s+"([^"]+)"/g) ?? []) {
        const destino = ruta.replace(/^from\s+"/, "").replace(/"$/, "");
        if (RETIRADAS.some((retirada) => destino.includes(retirada))) culpables.push(`${rel} → ${destino}`);
      }
    }
    expect(culpables).toEqual([]);
  });

  it("una pieza con el nombre de una clínica no sirve a otra (solo el acoplamiento congelado)", () => {
    const acoplamientos: string[] = [];
    for (const rel of ficheros) {
      const propio = MARCAS.find((marca) => rel.toLowerCase().includes(marca));
      for (const ruta of leer(rel).match(/from\s+"([^"]+)"/g) ?? []) {
        const destino = ruta.replace(/^from\s+"/, "").replace(/"$/, "");
        const ajeno = MARCAS.find((marca) => destino.toLowerCase().includes(marca));
        if (!ajeno || !propio) continue;
        if (ajeno === propio) continue;
        // `FormLeadSanchez.astro` existe con nombre de una clínica retirada: es el
        // motor de formulario de GOI. Nombre de retirada ⇒ siempre acoplamiento.
        if (RETIRADAS_MARCAS.some((marca) => destino.toLowerCase().includes(marca))) acoplamientos.push(rel);
      }
    }
    expect([...new Set(acoplamientos)].sort()).toEqual(PIEZAS_AJENAS_CONOCIDAS.sort());
  });
});
