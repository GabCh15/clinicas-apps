#!/usr/bin/env node
/**
 * `npm run desplegar` — subir `main` sólo después de probar el build, y
 * comprobarlo después en producción.
 *
 * Antes de los ocho pasos corre la fase de preparación (`smoke/preparar.mjs`,
 * «0/8»): si faltan `node_modules` o el hook `pre-push` los instala, y si
 * faltan la credencial de Google o `ego-browser` para con el mensaje de qué
 * pedir y a quién. Es idempotente: con todo instalado sólo deja una línea por
 * comprobación y no ejecuta nada.
 *
 * Pasos, en este orden (si uno falla, se para con código de salida 1):
 *
 *   1. `smoke:limpiar` — barre las sobras de una corrida anterior. Si falla,
 *      avisa y se sigue: no puede impedir el despliegue.
 *   2. comprueba que la rama actual es main.
 *   3. `smoke:build` — compila y prueba el build nuevo en local. Si sale rojo,
 *      aquí se acaba: no se escribe la marca y no se sube nada.
 *   4. escribe `.git/smoke-ok` con el commit y el árbol de HEAD. Es lo que el
 *      hook `pre-push` exige para dejar pasar un push a main.
 *   5. `git push` (sin `--force`) a la rama actual, que tiene que ser main.
 *   6. espera al run de despliegue de GitHub de ESE commit (`gh run watch`), con
 *      límite de tiempo y error claro si no acaba o acaba mal.
 *   7. `npm run smoke -- --opcionales` — el smoke real, contra producción.
 *   8. `npm run smoke:limpiar` — borra las filas de prueba que dejó el smoke.
 *   (y el resumen: qué se probó antes, qué se desplegó, qué se probó después y
 *   cuántas filas se limpiaron.)
 *
 * La marca se escribe ANTES del push (no después) para que el hook, que corre
 * dentro de ese mismo `git push`, vea un commit ya probado. El hook vuelve a
 * comprobar commit, árbol, `verde` y la caducidad de 30 minutos: si alguien
 * mueve HEAD entre el smoke y el push, el push se bloquea.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ORIGEN_DESPLEGAR, escribirMarca, rutaMarca } from "../scripts/lib/marca-smoke.mjs";
import { PASOS_DESPLEGAR } from "./limpiar-plan.mjs";
import { preparar } from "./preparar.mjs";

const RAIZ = process.cwd();
const WORKFLOW = "deploy-vps.yml";
/** Cuánto se espera a que GitHub cree el run del push. */
const ESPERA_RUN_MS = 3 * 60 * 1000;
/** Tope para el despliegue completo. */
const LIMITE_DESPLIEGUE_MS = 45 * 60 * 1000;

const esWindows = process.platform === "win32";

function log(linea = "") {
  console.log(linea);
}

function git(args) {
  return spawnSync("git", args, { cwd: RAIZ, encoding: "utf8" });
}

function shaDe(args) {
  const salida = git(args);
  return salida.status === 0 ? String(salida.stdout ?? "").trim() : "";
}

/**
 * `npm run desplegar` sólo sube main: desde otra rama no hay nada que desplegar
 * y hay que decirlo, no adivinarlo.
 */
export function comprobarRama(rama) {
  if (rama === "main") return { ok: true, mensaje: "" };
  const donde =
    rama === "HEAD" || !rama
      ? "la cabeza desacoplada (detached HEAD)"
      : `la rama «${rama}»`;
  return {
    ok: false,
    mensaje: `desplegar · estás en ${donde}: «npm run desplegar» sólo sube main. Cambia a main con «git switch main» y repite.`,
  };
}

/** Filas de prueba que borró `smoke:limpiar`, leídas de su línea de resumen. */
export function filasLimpiadas(salida) {
  const encontrado = /(\d+) fila\(s\) de prueba borradas en \d+ hoja\(s\)/.exec(String(salida ?? ""));
  return encontrado ? Number(encontrado[1]) : null;
}

