import { afterAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * B3 · Un solo build para las seis clínicas (specs S1, S2 y S5).
 *
 * El caso que cambia: el despliegue compilaba nueve veces el mismo código
 * cambiando `CLINIC`. Ahora se compila UNA vez y ese artefacto se reparte a cada
 * clínica como su propio `dist`: el rsync, el swap atómico, el `dist.prev`, el
 * reinicio y la sonda siguen siendo por clínica, así que el aislamiento y la
 * reversión no cambian.
 *
 * Lo que NO puede pasar (L3/L6): que el build compartido lleve `CLINIC` en el
 * entorno. Vite la inyecta en `import.meta.env` y ese valor queda horneado: con
 * un `dist` compartido, las otras cinco clínicas servirían el HTML, el píxel y el
 * WhatsApp de esa. Por eso el build va con `env -u CLINIC`, y el test lo
 * comprueba con un `astro` de mentira que SÍ tiene `CLINIC` en su entorno: si el
 * script no la quita, el registro de la invocación la muestra.
 *
 * Los tests ejecutan las funciones reales del script (`build_shared`,
 * `build_one` por `run_pool` y `deploy_one`) con un `astro`, un `rsync` y un
 * `ssh` de mentira: no hay red, ni servidor, ni builds de verdad, y todo el
 * estado vive en un directorio temporal.
 */
const ROOT = process.cwd();
const SCRIPT_REL = "scripts/deploy-vps.sh";
const SCRIPT_POSIX = join(ROOT, SCRIPT_REL).replace(/\\/g, "/");
const SCRIPT = readFileSync(join(ROOT, SCRIPT_REL), "utf8");

const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

const posix = (p: string) => p.replace(/\\/g, "/");

/**
 * Ruta POSIX de MSYS (`/c/Users/…`) para el PATH: un `C:/…` como entrada de
 * PATH no lo resuelve bash de Git para Windows. Sólo para directorios que bash
 * tiene que buscar; los argumentos sí aceptan `C:/…`.
 */
const pathEntry = (p: string) => {
  const s = posix(p);
  const m = /^([A-Za-z]):\/(.*)$/.exec(s);
  return m ? `/${m[1].toLowerCase()}/${m[2]}` : s;
};

/**
 * La lista `CLINICS=(…)` del propio script, no una copia: si mañana entra o
 * sale una clínica, el test la sigue sin tocarse.
 */
const CLINICS = (() => {
  const match = /^CLINICS=\(([^)]*)\)/m.exec(SCRIPT);
  expect(match, "el script debe declarar CLINICS=(…)").not.toBeNull();
  const slugs = match![1].split(/\s+/).filter(Boolean);
  expect(slugs).toContain("jane-doe");
  return slugs;
})();

function extractFunction(source: string, name: string): string {
  const match = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, "m").exec(source);
  expect(match, `${name}() debe existir en ${SCRIPT_REL}`).not.toBeNull();
  return match![0];
}

function writeTool(bin: string, name: string, body: string): void {
  const file = join(bin, name);
  writeFileSync(file, body);
  chmodSync(file, 0o755);
}

/**
 * `astro` de mentira: anota en cada invocación qué `CLINIC`, `DEPLOY_TARGET` y
 * `SHARED_BUILD` ve, y escribe un `dist` mínimo en su `--outDir` para que el
 * resto del flujo (reparto, rsync) tenga algo real que mover.
 */
function writeFakeAstro(repoFake: string): void {
  const bin = join(repoFake, "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  writeTool(
    bin,
    "astro",
    [
      "#!/usr/bin/env bash",
      "printf 'inv|clinic=%s|deploy_target=%s|shared_build=%s|args=%s\\n' \\",
      '  "${CLINIC-<ausente>}" "${DEPLOY_TARGET-}" "${SHARED_BUILD-<ausente>}" "$*" >> "$INVOCACIONES"',
      'if [ "${FALLA:-0}" = "1" ]; then echo "build roto" >&2; exit 1; fi',
      'out=""',
      'while [ "$#" -gt 0 ]; do',
      '  if [ "$1" = "--outDir" ]; then out="$2"; shift 2; continue; fi',
      "  shift",
      "done",
      '[ -n "$out" ] || { echo "falta --outDir" >&2; exit 3; }',
      'mkdir -p "$out/dist/server" "$out/dist/client"',
      'printf "build\\n" > "$out/dist/server/entry.mjs"',
      'printf "asset\\n" > "$out/dist/client/app.js"',
      "",
    ].join("\n"),
  );
}

