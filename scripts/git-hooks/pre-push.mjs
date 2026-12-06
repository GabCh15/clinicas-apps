#!/usr/bin/env node
/**
 * Hook `pre-push`: a `main` sólo se sube lo que acaba de pasar el smoke.
 *
 * Git llama a este hook antes de cada push y le pasa por stdin una línea por
 * ref:
 *
 *   <ref local> <sha local> <ref remoto> <sha remoto>
 *
 * Regla:
 *   - si el push no toca `refs/heads/main`, se deja pasar (las ramas son libres);
 *   - si toca `refs/heads/main`, sólo pasa si `.git/smoke-ok` prueba HEAD:
 *     mismo commit, mismo árbol, `verde: true` y menos de 30 minutos de edad.
 *
 * Lo escribe `npm run desplegar` justo después de `smoke:build` en verde. Una
 * marca se puede escribir a mano; eso es una decisión consciente de quien la
 * escribe, no un atajo del flujo normal.
 *
 * La única forma de saltárselo es `git push --no-verify`.
 *
 * El fichero versionado es este módulo; `scripts/git-hooks/pre-push` es el shim
 * de `/bin/sh` que instala `npm run hooks` en `.git/hooks/pre-push`.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { INSTRUCCION_BLOQUEO, leerMarca, revisarMarca, rutaMarca } from "../lib/marca-smoke.mjs";

/** La instrucción que se repite, idéntica, en todo bloqueo. */
export const INSTRUCCION = INSTRUCCION_BLOQUEO;

/** La rama cuyo push despliega. */
export const RAMA_DESPLEGADA = "refs/heads/main";

/**
 * Parsea el stdin del hook. Ignora líneas vacías o incompletas: git no las
 * manda, pero un shim mal invocado no debe romper el push por un parseo.
 */
export function parsearRefs(texto) {
  const refs = [];
  for (const linea of String(texto ?? "").split(/\r?\n/)) {
    const campos = linea.trim().split(/\s+/).filter(Boolean);
    if (campos.length < 4) continue;
    refs.push({ local: campos[0], localSha: campos[1], remoto: campos[2], remotoSha: campos[3] });
  }
  return refs;
}

/**
 * Decide el push. `marca` es el contenido de `.git/smoke-ok` (o `null`).
 * Devuelve `{ permitir, motivo, mensaje }`; `mensaje` es una sola línea con la
 * causa y la instrucción, y es lo que se imprime al bloquear.
 */
export function evaluarPush({ refs, commit, tree, marca, ahora = Date.now() }) {
  const pusheaMain = (refs ?? []).some((ref) => ref.remoto === RAMA_DESPLEGADA);
  if (!pusheaMain) return { permitir: true, motivo: "", mensaje: "" };

  const revision = revisarMarca({ marca, commit, tree, ahora });
  if (revision.valida) return { permitir: true, motivo: "", mensaje: "" };

  return {
    permitir: false,
    motivo: revision.motivo,
    mensaje: `pre-push: ${revision.motivo}. ${INSTRUCCION}`,
  };
}

function git(args) {
  const salida = spawnSync("git", args, { encoding: "utf8" });
  return salida.status === 0 ? String(salida.stdout ?? "").trim() : "";
}

/** stdin tal cual lo manda git. En una terminal no hay refs que leer. */
function leerStdin() {
  if (process.stdin.isTTY) return "";
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function main() {
  const refs = parsearRefs(leerStdin());
  const directorioGit = git(["rev-parse", "--absolute-git-dir"]);
  if (!directorioGit) {
    // Sin repositorio no hay nada que comprobar y no se puede decidir: deja pasar.
    return 0;
  }
  const commit = git(["rev-parse", "HEAD"]);
  const tree = git(["rev-parse", "HEAD^{tree}"]);
  const marca = leerMarca(rutaMarca(directorioGit));

  const decision = evaluarPush({ refs, commit, tree, marca });
  if (decision.permitir) return 0;

  console.error(decision.mensaje);
  return 1;
}

const ejecutadoDirectamente =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (ejecutadoDirectamente) {
  process.exitCode = main();
}