/** Ejecuta npm mostrando la salida en directo. */
/**
 * Alcance que resolvió `smoke:build` (qué landings se probaron con el build
 * nuevo). Devuelve `null` si no hay dato: sin dato se prueba producción, que es
 * el lado prudente.
 */
function alcanceProbado() {
  try {
    const crudo = fs.readFileSync(path.join(RAIZ, ".git", "smoke-alcance.json"), "utf8");
    const dato = JSON.parse(crudo);
    if (!Array.isArray(dato?.alcance)) return null;
    if (typeof dato.hora === "number" && Date.now() - dato.hora > 30 * 60 * 1000) return null;
    return dato.alcance;
  } catch {
    return null;
  }
}

function npm(args) {
  log(`desplegar · $ npm ${args.join(" ")}`);
  return spawnSync("npm", args, { cwd: RAIZ, stdio: "inherit", shell: esWindows });
}

/** Ejecuta npm capturando la salida (para poder leer el resumen) y la muestra. */
function npmCapturado(args) {
  log(`desplegar · $ npm ${args.join(" ")}`);
  const salida = spawnSync("npm", args, { cwd: RAIZ, encoding: "utf8", shell: esWindows });
  const texto = `${salida.stdout ?? ""}${salida.stderr ?? ""}`;
  if (texto.trim()) process.stdout.write(texto.endsWith("\n") ? texto : `${texto}\n`);
  return { status: salida.status, texto };
}

/** El run de despliegue de un commit, o el motivo por el que no se puede saber. */
function runDeCommit(commit) {
  const salida = spawnSync(
    "gh",
    ["run", "list", "--workflow", WORKFLOW, "--limit", "20", "--json", "databaseId,headSha,status,conclusion"],
    { cwd: RAIZ, encoding: "utf8" },
  );
  if (salida.error) {
    const motivo = String(salida.error.message ?? salida.error);
    if (motivo.includes("ENOENT")) return { error: "falta el CLI «gh» en el PATH (instálalo o ponlo en el PATH y repite)" };
    return { error: `no se pudo ejecutar «gh»: ${motivo}` };
  }
  if (salida.status !== 0) {
    return { error: `«gh run list» falló: ${String(salida.stderr ?? "").trim() || `código ${salida.status}`}` };
  }
  let runs;
  try {
    runs = JSON.parse(salida.stdout || "[]");
  } catch {
    return { error: "no se pudo leer la lista de runs de gh (salida no JSON)" };
  }
  const run = (Array.isArray(runs) ? runs : []).find((candidato) => candidato.headSha === commit);
  return run ? { run } : { run: null };
}

async function esperarRun(commit) {
  const fin = Date.now() + ESPERA_RUN_MS;
  const intervalo = 5_000;
  for (;;) {
    const { run, error } = runDeCommit(commit);
    if (error) return { error };
    if (run) return { run };
    if (Date.now() >= fin) {
      return {
        error: `GitHub no ha creado ningún run de ${WORKFLOW} para ${commit.slice(0, 7)} en ${ESPERA_RUN_MS / 60_000} minutos; compruébalo con «gh run list --workflow=${WORKFLOW} --limit 5»`,
      };
    }
    await new Promise((resolver) => setTimeout(resolver, intervalo));
  }
}

async function main() {
  // Fase 0: sin dependencias, hook, credencial o navegador no hay despliegue
  // posible. Lo que se puede arreglar solo se arregla aquí; lo que no, para.
  const preparacion = preparar({ log });
  if (!preparacion.ok) return 1;
  log("");
  const contexto = { estado: {} };
  for (const nombre of PASOS_DESPLEGAR) {
    const ejecutar = EJECUTORES[nombre];
    if (!ejecutar) throw new Error(`paso desconocido en PASOS_DESPLEGAR: ${nombre}`);
    const resultado = await ejecutar(contexto);
    if (resultado && typeof resultado.codigo === "number") return resultado.codigo;
  }
  return 0;
}