interface BuildRun {
  status: number | null;
  /** Una entrada por invocación de `astro`, con el entorno que vio. */
  invocations: string[];
  work: string;
  log: string;
}

/**
 * Corre el build real del script en el modo pedido: `build_shared` (un solo
 * artefacto) o el camino de siempre (`run_pool` + `build_one`, uno por clínica).
 *
 * El entorno del test lleva `CLINIC=goi` a propósito: en modo compartido el
 * `astro` de mentira tiene que verla AUSENTE, que es el requisito L6.
 */
function runBuild(mode: "shared" | "per-clinic", opts: { targets?: string[]; falla?: boolean } = {}): BuildRun {
  const base = mkdtempSync(join(tmpdir(), "deploy-vps-build-unico-"));
  scratch.push(base);
  const repoFake = join(base, "repo");
  mkdirSync(repoFake, { recursive: true });
  writeFakeAstro(repoFake);
  const work = join(base, "work");
  const logs = join(work, "logs");
  mkdirSync(logs, { recursive: true });
  const invocaciones = join(base, "invocaciones.txt");
  writeFileSync(invocaciones, "");
  const targets = opts.targets ?? CLINICS;
  const harness = join(base, "harness.sh");
  writeFileSync(
    harness,
    [
      "set --",
      `source '${SCRIPT_POSIX}'`,
      // El script activa `set -euo pipefail` al cargarse; aquí interesa ver el
      // código de retorno, no abortar en la primera línea.
      "set +eu",
      `ROOT_DIR='${posix(repoFake)}'`,
      `WORK='${posix(work)}'`,
      `LOG_DIR='${posix(logs)}'`,
      `BUILD_MODE='${mode}'`,
      "BUILD_JOBS=1",
      `TARGETS=(${targets.join(" ")})`,
      'if [ "$BUILD_MODE" = "shared" ]; then',
      "  build_shared",
      "  rc=$?",
      "else",
      '  run_pool "$BUILD_JOBS" build build_one "${TARGETS[@]}"',
      "  rc=0",
      "fi",
      'echo "rc=$rc"',
      "",
    ].join("\n"),
  );
  const res = spawnSync("bash", [posix(harness)], {
    encoding: "utf8",
    env: { ...process.env, CLINIC: "goi", INVOCACIONES: posix(invocaciones), FALLA: opts.falla ? "1" : "0" },
  });
  const invocations = readFileSync(invocaciones, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("inv|"));
  const rc = /rc=(\d+)/.exec(res.stdout ?? "");
  return {
    status: rc ? Number(rc[1]) : res.status,
    invocations,
    work,
    log: `${res.stdout ?? ""}${res.stderr ?? ""}`,
  };
}

