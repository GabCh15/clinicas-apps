#!/usr/bin/env node
/**
 * `npm run hooks` — instala los hooks versionados de `scripts/git-hooks/` en
 * `.git/hooks/`.
 *
 * Los hooks no se versionan (`.git/` no está en el repo), así que cada clon
 * necesita este comando una vez. Hoy instala uno:
 *
 *   scripts/git-hooks/pre-push  ->  .git/hooks/pre-push
 *
 * El fichero instalado es el shim de `/bin/sh` (idéntico al versionado); la
 * lógica vive en `scripts/git-hooks/pre-push.mjs`. En Windows no hay bit de
 * ejecución: Git para Windows ejecuta los hooks igualmente porque los lanza con
 * su propio `sh`, así que el `chmod` es para los sistemas que sí lo necesitan.
 *
 * Si `core.hooksPath` apunta a otro sitio, git ignora `.git/hooks/` y el hook no
 * se ejecutaría: el script lo dice y termina en rojo en vez de fingir que lo ha
 * instalado.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const RAIZ = process.cwd();
const ORIGEN = path.join(RAIZ, "scripts", "git-hooks");

function git(args) {
  return spawnSync("git", args, { cwd: RAIZ, encoding: "utf8" });
}

function main() {
  const directorio = git(["rev-parse", "--absolute-git-dir"]);
  if (directorio.status !== 0 || !directorio.stdout.trim()) {
    console.error("hooks: no es un repositorio git: no hay .git/hooks donde instalar.");
    return 1;
  }
  const destino = path.join(directorio.stdout.trim(), "hooks");

  const hooksPath = git(["config", "--get", "core.hooksPath"]);
  if (hooksPath.status === 0 && hooksPath.stdout.trim()) {
    console.error(`hooks: core.hooksPath apunta a «${hooksPath.stdout.trim()}»: git ignora .git/hooks y el hook no se ejecutaría.`);
    console.error("hooks: quita esa configuración (git config --unset core.hooksPath) y repite npm run hooks.");
    return 1;
  }

  if (!fs.existsSync(ORIGEN)) {
    console.error(`hooks: falta ${path.relative(RAIZ, ORIGEN)}.`);
    return 1;
  }

  // Sólo los ficheros sin extensión son hooks; los `.mjs` son el módulo que
  // ejecutan y no se copian.
  const hooks = fs.readdirSync(ORIGEN).filter((nombre) => !nombre.includes("."));
  if (hooks.length === 0) {
    console.error("hooks: no hay ningún hook que instalar en scripts/git-hooks/.");
    return 1;
  }

  fs.mkdirSync(destino, { recursive: true });
  for (const nombre of hooks) {
    const origen = path.join(ORIGEN, nombre);
    const instalado = path.join(destino, nombre);
    fs.copyFileSync(origen, instalado);
    try {
      fs.chmodSync(instalado, 0o755);
    } catch {
      // En Windows no hay bit de ejecución; Git para Windows ejecuta los hooks igual.
    }
    console.log(`hooks · ${nombre}: instalado en ${path.relative(RAIZ, instalado)}`);
  }

  console.log(`hooks · ${hooks.length} hook(s) instalado(s). A main sólo se sube con «npm run desplegar».`);
  console.log("hooks · en Windows, git ejecuta el hook con su propio sh; si algo no encaja, compruébalo con «git push --dry-run».");
  return 0;
}

process.exit(main());