function comprobarRamaActual() {
  log("desplegar · 2/8 comprobar la rama");
  const rama = shaDe(["rev-parse", "--abbrev-ref", "HEAD"]);
  const comprobacion = comprobarRama(rama);
  if (!comprobacion.ok) {
    log(comprobacion.mensaje);
    return { codigo: 1 };
  }
  return undefined;
}

/**
 * Primer paso: borra las filas de prueba que dejó una corrida anterior (la de
 * ayer, que se cortó). Si falla, se avisa y se sigue: no puede impedir el
 * despliegue.
 */
function limpiarSobras() {
  log("desplegar · 1/8 limpiar las filas de prueba de corridas anteriores");
  const limpieza = npmCapturado(["run", "smoke:limpiar"]);
  if (limpieza.status !== 0) {
    log(`desplegar · aviso: la limpieza terminó con código ${limpieza.status}; se sigue con el despliegue`);
  }
  return undefined;
}

function probarBuildNuevo() {
  log("");
  log("desplegar · 3/8 smoke del build nuevo (local)");
  const build = npm(["run", "smoke:build"]);
  if (build.status !== 0) {
    log("");
    log("desplegar · ROJO: el smoke del build no está en verde. No se escribe la marca y no se sube nada.");
    return { codigo: 1 };
  }
  return undefined;
}

function marcarCommit(contexto) {
  log("");
  log("desplegar · 4/8 marcar el commit probado");
  const commit = shaDe(["rev-parse", "HEAD"]);
  const tree = shaDe(["rev-parse", "HEAD^{tree}"]);
  if (!commit || !tree) {
    log("desplegar · ROJO: no se pudo leer HEAD (¿repositorio git roto?).");
    return { codigo: 1 };
  }
  const directorioGit = shaDe(["rev-parse", "--absolute-git-dir"]);
  const ruta = rutaMarca(directorioGit || path.join(RAIZ, ".git"));
  escribirMarca(ruta, { commit, tree, verde: true, hora: Date.now(), origen: ORIGEN_DESPLEGAR });
  log(`desplegar · marca escrita en ${path.relative(RAIZ, ruta)} para ${commit.slice(0, 7)} (árbol ${tree.slice(0, 7)})`);
  contexto.estado.commit = commit;
  contexto.estado.ruta = ruta;
  return undefined;
}

function subir() {
  log("");
  log("desplegar · 5/8 git push (sin --force)");
  const push = spawnSync("git", ["push"], { cwd: RAIZ, encoding: "utf8" });
  const salidaPush = `${push.stdout ?? ""}${push.stderr ?? ""}`;
  if (salidaPush.trim()) process.stdout.write(salidaPush.endsWith("\n") ? salidaPush : `${salidaPush}\n`);
  if (push.status !== 0) {
    log("");
    log("desplegar · ROJO: «git push» falló. No se comprueba nada más.");
    return { codigo: 1 };
  }
  return undefined;
}

async function esperarDespliegue(contexto) {
  log("");
  log(`desplegar · 6/8 esperar al despliegue de GitHub (${WORKFLOW})`);
  const buscado = await esperarRun(contexto.estado.commit);
  if (buscado.error) {
    log(`desplegar · ROJO: ${buscado.error}`);
    return { codigo: 1 };
  }
  const { run } = buscado;
  log(`desplegar · run ${run.databaseId} (estado ${run.status}, conclusión ${run.conclusion ?? "—"}): esperando…`);
  const vigilado = spawnSync("gh", ["run", "watch", String(run.databaseId), "--exit-status", "--interval", "20"], {
    cwd: RAIZ,
    stdio: "inherit",
    timeout: LIMITE_DESPLIEGUE_MS,
  });
  if (vigilado.error) {
    const motivo = String(vigilado.error.message ?? vigilado.error);
    const porTiempo = vigilado.error.code === "ETIMEDOUT" || motivo.toLowerCase().includes("timed out");
    log(
      porTiempo
        ? `desplegar · ROJO: el despliegue no terminó en ${LIMITE_DESPLIEGUE_MS / 60_000} minutos. Revisa «gh run view ${run.databaseId}».`
        : `desplegar · ROJO: no se pudo vigilar el run: ${motivo}`,
    );
    return { codigo: 1 };
  }
  if (vigilado.status !== 0) {
    log(`desplegar · ROJO: el despliegue terminó mal. Revisa «gh run view ${run.databaseId} --log-failed».`);
    return { codigo: 1 };
  }
  log("desplegar · el despliegue terminó en verde");
  contexto.estado.run = run;
  return undefined;
}

