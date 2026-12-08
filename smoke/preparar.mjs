#!/usr/bin/env node
/**
 * Fase 0 de `npm run desplegar`: dejar la máquina lista ANTES de compilar.
 *
 * En una máquina nueva el despliegue se rompía a mitad por cosas que se pueden
 * resolver solas (dependencias, hook) o, peor, por cosas que no explicaba (la
 * credencial de Google, el navegador del arnés). Aquí se comprueban las cuatro,
 * en este orden, y cada una es idempotente: si ya está, sólo deja una línea.
 *
 *   1. `node_modules` — si falta, `npm ci` (nunca `npm install`: `ci` respeta
 *      el lockfile). Sin dependencias no hay build que probar.
 *   2. `.git/hooks/pre-push` — si falta, `npm run hooks`. Sin el hook, git
 *      rechaza el push a main y el despliegue se queda a medias.
 *   3. `.env` con `GOOGLE_SA_JSON` — si falta, PARA: es un secreto, no se
 *      inventa ni se genera. El mensaje dice qué falta y a quién pedírselo.
 *   4. `ego-browser` — si no está, PARA: no es un paquete npm (el arnés corre
 *      dentro del navegador), así que `npm ci` no lo arregla.
 *
 * La detección del navegador es la MISMA señal que ya usa el arnés al lanzarlo
 * (`smoke/run.mjs`: lanzar `ego-browser` y mirar si el sistema dice ENOENT),
 * sólo que con un argumento barato: `ego-browser --version`. No se descarga ni
 * se instala nada desde aquí.
 *
 * La credencial se informa por su NOMBRE, nunca por su contenido.
 *
 * Todo se inyecta (existe, leer, ejecutar, navegador, log) para poder probar
 * las seis ramas en vitest sin tocar el disco ni lanzar procesos.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Prefijo de todas las líneas: la fase se numera 0/8, antes de los 8 pasos. */
export const ETIQUETA_PREPARAR = "desplegar · 0/8 preparar";

/** Credencial de Google que exige el smoke (y el despliegue). */
export const CREDENCIAL = "GOOGLE_SA_JSON";

/** Hook que instala `npm run hooks` y que git exige para subir a main. */
export const HOOK = "pre-push";

/** Quién puede dar el secreto: el dueño del repositorio. */
export const DUENO_DE_LA_CREDENCIAL = "el propietario del repositorio";

/** Tope para preguntar la versión del navegador: es un comando local. */
export const TIEMPO_EGO_MS = 20_000;

/** Una línea de la fase, con el mismo formato que los demás pasos. */
function linea(paso, detalle) {
  return `${ETIQUETA_PREPARAR}: ${paso} · ${detalle}`;
}

/**
 * Paso 1: dependencias. `npm ci` y no `npm install`: respeta el lockfile y no
 * reescribe `package-lock.json` en mitad de un despliegue.
 */
export function comprobarDependencias({ raiz = process.cwd(), existe = fs.existsSync, ejecutar, log = () => {} } = {}) {
  if (existe(path.join(raiz, "node_modules"))) {
    log(linea("dependencias", "node_modules ya está"));
    return { ok: true };
  }
  log(linea("dependencias", "falta node_modules: ejecutando «npm ci»…"));
  const salida = ejecutar("npm", ["ci"]) ?? {};
  if (salida.status !== 0) {
    log(
      linea(
        "dependencias",
        `ROJO: «npm ci» terminó con código ${salida.status ?? "desconocido"} y sin dependencias no se puede compilar. Revisa el error de arriba y repite «npm run desplegar».`,
      ),
    );
    return { ok: false };
  }
  log(linea("dependencias", "«npm ci» terminó en verde"));
  return { ok: true };
}

/**
 * Directorio git real, sin lanzar `git`: `.git` es un directorio en un clon
 * normal y un fichero con `gitdir:` en un worktree, donde `.git/hooks` no
 * existe. Se usa `leer` para el segundo caso.
 */
export function directorioGit({ raiz = process.cwd(), existe = fs.existsSync, leer = (ruta) => fs.readFileSync(ruta, "utf8") } = {}) {
  const candidato = path.join(raiz, ".git");
  if (existe(path.join(candidato, "hooks"))) return candidato;
  if (!existe(candidato)) return candidato;
  try {
    const apuntado = /^gitdir:\s*(.+)$/m.exec(leer(candidato));
    if (apuntado) return path.resolve(raiz, apuntado[1].trim());
  } catch {
    // Un `.git` ilegible cuenta como clon normal: se comprueba `.git/hooks`.
  }
  return candidato;
}

/** Paso 2: el hook versionado tiene que estar instalado en `.git/hooks/`. */
export function comprobarHook({ raiz = process.cwd(), existe = fs.existsSync, leer, ejecutar, log = () => {} } = {}) {
  const instalado = path.join(directorioGit({ raiz, existe, leer: leer ?? ((ruta) => fs.readFileSync(ruta, "utf8")) }), "hooks", HOOK);
  const relativo = path.relative(raiz, instalado).split(path.sep).join("/");
  if (existe(instalado)) {
    log(linea("hooks", `${relativo} ya está`));
    return { ok: true };
  }
  log(linea("hooks", `falta ${relativo}: ejecutando «npm run hooks»…`));
  const salida = ejecutar("npm", ["run", "hooks"]) ?? {};
  if (salida.status !== 0) {
    log(
      linea(
        "hooks",
        `ROJO: «npm run hooks» terminó con código ${salida.status ?? "desconocido"} y sin ${relativo} git rechaza el push a main. Revisa el error de arriba y repite «npm run desplegar».`,
      ),
    );
    return { ok: false };
  }
  log(linea("hooks", `«npm run hooks» terminó en verde`));
  return { ok: true };
}