describe("modo compartido: un solo build, con CLINIC ausente, repartido a las seis", () => {
  it("compila UNA vez aunque haya seis clínicas", () => {
    const run = runBuild("shared");
    expect(run.status, run.log).toBe(0);
    expect(run.invocations).toHaveLength(1);
  });

  it("el build corre con CLINIC ausente aunque el entorno la traiga (L3/L6)", () => {
    // El harness exporta CLINIC=goi: si el script no la quita, se ve aquí.
    const run = runBuild("shared");
    expect(run.status, run.log).toBe(0);
    expect(run.invocations).toHaveLength(1);
    expect(run.invocations[0]).toContain("clinic=<ausente>");
    expect(run.invocations[0]).not.toContain("clinic=goi");
    // Y el destino lo sigue eligiendo el despliegue, no el entorno del runner.
    expect(run.invocations[0]).toContain("deploy_target=node");
    // Un `.env*` con CLINIC tiene que romper el build, no colarse en silencio.
    expect(run.invocations[0]).toContain("shared_build=1");
  });

  it("las seis reciben su propio dist a partir del mismo artefacto", () => {
    const run = runBuild("shared");
    expect(run.status, run.log).toBe(0);
    expect(existsSync(join(run.work, "dist-shared", "server", "entry.mjs"))).toBe(true);
    for (const slug of CLINICS) {
      const dist = join(run.work, `dist-${slug}`);
      expect(existsSync(join(dist, "server", "entry.mjs")), `${slug} sin server/entry.mjs`).toBe(true);
      expect(existsSync(join(dist, "client", "app.js")), `${slug} sin assets de cliente`).toBe(true);
    }
  });

  it("si el build compartido falla no deja ningún dist que desplegar", () => {
    const run = runBuild("shared", { falla: true });
    expect(run.status).not.toBe(0);
    expect(run.log).toContain("el build compartido falló");
    for (const slug of CLINICS) {
      expect(existsSync(join(run.work, `dist-${slug}`)), `${slug} no debía tener dist`).toBe(false);
    }
  });

  it("con --clinic sólo se reparte a las clínicas del run", () => {
    const run = runBuild("shared", { targets: ["goi", "kp-dental"] });
    expect(run.status, run.log).toBe(0);
    expect(run.invocations).toHaveLength(1);
    expect(existsSync(join(run.work, "dist-goi", "server", "entry.mjs"))).toBe(true);
    expect(existsSync(join(run.work, "dist-kp-dental", "server", "entry.mjs"))).toBe(true);
    expect(existsSync(join(run.work, "dist-lahera-dental"))).toBe(false);
  });
});

describe("--per-clinic: el camino de antes sigue compilando una vez por clínica", () => {
  it("una invocación por slug, cada una con su CLINIC", () => {
    const run = runBuild("per-clinic");
    expect(run.status, run.log).toBe(0);
    expect(run.invocations).toHaveLength(CLINICS.length);
    const vistos = run.invocations.map((line) => /clinic=([^|]*)/.exec(line)?.[1]);
    expect([...vistos].sort()).toEqual([...CLINICS].sort());
    for (const line of run.invocations) {
      expect(line).toContain("deploy_target=node");
      // El build por clínica NO lleva el guard del compartido: sigue siendo
      // válido compilar con CLINIC (S5).
      expect(line).toContain("shared_build=<ausente>");
    }
    for (const slug of CLINICS) {
      expect(existsSync(join(run.work, `dist-${slug}`, "server", "entry.mjs"))).toBe(true);
    }
  });
});

interface DistributionRun {
  status: number | null;
  invocations: string[];
  rsyncs: string[];
  sshs: string[];
  work: string;
}

/**
 * Cadena completa del reparto: el build compartido real y después el
 * `deploy_one` real de cada clínica, con `rsync` y `ssh` de mentira que anotan
 * con qué origen, qué destino y qué slug se los llamó. El servidor no existe:
 * lo que se verifica es que las seis reciben su `dist` y su script de deploy
 * (el swap por clínica), no cómo responde el VPS.
 */
