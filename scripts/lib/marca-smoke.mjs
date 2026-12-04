#!/usr/bin/env node
/**
 * La marca del smoke del build: `.git/smoke-ok`.
 *
 * Es el único puente entre «probé el build nuevo» (`npm run desplegar`, paso 1)
 * y «este commit puede subir a main» (hook `pre-push`). Vive dentro de `.git/`,
 * así que no se versiona, no se sube y no se puede falsear con un commit.
 *
 * Un solo sitio decide qué es una marca válida (`revisarMarca`) y un solo sitio
 * la escribe (`escribirMarca`): el despliegue y el hook no pueden discrepar.
 *
 * Qué ata la marca, y por qué:
 *   - `commit`  el commit probado, tal cual lo devuelve `git rev-parse HEAD`;
 *   - `tree`    el árbol de ese commit: si alguien enmienda o reescribe el
 *               commit conservando el sha del padre, el árbol cambia y la marca
 *               deja de valer;
 *   - `verde`   el smoke salió en verde; cualquier otro valor no vale;
 *   - `hora`    epoch en ms. Caduca a los 30 minutos: una marca de ayer no
 *               prueba el build que se sube hoy.
 */
import fs from "node:fs";
import path from "node:path";

/** Nombre del fichero dentro del directorio git. */
export const NOMBRE_MARCA = "smoke-ok";

/** Validez máxima de una marca: 30 minutos. */
export const LIMITE_MARCA_MS = 30 * 60 * 1000;

/** Origen que escribe `npm run desplegar`. */
export const ORIGEN_DESPLEGAR = "npm run desplegar";

/**
 * La instrucción única que se da al bloquear un push a `main`. Vive aquí, junto
 * a la marca, para que el hook y cualquier otro lector digan exactamente lo mismo.
 */
export const INSTRUCCION_BLOQUEO = "Ejecuta «npm run desplegar» para probar el build y subir a main.";

/** Ruta de la marca dentro de un directorio git (`<repo>/.git`). */
export function rutaMarca(directorioGit) {
  return path.join(directorioGit, NOMBRE_MARCA);
}

/** Primeros 7 caracteres de un sha, para hablar de él sin ruido. */
function corto(sha) {
  return typeof sha === "string" ? sha.slice(0, 7) : String(sha);
}

/**
 * Lee la marca. Devuelve `null` si no existe, si no se puede leer o si el JSON
 * no es un objeto: las tres cosas significan lo mismo — no hay prueba.
 */
export function leerMarca(ruta) {
  let texto;
  try {
    texto = fs.readFileSync(ruta, "utf8");
  } catch {
    return null;
  }
  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    return null;
  }
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) return null;
  return datos;
}

/**
 * Escribe la marca. Cada llamada la sustituye entera: nunca se arrastran campos
 * de una corrida anterior.
 */
export function escribirMarca(ruta, { commit, tree, verde = true, ahora = Date.now(), origen = ORIGEN_DESPLEGAR }) {
  if (typeof commit !== "string" || commit.length === 0) throw new Error("falta el commit de la marca");
  if (typeof tree !== "string" || tree.length === 0) throw new Error("falta el árbol de la marca");
  const marca = { commit, tree, verde, hora: ahora, origen };
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta, `${JSON.stringify(marca, null, 2)}\n`, "utf8");
  return marca;
}

/**
 * Decide si una marca prueba el commit y el árbol que se quieren subir.
 *
 * Devuelve `{ valida, motivo }`; el motivo vacío sólo cuando es válida. Los
 * motivos están en español de España y son la causa que el hook añade delante
 * de su única instrucción.
 */
export function revisarMarca({ marca, commit, tree, ahora = Date.now(), limiteMs = LIMITE_MARCA_MS }) {
  if (!marca) {
    return { valida: false, motivo: "no hay marca de smoke (.git/smoke-ok)" };
  }
  if (marca.verde !== true) {
    return { valida: false, motivo: `la marca no está en verde (verde: ${JSON.stringify(marca.verde)})` };
  }
  if (typeof marca.commit !== "string" || marca.commit.length === 0) {
    return { valida: false, motivo: "la marca no dice qué commit se probó" };
  }
  if (marca.commit !== commit) {
    return { valida: false, motivo: `la marca es de otro commit (${corto(marca.commit)}), no de ${corto(commit)}` };
  }
  if (typeof marca.tree !== "string" || marca.tree.length === 0) {
    return { valida: false, motivo: "la marca no dice qué árbol se probó" };
  }
  if (marca.tree !== tree) {
    return { valida: false, motivo: `el árbol del commit no es el que se probó (${corto(marca.tree)})` };
  }
  if (typeof marca.hora !== "number" || !Number.isFinite(marca.hora)) {
    return { valida: false, motivo: "la marca no tiene una hora válida" };
  }
  const edad = ahora - marca.hora;
  if (edad > limiteMs) {
    return {
      valida: false,
      motivo: `la marca tiene más de ${Math.round(limiteMs / 60_000)} minutos (${Math.round(edad / 60_000)})`,
    };
  }
  return { valida: true, motivo: "" };
}
