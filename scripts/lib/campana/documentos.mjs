/**
 * Carga de los tres documentos del ejecutor desde el repo: el plan (lo variable
 * de esta campaña), el estándar (la fuente de verdad, S14) y el contrato de la
 * clínica (píxel, página, sedes). Es la única pieza que toca el disco: el
 * validador y el armado del payload son puros.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

/** Raíz del proyecto: tres niveles arriba de scripts/lib/campana/. */
export const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));

export const RUTA_ESTANDAR = join(RAIZ, "campaigns", "estandar.yaml");
export const rutaContrato = (slug) => join(RAIZ, "campaigns", "clinicas", `${slug}.yaml`);

function leerYaml(ruta) {
  return parseYaml(readFileSync(ruta, "utf8"));
}

/** @returns {{ plan: any, ruta: string }} */
export function cargarPlan(rutaPlan) {
  const ruta = resolve(RAIZ, rutaPlan);
  if (!existsSync(ruta)) throw new Error(`no existe el plan ${rutaPlan}`);
  return { plan: leerYaml(ruta), ruta: rutaPlan };
}

export function cargarEstandar(ruta = RUTA_ESTANDAR) {
  if (!existsSync(ruta)) throw new Error(`no existe el estándar ${ruta}`);
  return leerYaml(ruta);
}

/** null cuando la clínica no tiene contrato: lo reporta el validador. */
export function cargarContrato(slug) {
  if (typeof slug !== "string" || slug.trim() === "") return null;
  const ruta = rutaContrato(slug);
  return existsSync(ruta) ? leerYaml(ruta) : null;
}