function runDistribution(targets: string[] = CLINICS): DistributionRun {
  const base = mkdtempSync(join(tmpdir(), "deploy-vps-reparto-"));
  scratch.push(base);
  const repoFake = join(base, "repo");
  mkdirSync(repoFake, { recursive: true });
  writeFakeAstro(repoFake);
  const bin = join(base, "bin");
  mkdirSync(bin);
  writeTool(bin, "rsync", '#!/usr/bin/env bash\nprintf \'rsync|%s\\n\' "$*" >> "$INVOCACIONES"\n');
  writeTool(bin, "ssh", '#!/usr/bin/env bash\nprintf \'ssh|%s\\n\' "$*" >> "$INVOCACIONES"\ncat >/dev/null\n');
  const work = join(base, "work");
  const logs = join(work, "logs");
  mkdirSync(logs, { recursive: true });
  const invocaciones = join(base, "invocaciones.txt");
  writeFileSync(invocaciones, "");
  const harness = join(base, "harness.sh");
  writeFileSync(
    harness,
    [
      "set --",
      `source '${SCRIPT_POSIX}'`,
      "set +eu",
      `export PATH='${pathEntry(bin)}':$PATH`,
      `ROOT_DIR='${posix(repoFake)}'`,
      `WORK='${posix(work)}'`,
      `LOG_DIR='${posix(logs)}'`,
      "BUILD_MODE=shared",
      `TARGETS=(${targets.join(" ")})`,
      "VPS_USER=ubuntu",
      "VPS_HOST=203.0.113.9",
      "DEPLOY_ROOT=/srv/clinicas",
      "STAGING_ROOT=/srv/clinicas/.deploy",
      "VPS_ZONE=publiparadentistas.com",
      "LOCK_HASH=abc123",
      "need_deps=0",
      'DEPLOY_SCRIPT="deploy remoto de $1"',
      "build_shared || { echo 'falló build_shared'; exit 1; }",
      'for slug in "${TARGETS[@]}"; do',
      '  deploy_one "$slug" || { echo "falló deploy_one $slug"; exit 1; }',
      "done",
      'echo "rc=0"',
      "",
    ].join("\n"),
  );
  const res = spawnSync("bash", [posix(harness)], {
    encoding: "utf8",
    env: { ...process.env, CLINIC: "goi", INVOCACIONES: posix(invocaciones) },
  });
  const lines = readFileSync(invocaciones, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "");
  const rc = /rc=(\d+)/.exec(res.stdout ?? "");
  return {
    status: rc ? Number(rc[1]) : res.status,
    invocations: lines.filter((l) => l.startsWith("inv|")),
    rsyncs: lines.filter((l) => l.startsWith("rsync|")),
    sshs: lines.filter((l) => l.startsWith("ssh|")),
    work,
  };
}

describe("el reparto por clínica no cambia: cada una recibe su dist y su deploy", () => {
  it("un solo build y seis rsync + seis deploys, uno por clínica", () => {
    const run = runDistribution();
    expect(run.status).toBe(0);
    expect(run.invocations).toHaveLength(1);
    expect(run.rsyncs).toHaveLength(CLINICS.length);
    expect(run.sshs).toHaveLength(CLINICS.length);
  });

  it("cada clínica sube el MISMO artefacto desde su propio dist-<slug>", () => {
    const run = runDistribution();
    for (const slug of CLINICS) {
      // Origen: el reparto local del build compartido, uno por clínica.
      expect(run.rsyncs.some((line) => line.includes(`/dist-${slug}/`)), `${slug} sin rsync`).toBe(true);
      // Y el contenido que se sube es el mismo artefacto en las seis.
      const entry = readFileSync(join(run.work, `dist-${slug}`, "server", "entry.mjs"), "utf8");
      expect(entry).toBe("build\n");
    }
  });

  it("cada clínica recibe su script de deploy con su slug (swap atómico por clínica)", () => {
    const run = runDistribution();
    for (const slug of CLINICS) {
      const deploy = run.sshs.find((line) => line.includes(`bash -s -- ${slug} `));
      expect(deploy, `${slug} no recibió su script de deploy`).toBeDefined();
      // Slug, hash del manifiesto, raíz, staging, zona y need_deps: los mismos
      // argumentos de siempre, así el script remoto no cambia.
      expect(deploy).toContain(`bash -s -- ${slug} abc123 /srv/clinicas /srv/clinicas/.deploy publiparadentistas.com 0`);
    }
  });

  it("PRESERVE: el script remoto sigue haciendo swap atómico, dist.prev y sonda por clínica", () => {
    const remote = execFileSync("bash", ["-c", `source '${SCRIPT_POSIX}'; remote_deploy_script`], {
      encoding: "utf8",
    });
    // El staging sigue siendo por clínica y el swap sigue siendo rename atómico.
    expect(remote).toContain('[ -f "$staging/dist-$slug/server/entry.mjs" ]');
    expect(remote).toContain('sudo mv "$staging/dist-$slug" "$dir/dist.next"');
    expect(remote).toContain('sudo mv "$dir/dist" "$dir/dist.prev"');
    expect(remote).toContain('sudo systemctl restart "$unit"');
    expect(remote).toContain("if ! healthy; then");
  });
});