/** ¿El texto de `.env` trae un `GOOGLE_SA_JSON` con algo dentro? */
export function tieneCredencial(texto) {
  const encontrada = String(texto ?? "")
    .split(/\r?\n/)
    .map((fila) => fila.trim())
    .find((fila) => fila.startsWith(`${CREDENCIAL}=`));
  if (!encontrada) return false;
  const valor = encontrada.slice(CREDENCIAL.length + 1).trim().replace(/^"|"$/g, "").trim();
  return valor.length > 0;
}

/**
 * Paso 3: la credencial. Es un secreto: si falta se PARA y se dice a quién
 * pedírselo; nunca se genera, se inventa ni se escribe a partir de otra cosa.
 */
export function comprobarCredencial({
  raiz = process.cwd(),
  existe = fs.existsSync,
  leer = (ruta) => fs.readFileSync(ruta, "utf8"),
  log = () => {},
} = {}) {
  const rutaEnv = path.join(raiz, ".env");
  const pedir = `Es un secreto y no se genera: pídeselo a ${DUENO_DE_LA_CREDENCIAL} y guárdalo en el .env de esta máquina. Después, repite «npm run desplegar».`;
  // La variable de entorno también vale: es como la recibe CI y como la acepta
  // el arnés. Sin esto, una máquina con la credencial exportada se pararía aquí.
  if (tieneCredencial(process.env[CREDENCIAL] ?? "")) {
    log(linea("credencial", `${CREDENCIAL} ya está en el entorno`));
    return { ok: true };
  }
  if (!existe(rutaEnv)) {
    log(linea("credencial", `ROJO: falta el fichero .env con ${CREDENCIAL}. ${pedir}`));
    return { ok: false };
  }
  let texto = "";
  try {
    texto = leer(rutaEnv);
  } catch {
    log(linea("credencial", `ROJO: no se pudo leer el .env, así que no se pudo comprobar ${CREDENCIAL}. ${pedir}`));
    return { ok: false };
  }
  if (!tieneCredencial(texto)) {
    log(linea("credencial", `ROJO: el .env no contiene ${CREDENCIAL}. ${pedir}`));
    return { ok: false };
  }
  log(linea("credencial", `${CREDENCIAL} ya está en .env`));
  return { ok: true };
}

/**
 * ¿Está el Chromium de Playwright? `npx playwright install chromium` lo deja
 * donde Playwright lo espera; para comprobarlo se pregunta a Playwright mismo por
 * su ruta ejecutable, sin lanzar un navegador.
 */
export function navegadorDisponible({
  rutaEjecutable = () => {
    // Playwright sabe dónde vive su Chromium: se le pregunta a él en vez de
    // lanzar `npx` (en Windows, `npx` es `npx.cmd` y un spawnSync pelado da
    // ENOENT; ese falso negativo ya nos costó una tarde).
    const { chromium } = createRequire(import.meta.url)("playwright");
    return chromium.executablePath();
  },
  existe = fs.existsSync,
} = {}) {
  try {
    return { disponible: existe(rutaEjecutable()) };
  } catch {
    return { disponible: false };
  }
}

/**
 * Paso 4: el navegador del arnés. El smoke corre sobre Playwright, así que aquí
 * no se instala nada: se PARA y se dice el comando exacto. (`ego-browser` sigue
 * siendo necesario para trabajar en la UI de Meta, pero no para la puerta.)
 */
export function comprobarNavegador({ navegador = navegadorDisponible, log = () => {} } = {}) {
  if (navegador()?.disponible) {
    log(linea("navegador", "el Chromium de Playwright ya está disponible"));
    return { ok: true };
  }
  log(
    linea(
      "navegador",
      "ROJO: falta el Chromium de Playwright. Instálalo con «npx playwright install chromium» y repite «npm run desplegar». (No es un paquete npm: el navegador se descarga aparte.)",
    ),
  );
  return { ok: false };
}

/**
 * Las cuatro comprobaciones, en orden. Para en la primera que no puede
 * resolverse sola y devuelve qué paso fue.
 */
export function preparar({
  raiz = process.cwd(),
  existe = (ruta) => fs.existsSync(ruta),
  leer = (ruta) => fs.readFileSync(ruta, "utf8"),
  ejecutar = (comando, argumentos) =>
    spawnSync(comando, argumentos, {
      cwd: raiz,
      stdio: "inherit",
      shell: process.platform === "win32",
    }),
  navegador = navegadorDisponible,
  log = () => {},
} = {}) {
  const comprobaciones = [
    ["dependencias", () => comprobarDependencias({ raiz, existe, ejecutar, log })],
    ["hooks", () => comprobarHook({ raiz, existe, leer, ejecutar, log })],
    ["credencial", () => comprobarCredencial({ raiz, existe, leer, log })],
    ["navegador", () => comprobarNavegador({ navegador, log })],
  ];
  for (const [paso, comprobar] of comprobaciones) {
    const resultado = comprobar();
    if (!resultado.ok) return { ok: false, paso };
  }
  return { ok: true, paso: "" };
}

const ejecutadoDirectamente =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (ejecutadoDirectamente) {
  const { ok } = preparar({ log: (linea) => console.log(linea) });
  process.exit(ok ? 0 : 1);
}
