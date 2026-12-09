import { afterAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * T2 · El primer despliegue de una clínica nueva no es un build corrupto.
 *
 * El caso que rompía: `remote_preflight_script` exigía
 * `dist/server/entry.mjs` y abortaba. En una clínica recién dada de alta ese
 * `dist` todavía no existe (lo crea justamente el primer despliegue), así que
 * el alta quedaba en rojo antes de subir nada. Lo que sí tiene que seguir
 * siendo error: que falte la unidad `clinica-<slug>.service`, el directorio
 * `/srv/clinicas/<slug>`, sudo, rsync o node.
 *
 * El otro lado es la reversión: con `Restart=always`, un `dist` que no existe
 * no es «reversión»; `restore()` tiene que retirar el build nuevo y no dejar un
 * `dist.prev` inexistente como si hubiera vuelto a algo.
 *
 * Los tests ejecutan el texto real que el script manda al servidor por stdin,
 * con `systemctl`, `sudo`, `id`, `install` y demás de mentira: no hay red ni
 * servidor, y todo el estado vive en un directorio temporal.
 */
const ROOT = process.cwd();
const SCRIPT_REL = "scripts/deploy-vps.sh";
const SCRIPT_POSIX = join(ROOT, SCRIPT_REL).replace(/\\/g, "/");

const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

const posix = (p: string) => p.replace(/\\/g, "/");

/**
 * Ruta POSIX de MSYS (`/c/Users/...`) para el PATH: un `C:/...` como entrada de
 * PATH no lo resuelve bash de Git para Windows. Sólo se usa para directorios
 * que bash tiene que buscar; los argumentos sí aceptan `C:/...`.
 */
const pathEntry = (p: string) => {
  const s = posix(p);
  const m = /^([A-Za-z]):\/(.*)$/.exec(s);
  return m ? `/${m[1].toLowerCase()}/${m[2]}` : s;
};

function remotePreflightScript(): string {
  return execFileSync("bash", ["-c", `source '${SCRIPT_POSIX}'; remote_preflight_script`], {
    encoding: "utf8",
  });
}

function remoteDeployScript(): string {
  return execFileSync("bash", ["-c", `source '${SCRIPT_POSIX}'; remote_deploy_script`], {
    encoding: "utf8",
  });
}

function extractFunction(source: string, name: string): string {
  const match = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(source);
  expect(match, `${name}() debe existir en el script remoto`).not.toBeNull();
  return match![0];
}

function writeTool(bin: string, name: string, body: string): void {
  const file = join(bin, name);
  writeFileSync(file, body);
  // En Linux/CI el PATH falso tiene que poder ejecutarlos (en Windows el bit
  // no hace falta, pero tampoco estorba).
  chmodSync(file, 0o755);
}

interface PreflightOptions {
  /** Slugs que existen como /srv/clinicas/<slug>. */
  dirs: string[];
  /** Slugs que se pasan al preflight (por defecto, los que existen). */
  targets?: string[];
  /** Slugs con un build sano (dist/server/entry.mjs). */
  builds?: string[];
  /** Slugs con dist/ pero sin server/entry.mjs (build corrupto). */
  corrupt?: string[];
  missingUnit?: string;
  /** Herramientas disponibles en el PATH falso (por defecto todas). */
  tools?: Array<"node" | "rsync" | "sudo">;
}

interface PreflightRun {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runPreflight(opts: PreflightOptions): PreflightRun {
  const dir = mkdtempSync(join(tmpdir(), "deploy-vps-preflight-"));
  scratch.push(dir);
  const root = join(dir, "srv");
  mkdirSync(root, { recursive: true });
  for (const slug of opts.dirs) {
    mkdirSync(join(root, slug), { recursive: true });
    if (opts.builds?.includes(slug)) {
      mkdirSync(join(root, slug, "dist", "server"), { recursive: true });
      writeFileSync(join(root, slug, "dist", "server", "entry.mjs"), "// build\n");
    }
    if (opts.corrupt?.includes(slug)) {
      mkdirSync(join(root, slug, "dist"), { recursive: true });
    }
  }

  const bin = join(dir, "bin");
  mkdirSync(bin);
  const tools = opts.tools ?? ["node", "rsync", "sudo"];
  if (tools.includes("node")) writeTool(bin, "node", "#!/bin/sh\nprintf 'v22.0.0\\n'\n");
  if (tools.includes("rsync")) writeTool(bin, "rsync", "#!/bin/sh\nexit 0\n");
  if (tools.includes("sudo")) {
    // `sudo -n true` tiene que salir 0; `install -d` y `cat` del preflight se
    // dan por buenos (el PATH falso es mínimo y no tiene esos binarios).
    writeTool(
      bin,
      "sudo",
      '#!/bin/sh\nif [ "$1" = "-n" ]; then\n  if [ "$2" = "true" ]; then exit 0; fi\n  shift\nfi\nif [ "$1" = "install" ] || [ "$1" = "cat" ]; then exit 0; fi\nexec "$@"\n',
    );
  }
  writeTool(
    bin,
    "id",
    '#!/bin/sh\nif [ "$1" = "-u" ]; then echo 1000; exit 0; fi\nif [ "$1" = "-gn" ]; then echo runner; exit 0; fi\necho runner\n',
  );
  writeTool(
    bin,
    "systemctl",
    '#!/bin/sh\nif [ "$1" = "cat" ]; then\n  if [ -n "${MISSING_UNIT:-}" ] && [ "$2" = "$MISSING_UNIT" ]; then exit 1; fi\n  exit 0\nfi\nexit 0\n',
  );

  const scriptPath = join(dir, "preflight.sh");
  writeFileSync(scriptPath, remotePreflightScript());
  const staging = join(dir, "staging");
  const wrapper = [
    'bash_bin="$(command -v bash)"',
    `export PATH='${pathEntry(bin)}'`,
    `exec "$bash_bin" '${posix(scriptPath)}' "$@"`,
  ].join("\n");
  const res = spawnSync(
    "bash",
    ["-c", wrapper, "_", root, staging, ...(opts.targets ?? opts.dirs)],
    {
      encoding: "utf8",
      env: { ...process.env, USER: "runner", MISSING_UNIT: opts.missingUnit ?? "" },
    },
  );
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

describe("preflight: primer despliegue sin dist no aborta, build corrupto se informa aparte", () => {
  it("clínica nueva sin dist/server/entry.mjs: preflight en verde y aviso de primer despliegue", () => {
    const run = runPreflight({ dirs: ["lahera-dental"] });
    expect(run.stderr).not.toContain("ERROR");
    expect(run.stderr).toContain("lahera-dental");
    expect(run.stderr).toContain("sin build actual");
    expect(run.stderr).toContain("primer despliegue");
    expect(run.stdout).toContain("lahera-dental\t");
    expect(run.status).toBe(0);
  });

  it("dist/ existe pero sin server/entry.mjs: tampoco aborta y NO se llama primer despliegue", () => {
    const run = runPreflight({ dirs: ["kp-dental"], corrupt: ["kp-dental"] });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain("incompleto");
    expect(run.stderr).not.toContain("primer despliegue");
    expect(run.stderr).not.toContain("ERROR");
  });

  it("con build sano no hay ningún aviso", () => {
    const run = runPreflight({ dirs: ["goi"], builds: ["goi"] });
    expect(run.status).toBe(0);
    // El bash de MSYS en Windows avisa que no existe /tmp y ensucia stderr;
    // en el runner Linux no aparece. Se filtra sólo esa línea conocida para no
    // volver el test dependiente de la máquina que lo corre.
    const avisos = run.stderr
      .split("\n")
      .filter((l) => l.trim() !== "" && !/could not find \/tmp/.test(l));
    expect(avisos).toEqual([]);
  });

  it("PRESERVE: si falta la unidad clinica-<slug>.service sigue siendo error", () => {
    const run = runPreflight({
      dirs: ["goi"],
      builds: ["goi"],
      missingUnit: "clinica-goi.service",
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("no existe clinica-goi.service");
  });

  it("PRESERVE: si no existe /srv/clinicas/<slug> sigue siendo error", () => {
    const run = runPreflight({ dirs: [], targets: ["goi"] });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("no existe");
  });

  it("PRESERVE: sin sudo sin contraseña sigue siendo error", () => {
    const run = runPreflight({ dirs: ["goi"], builds: ["goi"], tools: ["node", "rsync"] });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("sudo");
  });

  it("PRESERVE: sin rsync en el servidor sigue siendo error", () => {
    const run = runPreflight({ dirs: ["goi"], builds: ["goi"], tools: ["node", "sudo"] });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("rsync");
  });

  it("PRESERVE: sin node en el servidor sigue siendo error", () => {
    const run = runPreflight({ dirs: ["goi"], builds: ["goi"], tools: ["rsync", "sudo"] });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("node");
  });
});

interface RestoreOptions {
  /** Contenido del build recién puesto en dist/ (null = no hay dist). */
  dist: string | null;
  /** Contenido del build anterior en dist.prev/ (null = primer despliegue). */
  distPrev: string | null;
  nodeModulesPrev?: boolean;
}

interface RestoreRun {
  status: number | null;
  log: string;
  dir: string;
}

function runRestore(opts: RestoreOptions): RestoreRun {
  const base = mkdtempSync(join(tmpdir(), "deploy-vps-restore-"));
  scratch.push(base);
  const dir = join(base, "kp-dental");
  mkdirSync(dir, { recursive: true });
  const writeBuild = (target: string, content: string) => {
    mkdirSync(join(target, "server"), { recursive: true });
    writeFileSync(join(target, "server", "entry.mjs"), content);
  };
  if (opts.dist !== null) writeBuild(join(dir, "dist"), opts.dist);
  if (opts.distPrev !== null) writeBuild(join(dir, "dist.prev"), opts.distPrev);
  if (opts.nodeModulesPrev) {
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    mkdirSync(join(dir, "node_modules.prev"), { recursive: true });
    writeFileSync(join(dir, "node_modules.prev", "marca"), "anterior\n");
  }

  const harnessPath = join(base, "harness.sh");
  writeFileSync(
    harnessPath,
    [
      "set -euo pipefail",
      'slug="kp-dental"',
      'unit="clinica-kp-dental"',
      `dir='${posix(dir)}'`,
      `need_deps="${opts.nodeModulesPrev ? "1" : "0"}"`,
      'sudo() { "$@"; }',
      "systemctl() { return 0; }",
      extractFunction(remoteDeployScript(), "restore"),
      "restore",
      "",
    ].join("\n"),
  );
  const res = spawnSync("bash", [posix(harnessPath)], { encoding: "utf8" });
  return { status: res.status, log: res.stderr ?? "", dir };
}

describe("restore(): la reversión tolera un primer despliegue sin dist previo", () => {
  it("primer despliegue: retira el dist nuevo y no deja dist.prev ni dist.bad", () => {
    const run = runRestore({ dist: "nuevo\n", distPrev: null });
    expect(run.status).toBe(0);
    expect(existsSync(join(run.dir, "dist"))).toBe(false);
    expect(existsSync(join(run.dir, "dist.prev"))).toBe(false);
    expect(existsSync(join(run.dir, "dist.bad"))).toBe(false);
    expect(run.log).toContain("no había build anterior");
  });

  it("con build anterior: vuelve al dist.prev completo y limpia los restos", () => {
    const run = runRestore({ dist: "nuevo\n", distPrev: "anterior\n" });
    expect(run.status).toBe(0);
    expect(readFileSync(join(run.dir, "dist", "server", "entry.mjs"), "utf8")).toBe("anterior\n");
    expect(existsSync(join(run.dir, "dist.prev"))).toBe(false);
    expect(existsSync(join(run.dir, "dist.bad"))).toBe(false);
  });

  it("con dependencias previas: también vuelve node_modules", () => {
    const run = runRestore({ dist: "nuevo\n", distPrev: "anterior\n", nodeModulesPrev: true });
    expect(run.status).toBe(0);
    expect(readFileSync(join(run.dir, "node_modules", "marca"), "utf8")).toBe("anterior\n");
    expect(existsSync(join(run.dir, "node_modules.prev"))).toBe(false);
    expect(existsSync(join(run.dir, "node_modules.bad"))).toBe(false);
  });
});

describe("el script remoto no vuelve a tratar el primer despliegue como build corrupto", () => {
  it("el preflight no aborta por falta de dist/server/entry.mjs", () => {
    const preflight = remotePreflightScript();
    expect(preflight).not.toMatch(/\[ -f "\$root\/\$slug\/dist\/server\/entry\.mjs" \] \|\|/);
    expect(preflight).toContain("primer despliegue");
    expect(preflight).toContain("incompleto");
    // Las precondiciones que sí importan siguen ahí.
    expect(preflight).toContain("clinica-$slug.service");
    expect(preflight).toContain("no existe $root/$slug");
  });

  it("el swap aparta el dist anterior sólo si existe y deja constancia de si lo había", () => {
    const deploy = remoteDeployScript();
    expect(deploy).toContain('previo=0');
    expect(deploy).toMatch(/if \[ -d "\$dir\/dist" \]; then sudo mv "\$dir\/dist" "\$dir\/dist\.prev"; previo=1; fi/);
    expect(deploy).toContain('sudo rm -rf "$dir/dist.prev"');
  });

  it("el fallo del primer despliegue se reporta como tal, no como «revertido»", () => {
    const deploy = remoteDeployScript();
    expect(deploy).toContain("primer despliegue de $slug");
    expect(deploy).toMatch(/if \[ "\$previo" = "1" \]; then[\s\S]*?revirtiendo al build anterior/);
  });
});

interface PoolRun {
  status: number | null;
  /** Clínicas que llegaron a ejecutarse, en el orden en que empezaron. */
  ejecutadas: string[];
  /** Código de salida anotado por trabajo (`<fase>-<clínica>.rc`). */
  codigos: Record<string, string>;
  /** Máximo de trabajos vistos a la vez. */
  maximo: number;
  log: string;
}

/**
 * Ejecuta el `run_pool` real del script con un trabajo de mentira. Cada trabajo
 * anota cuándo entra y cuándo sale (y opcionalmente duerme), así el test puede
 * ver tanto el reparto como el techo de concurrencia. El trabajo `falla` sale
 * con código 1. No hay red, ni servidor, ni builds: sólo el planificador.
 */
function runPool(opts: {
  limite: number;
  clinicas: string[];
  falla?: string;
  /** Pausa real de cada trabajo, en segundos (por defecto ninguna). */
  dormir?: number;
}): PoolRun {
  const base = mkdtempSync(join(tmpdir(), "deploy-vps-pool-"));
  scratch.push(base);
  const logs = join(base, "logs");
  mkdirSync(logs, { recursive: true });
  const marcas = join(base, "marcas.txt");
  writeFileSync(marcas, "");
  const harnessPath = join(base, "harness.sh");
  writeFileSync(
    harnessPath,
    [
      "set -euo pipefail",
      `source '${SCRIPT_POSIX}'`,
      `LOG_DIR='${posix(logs)}'`,
      `MARCAS='${posix(marcas)}'`,
      `FAILA='${opts.falla ?? ""}'`,
      `DORMIR='${opts.dormir ?? 0}'`,
      "trabajo() {",
      '  printf "entra:%s\\n" "$1" >> "$MARCAS"',
      '  if [ "$DORMIR" != "0" ]; then sleep "$DORMIR"; fi',
      '  printf "sale:%s\\n" "$1" >> "$MARCAS"',
      '  printf "hecho %s\\n" "$1"',
      '  if [ -n "$FAILA" ] && [ "$1" = "$FAILA" ]; then return 1; fi',
      "  return 0",
      "}",
      `run_pool ${opts.limite} build trabajo ${opts.clinicas.join(" ")}`,
      '',
    ].join("\n"),
  );
  const res = spawnSync("bash", [posix(harnessPath)], { encoding: "utf8" });

  const eventos = readFileSync(marcas, "utf8")
    .split("\n")
    .filter((l) => l !== "");
  let vivos = 0;
  let maximo = 0;
  for (const evento of eventos) {
    if (evento.startsWith("entra:")) vivos++;
    else vivos--;
    maximo = Math.max(maximo, vivos);
  }

  const codigos: Record<string, string> = {};
  for (const slug of opts.clinicas) {
    const rc = join(logs, `build-${slug}.rc`);
    if (existsSync(rc)) codigos[slug] = readFileSync(rc, "utf8").trim();
  }

  return {
    status: res.status,
    ejecutadas: eventos.filter((e) => e.startsWith("entra:")).map((e) => e.slice("entra:".length)),
    codigos,
    maximo,
    log: `${res.stdout ?? ""}${res.stderr ?? ""}`,
  };
}

describe("run_pool(): paralelo con techo, sin fail-fast", () => {
  it("un fallo no corta a las demás: todas se ejecutan y el run no se aborta", () => {
    const run = runPool({
      limite: 3,
      clinicas: ["goi", "trinidad-fonolla", "kp-dental", "lahera-dental", "sanchez-arranz"],
      falla: "trinidad-fonolla",
    });
    expect(run.status).toBe(0);
    // trinidad-fonolla falla y las otras cuatro siguen: la lista es completa.
    expect([...run.ejecutadas].sort()).toEqual(
      ["goi", "kp-dental", "lahera-dental", "sanchez-arranz", "trinidad-fonolla"].sort(),
    );
    expect(run.codigos["trinidad-fonolla"]).toBe("1");
    for (const slug of ["goi", "kp-dental", "lahera-dental", "sanchez-arranz"]) {
      expect(run.codigos[slug], `${slug} no debía fallar`).toBe("0");
    }
  });

  it("nunca corre más trabajos a la vez que el techo pedido", () => {
    const run = runPool({
      limite: 3,
      clinicas: ["goi", "sanchez-arranz", "dentalara", "doctor-touron", "trinidad-fonolla", "barbara-lizaur"],
      dormir: 0.1,
    });
    expect(run.ejecutadas).toHaveLength(6);
    expect(run.maximo).toBeLessThanOrEqual(3);
    expect(run.maximo).toBeGreaterThan(1);
  });

  it("con techo 1 el orden es el de siempre (serie), como el despliegue de antes", () => {
    const clinicas = ["goi", "trinidad-fonolla", "kp-dental"];
    const run = runPool({ limite: 1, clinicas, dormir: 0.05 });
    expect(run.ejecutadas).toEqual(clinicas);
    expect(run.maximo).toBe(1);
  });

  it("los techos del script son 4 builds y 3 despliegues, y se pueden bajar por entorno", () => {
    const script = readFileSync(join(ROOT, SCRIPT_REL), "utf8");
    // Los builds van en serie por defecto: compilar es CPU y el runner tiene 2
    // vCPU (medido: 57,9 s en serie contra 74,2 s con dos y 81,8 s con cuatro).
    expect(script).toContain('BUILD_JOBS="${BUILD_JOBS:-1}"');
    expect(script).not.toContain('nproc');
    expect(script).toContain('DEPLOY_JOBS="${DEPLOY_JOBS:-3}"');
    expect(script).toMatch(/run_pool "\$BUILD_JOBS" build build_one/);
    expect(script).toMatch(/run_pool "\$DEPLOY_JOBS" deploy deploy_one/);
    // Cada build escribe su propio `dist`: dos a la vez no pueden compartir ./dist.
    expect(script).toMatch(/astro" build --outDir "\$out"/);
  });

  it("una sola conexión SSH por clínica: rsync y deploy por la misma maestra", () => {
    const script = readFileSync(join(ROOT, SCRIPT_REL), "utf8");
    expect(script).toContain("ControlMaster=auto");
    expect(script).toContain('ControlPath="$SOCK_DIR/master"');
    expect(script).toContain("ControlPersist=120");
    // El rsync del `dist` y el script de deploy usan SSH_OPTS (misma maestra).
    expect(script).toContain('-e "ssh ${SSH_OPTS[*]}"');
    const deployOne = extractFunction(script, "deploy_one");
    expect(deployOne).toContain('${SSH_OPTS[*]}');
    expect(deployOne).toContain("ssh_run bash -s");
  });
});