describe("--dry-run y --help describen el modo nuevo", () => {
  const dryRun = (args: string[]) => execFileSync("bash", [SCRIPT_POSIX, "--dry-run", ...args], { encoding: "utf8" });

  it("por defecto anuncia UN build para las seis y el reparto", () => {
    const out = dryRun([]);
    expect(out).toContain(
      `==> modo compartido: un solo build (DEPLOY_TARGET=node, CLINIC ausente) para ${CLINICS.length} clínica(s)`,
    );
    expect(out).toContain("se reparte a cada una");
    const builds = out.split("\n").filter((line) => line.startsWith("==> build "));
    expect(builds).toHaveLength(1);
    expect(builds[0]).toContain("CLINIC ausente");
    // El reparto por clínica sigue anunciándose para las seis.
    for (const slug of CLINICS) {
      expect(out).toContain(`==> desplegar ${slug}`);
    }
  });

  it("--per-clinic anuncia una compilación por slug, como antes", () => {
    const out = dryRun(["--per-clinic"]);
    expect(out).toContain("modo por clínica (--per-clinic)");
    const builds = out.split("\n").filter((line) => line.startsWith("==> build "));
    expect(builds).toHaveLength(CLINICS.length);
    for (const slug of CLINICS) {
      expect(builds.some((line) => line.includes(`==> build ${slug} `)), `falta el build de ${slug}`).toBe(true);
    }
  });

  it("--help explica --per-clinic como reversión", () => {
    const help = execFileSync("bash", [SCRIPT_POSIX, "--help"], { encoding: "utf8" });
    expect(help).toContain("--per-clinic");
    expect(help).toMatch(/volver atrás|reversión/i);
    expect(help).toContain("CLINIC");
    // Y las opciones de siempre siguen anunciadas.
    expect(help).toContain("--dry-run");
    expect(help).toContain("--clinic");
  });

  it("es un script bash válido", () => {
    const res = spawnSync("bash", ["-n", SCRIPT_POSIX], { encoding: "utf8" });
    expect(res.status, res.stderr).toBe(0);
  });
});

describe("el script deja el requisito L6 a la vista", () => {
  it("el build compartido usa `env -u CLINIC` y no pasa CLINIC= a esa invocación", () => {
    const shared = extractFunction(SCRIPT, "build_shared");
    // La invocación del build compartido, de `env -u CLINIC` a `--outDir`.
    const desde = shared.indexOf("env -u CLINIC");
    const hasta = shared.indexOf('--outDir "$out"', desde);
    expect(desde).toBeGreaterThan(-1);
    expect(hasta).toBeGreaterThan(desde);
    const invocacion = shared.slice(desde, hasta);
    expect(invocacion).toContain("DEPLOY_TARGET=node");
    // Un `.env*` con CLINIC tiene que romper el build, no colarse en silencio.
    expect(invocacion).toContain("SHARED_BUILD=1");
    // Ninguna asignación `CLINIC=…` en todo el build compartido: el valor del
    // artefacto tiene que quedar vacío (L3/L6).
    expect(shared).not.toMatch(/CLINIC=/);
  });

  it("PRESERVE: el build por clínica sigue pasando su CLINIC", () => {
    const one = extractFunction(SCRIPT, "build_one");
    expect(one).toMatch(/CLINIC="\$slug"/);
    expect(one).toContain('--outDir "$out"');
  });
});