function probarProduccion(contexto) {
  log("");
  // Si el cambio no toca ninguna landing, el sitio no cambió: probar producción
  // no verifica nada nuevo y cuesta minutos y decenas de correos de prueba.
  const alcance = alcanceProbado();
  const sinLandings = alcance !== null && alcance.length === 0;
  contexto.estado.proboProduccion = false;
  if (sinLandings) {
    log("desplegar · 7/8 smoke en producción: omitido");
    log("  el cambio no afecta a ninguna landing, así que el sitio no cambió");
    return undefined;
  }
  log("desplegar · 7/8 smoke en producción (con --opcionales)");
  const produccion = npm(["run", "smoke", "--", "--opcionales"]);
  if (produccion.status !== 0) {
    log("");
    log("desplegar · ROJO: el smoke en producción no está en verde. Producción ya sirve este commit.");
    return { codigo: 1 };
  }
  contexto.estado.proboProduccion = true;
  return undefined;
}

function limpiarAlFinal(contexto) {
  log("");
  log("desplegar · 8/8 limpiar las filas de prueba");
  const limpieza = npmCapturado(["run", "smoke:limpiar"]);
  contexto.estado.filas = filasLimpiadas(limpieza.texto);
  if (limpieza.status !== 0) {
    log("");
    log("desplegar · ROJO: la limpieza de filas de prueba falló; revisa las filas «SMOKE» a mano.");
    return { codigo: 1 };
  }
  return undefined;
}

function resumen(contexto) {
  const { commit, ruta, run, proboProduccion, filas } = contexto.estado;
  log("");
  log("desplegar · resumen");
  log(`  · antes:  smoke:build en verde para ${commit.slice(0, 7)} (marca escrita en ${path.relative(RAIZ, ruta)})`);
  log(`  · subido: ${commit.slice(0, 7)} a main · run ${run.databaseId} de ${WORKFLOW} en verde`);
  log(
    proboProduccion
      ? "  · después: smoke en producción (con --opcionales) en verde"
      : "  · después: omitido (el cambio no toca ninguna landing)",
  );
  log(`  · filas de prueba limpiadas: ${filas === null ? "no se pudo leer el número (revisa la salida de arriba)" : filas}`);
  return { codigo: 0 };
}

/**
 * Qué hace cada paso de `PASOS_DESPLEGAR` (el orden vive en `limpiar-plan.mjs`,
 * y `limpiar` es el primero: las sobras de una corrida que se cortó ayer las
 * limpia la de hoy, sin depender de que ninguna termine bien).
 */
const EJECUTORES = {
  limpiar: limpiarSobras,
  "comprobar-rama": comprobarRamaActual,
  "smoke-build": probarBuildNuevo,
  marcar: marcarCommit,
  push: subir,
  "esperar-despliegue": esperarDespliegue,
  "smoke-produccion": probarProduccion,
  "limpiar-final": limpiarAlFinal,
  resumen,
};

const ejecutadoDirectamente =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (ejecutadoDirectamente) {
  main()
    .then((codigo) => process.exit(codigo))
    .catch((error) => {
      console.error(`desplegar · ROJO: ${error?.stack ?? error}`);
      process.exit(1);
    });
}
