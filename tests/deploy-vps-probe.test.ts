import { afterAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * T1 · La verificación de un despliegue tiene que ser honesta: sólo un **200
 * final** es salud.
 *
 * El caso que rompía: con TLS activo en Caddy, `curl -H "Host: <slug>" http://…`
 * devuelve **308** (redirect a https). El script aceptaba `200|308`, así que un
 * sitio CAÍDO con el bloque TLS delante salía verde: Caddy contestaba el
 * redirect sin que el proceso Node estuviera sirviendo.
 *
 * Los tests ejecutan la función `healthy()` real, extraída del propio script
 * que el despliegue manda al servidor por stdin — no una copia a mano — con
 * `curl`, `systemctl` y `sleep` de mentira, así que no hay red ni servidor.
 */
const ROOT = process.cwd();
const SCRIPT_REL = "scripts/deploy-vps.sh";
const SCRIPT_POSIX = join(ROOT, SCRIPT_REL).replace(/\\/g, "/");

const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

/** Texto exacto del script que corre en el servidor (el que se manda por stdin). */
function remoteDeployScript(): string {
  return execFileSync("bash", ["-c", `source '${SCRIPT_POSIX}'; remote_deploy_script`], { encoding: "utf8" });
}

/**
 * Sólo la función `healthy()`: el resto del script remoto despliega de verdad
 * (mueve `dist/`, reinicia el servicio) y aquí no se ejecuta.
 *
 * Va precedida del techo de intentos que usan estos tests: el valor por defecto
 * del script (400 miradas cada 200 ms) existe para que la espera real sean los
 * mismos 80 s de antes; en los tests el `sleep` es de mentira y lo que importa
 * es el veredicto y qué se sondea.
 */
function healthyFunction(): string {
  const remote = remoteDeployScript();
  const match = /^healthy\(\) \{\n[\s\S]*?\n\}\n/m.exec(remote);
  expect(match, "remote_deploy_script debe definir healthy()").not.toBeNull();
  return `export HEALTH_ATTEMPTS=3\n${match![0]}`;
}

interface ProbeResult {
  healthy: boolean;
  calls: string[];
}

/**
 * Corre `healthy()` con dos respuestas de mentira: la del sondeo https
 * (`--resolve`) y la del sondeo http con cabecera `Host`.
 */
function runHealthy(httpsCode: string, httpCode: string): ProbeResult {
  const dir = mkdtempSync(join(tmpdir(), "deploy-vps-healthy-"));
  scratch.push(dir);
  const posix = (p: string) => p.replace(/\\/g, "/");
  const callsFile = posix(join(dir, "calls.txt"));
  // Sin Caddyfile propio: el de la máquina que corre los tests no influye.
  const caddyfile = posix(join(dir, "Caddyfile"));
  writeFileSync(caddyfile, "");
  const harnessPath = join(dir, "harness.sh");
  writeFileSync(callsFile, "");
  writeFileSync(
    harnessPath,
    [
      "set -euo pipefail",
      `export CADDYFILE='${caddyfile}'`,
      'slug="$1"; zone="$2"',
      'unit="clinica-$slug"',
      healthyFunction(),
      "curl() {",
      `  printf '%s\\n' "$*" >> '${callsFile}'`,
      '  case "$*" in',
      `    *--resolve*) printf '%s' '${httpsCode}' ;;`,
      `    *) printf '%s' '${httpCode}' ;;`,
      "  esac",
      "}",
      "systemctl() { return 0; }",
      "sleep() { :; }",
      "if healthy; then echo HEALTHY; else echo UNHEALTHY; fi",
      "",
    ].join("\n"),
  );
  const out = execFileSync("bash", [posix(harnessPath), "kp-dental", "publiparadentistas.com"], {
    encoding: "utf8",
  });
  const calls = readFileSync(callsFile, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "");
  return { healthy: out.trim() === "HEALTHY", calls };
}

describe("healthy(): sólo un 200 final cuenta como despliegue bueno", () => {
  it("200 en https por --resolve es salud y no hace falta el sondeo http", () => {
    const { healthy, calls } = runHealthy("200", "308");
    expect(healthy).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("--resolve kp-dental.publiparadentistas.com:443:127.0.0.1");
    expect(calls[0]).toContain("https://kp-dental.publiparadentistas.com/");
  });

  it("308 en https Y 308 en http NO es salud (sitio caído con TLS delante)", () => {
    // El bug original: 308 en el sondeo http se daba por bueno.
    expect(runHealthy("308", "308").healthy).toBe(false);
  });

  it("clínica todavía sin TLS: 200 por http con cabecera Host es salud", () => {
    const { healthy, calls } = runHealthy("000", "200");
    expect(healthy).toBe(true);
    expect(calls[0]).toContain("--resolve");
    expect(calls[1]).toContain("Host: kp-dental.publiparadentistas.com");
    expect(calls[1]).toContain("http://127.0.0.1/");
  });

  it("https responde 308 (redirect legítimo) y http 200: sigue siendo salud", () => {
    expect(runHealthy("308", "200").healthy).toBe(true);
  });

  it("404 en los dos caminos no es salud", () => {
    expect(runHealthy("404", "404").healthy).toBe(false);
  });
});

interface PortRun {
  healthy: boolean;
  calls: string[];
  log: string;
}

interface PortHarness {
  /** Salida de `systemctl show -p Environment`: ambiente del propio servicio. */
  envVars?: string;
  /** Contenido del EnvironmentFile de la unidad (si se pasa, se usa ese fichero). */
  envFileBody?: string;
  /** Contenido de `/etc/caddy/Caddyfile` (por defecto, vacío: sin bloque). */
  caddyfile?: string;
  /** Slug de la clínica (por defecto kp-dental). */
  slug?: string;
  origin: string;
  https: string;
  http: string;
}

/**
 * Igual que `runHealthy`, pero con un servicio que sí declara su puerto y con
 * una respuesta distinta para el sondeo al propio proceso (loopback). El
 * Caddyfile es siempre uno de mentira dentro del directorio temporal: nunca el
 * de la máquina que corre los tests.
 */
function runHealthyWithPort(opts: PortHarness): PortRun {
  const dir = mkdtempSync(join(tmpdir(), "deploy-vps-healthy-port-"));
  scratch.push(dir);
  const posix = (p: string) => p.replace(/\\/g, "/");
  const callsFile = posix(join(dir, "calls.txt"));
  const envFile = posix(join(dir, "clinica.env"));
  const caddyfile = posix(join(dir, "Caddyfile"));
  writeFileSync(callsFile, "");
  writeFileSync(caddyfile, opts.caddyfile ?? "");
  writeFileSync(envFile, opts.envFileBody ?? "");
  const envFiles =
    opts.envFileBody === undefined ? "" : `${envFile} (ignore_errors=no)`;
  const harnessPath = join(dir, "harness.sh");
  writeFileSync(
    harnessPath,
    [
      "set -euo pipefail",
      `export CADDYFILE='${caddyfile}'`,
      'slug="$1"; zone="$2"',
      'unit="clinica-$slug"',
      healthyFunction(),
      "curl() {",
      `  printf '%s\\n' "$*" >> '${callsFile}'`,
      '  case "$*" in',
      `    *--resolve*) printf '%s' '${opts.https}' ;;`,
      `    *"Host:"*) printf '%s' '${opts.http}' ;;`,
      `    *) printf '%s' '${opts.origin}' ;;`,
      "  esac",
      "}",
      "systemctl() {",
      '  case "$*" in',
      "    is-active*) return 0 ;;",
      `    *EnvironmentFiles*) printf '%s\\n' '${envFiles}' ;;`,
      `    *Environment*) printf '%s\\n' '${opts.envVars ?? ""}' ;;`,
      "  esac",
      "  return 0",
      "}",
      'sudo() { "$@"; }',
      "sleep() { :; }",
      "if healthy; then echo HEALTHY; else echo UNHEALTHY; fi",
      "",
    ].join("\n"),
  );
  const res = spawnSync("bash", [posix(harnessPath), opts.slug ?? "kp-dental", "publiparadentistas.com"], {
    encoding: "utf8",
  });
  expect(res.status, res.stderr).toBe(0);
  const calls = readFileSync(callsFile, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "");
  return { healthy: (res.stdout ?? "").trim() === "HEALTHY", calls, log: res.stderr ?? "" };
}

describe("healthy(): la salud la define la app en loopback, Caddy es la cara al visitante", () => {
  it("origen 200 y TLS sin emitir (https 000, http 308): verde con aviso de TLS pendiente", () => {
    const run = runHealthyWithPort({
      envVars: "Environment=PORT=3009 HOST=127.0.0.1 CLINIC=kp-dental",
      origin: "200",
      https: "000",
      http: "308",
    });
    expect(run.healthy).toBe(true);
    // Primero la app, en su puerto de loopback; después Caddy.
    expect(run.calls[0]).toContain("http://127.0.0.1:3009/");
    expect(run.calls[1]).toContain("--resolve kp-dental.publiparadentistas.com:443:127.0.0.1");
    expect(run.log).toContain("TLS pendiente");
    expect(run.log).toContain("DNS");
    // Deja claro que no es un fallo del build, para no confundirlo con uno real.
    expect(run.log).toMatch(/NO es un fallo/i);
  });

  it("el puerto también se lee del EnvironmentFile cuando Environment no lo trae", () => {
    const run = runHealthyWithPort({
      envVars: "Environment=CLINIC=kp-dental",
      envFileBody: "HOST=127.0.0.1\nPORT=4517\n",
      origin: "200",
      https: "200",
      http: "308",
    });
    expect(run.healthy).toBe(true);
    expect(run.calls[0]).toContain("http://127.0.0.1:4517/");
    expect(run.log).not.toContain("TLS pendiente");
  });

  it("origen 200 y Caddy 200: salud sin aviso de TLS", () => {
    const run = runHealthyWithPort({
      envVars: "Environment=PORT=3001",
      origin: "200",
      https: "200",
      http: "308",
    });
    expect(run.healthy).toBe(true);
    expect(run.log).not.toContain("TLS pendiente");
  });

  it("origen caído con Caddy redirigiendo (308/308) NO es salud y no se disfraza de TLS pendiente", () => {
    const run = runHealthyWithPort({
      envVars: "Environment=PORT=3009",
      origin: "000",
      https: "308",
      http: "308",
    });
    expect(run.healthy).toBe(false);
    expect(run.log).toContain("no responde 200 en 127.0.0.1:3009");
    expect(run.log).not.toContain("TLS pendiente");
  });

  it("origen 200 pero Caddy con error (404/404): fallo real, no se relaja a cualquier código", () => {
    const run = runHealthyWithPort({
      envVars: "Environment=PORT=3009",
      origin: "200",
      https: "404",
      http: "404",
    });
    expect(run.healthy).toBe(false);
    expect(run.log).toContain("Caddy no da 200");
    expect(run.log).not.toContain("TLS pendiente");
  });

  it("sin PORT legible cae al sondeo por Caddy y lo dice en el log", () => {
    const run = runHealthyWithPort({
      origin: "200",
      https: "200",
      http: "308",
    });
    expect(run.healthy).toBe(true);
    // Sin puerto no hay sondeo al origen: sólo el camino de Caddy.
    expect(run.calls.some((c) => c.includes("127.0.0.1:"))).toBe(false);
    expect(run.log).toContain("PORT");
    expect(run.log).toContain("Caddy");
  });
});

/**
 * Un Caddyfile de servidor de mentira, con la forma del real: opciones
 * globales, comentarios, bloques de otro host antes y después, y el bloque de
 * la clínica buscada. `lahera-dental` no declara `PORT` en su unidad: es el caso
 * que tumbaba el despliegue.
 */
const CADDYFILE_MUESTRA = [
  "# https://caddyserver.com/docs/caddyfile",
  "{",
  "\temail ops@publiparadentistas.com",
  "}",
  "",
  "goi.publiparadentistas.com {",
  "\tencode zstd gzip",
  "\treverse_proxy 127.0.0.1:3001",
  "}",
  "",
  "kp-dental.publiparadentistas.com {",
  "\tencode zstd gzip",
  "\t# el orden de los bloques no importa: se busca el del host",
  "\treverse_proxy 127.0.0.1:3008",
  "}",
  "",
  "lahera-dental.publiparadentistas.com {",
  "\tencode zstd gzip",
  "\t# reverse_proxy 127.0.0.1:9999   (comentario: no cuenta)",
  "\treverse_proxy 127.0.0.1:3009",
  "}",
  "",
  "panel.publiparadentistas.com {",
  "\tencode zstd gzip",
  "\treverse_proxy 127.0.0.1:3010",
  "}",
  "",
].join("\n");

describe("healthy(): el puerto también sale del bloque del host en el Caddyfile", () => {
  it("(a) sin PORT en systemd ni EnvironmentFile, el puerto sale del Caddyfile y el log dice de dónde", () => {
    const run = runHealthyWithPort({
      slug: "lahera-dental",
      envVars: "Environment=CLINIC=lahera-dental HOST=127.0.0.1",
      caddyfile: CADDYFILE_MUESTRA,
      origin: "200",
      https: "000",
      http: "308",
    });
    // Con el puerto se sondea la app; el 308 de Caddy ya no tumba el deploy.
    expect(run.healthy).toBe(true);
    expect(run.calls[0]).toContain("http://127.0.0.1:3009/");
    expect(run.log).toContain("puerto 3009 leído del Caddyfile");
    expect(run.log).toContain("TLS pendiente");
  });

  it("(b) bloque con dos hosts: el puerto es el del bloque que declara ese host", () => {
    const run = runHealthyWithPort({
      slug: "lahera-dental",
      caddyfile: [
        "prueba-panel.publiparadentistas.com {",
        "\treverse_proxy 127.0.0.1:3010",
        "}",
        "",
        "prueba-lahera.publiparadentistas.com, lahera-dental.publiparadentistas.com {",
        "\tencode zstd gzip",
        "\treverse_proxy 127.0.0.1:3014",
        "}",
        "",
      ].join("\n"),
      origin: "200",
      https: "200",
      http: "308",
    });
    expect(run.healthy).toBe(true);
    expect(run.calls[0]).toContain("http://127.0.0.1:3014/");
    expect(run.log).toContain("puerto 3014 leído del Caddyfile");
  });

  it("(c) host que no está en el Caddyfile: sigue cayendo al fallback estricto por Caddy y falla como hoy", () => {
    const run = runHealthyWithPort({
      slug: "lahera-dental",
      // Sólo otros hosts: la clínica nueva no tiene bloque todavía.
      caddyfile: [
        "goi.publiparadentistas.com {",
        "\treverse_proxy 127.0.0.1:3001",
        "}",
        "",
      ].join("\n"),
      origin: "200",
      https: "308",
      http: "308",
    });
    expect(run.healthy).toBe(false);
    // Sin puerto no hay sondeo al origen: sólo el camino estricto de Caddy.
    expect(run.calls.some((c) => c.includes("127.0.0.1:"))).toBe(false);
    expect(run.log).toContain("no se pudo leer PORT");
    expect(run.log).toContain("cae a Caddy");
    expect(run.log).toContain("Caddy no da 200 para lahera-dental.publiparadentistas.com");
    expect(run.log).not.toContain("TLS pendiente");
  });

  it("(d) el reverse_proxy de otro bloque no se confunde con el del host buscado", () => {
    const run = runHealthyWithPort({
      slug: "lahera-dental",
      caddyfile: CADDYFILE_MUESTRA,
      origin: "200",
      https: "200",
      http: "308",
    });
    // 3001 (goi) y 3008 (kp-dental) van antes en el archivo.
    expect(run.calls[0]).toContain("http://127.0.0.1:3009/");
    expect(run.calls[0]).not.toContain(":3001/");
    expect(run.calls[0]).not.toContain(":3008/");
  });

  it("acepta `reverse_proxy http://127.0.0.1:<puerto>` y bloques anidados", () => {
    const run = runHealthyWithPort({
      slug: "lahera-dental",
      caddyfile: [
        "lahera-dental.publiparadentistas.com {",
        "\tencode zstd gzip",
        "\thandle /api/* {",
        "\t\treverse_proxy http://127.0.0.1:3017",
        "\t}",
        "}",
        "",
        "otro.publiparadentistas.com {",
        "\treverse_proxy 127.0.0.1:3999",
        "}",
        "",
      ].join("\n"),
      origin: "200",
      https: "200",
      http: "308",
    });
    expect(run.healthy).toBe(true);
    expect(run.calls[0]).toContain("http://127.0.0.1:3017/");
  });

  it("PRESERVE: el PORT del servicio sigue mandando sobre el Caddyfile", () => {
    const run = runHealthyWithPort({
      slug: "lahera-dental",
      envVars: "Environment=PORT=4501",
      caddyfile: CADDYFILE_MUESTRA,
      origin: "200",
      https: "200",
      http: "308",
    });
    expect(run.healthy).toBe(true);
    expect(run.calls[0]).toContain("http://127.0.0.1:4501/");
    expect(run.log).not.toContain("leído del Caddyfile");
  });

  it("el Caddyfile versionado (el que `caddy-sync` aplica) da el puerto de lahera-dental", () => {
    const run = runHealthyWithPort({
      slug: "lahera-dental",
      caddyfile: readFileSync(join(ROOT, "deploy/caddy/Caddyfile"), "utf8"),
      origin: "200",
      https: "000",
      http: "308",
    });
    expect(run.healthy).toBe(true);
    expect(run.calls[0]).toContain("http://127.0.0.1:3009/");
    expect(run.log).toContain("puerto 3009 leído del Caddyfile");
  });

  it("las tres fuentes se prueban en orden: systemd/EnvironmentFile y después el Caddyfile, antes de Caddy", () => {
    const healthy = healthyFunction();
    const systemd = healthy.indexOf("$(service_port");
    const desdeCaddyfile = healthy.indexOf("$(caddyfile_port");
    const motivoCaddy = healthy.indexOf("Caddy no da 200 para");
    expect(systemd).toBeGreaterThan(-1);
    expect(desdeCaddyfile).toBeGreaterThan(systemd);
    expect(motivoCaddy).toBeGreaterThan(desdeCaddyfile);
    expect(healthy).toContain("leído del Caddyfile");
  });
});

describe("comprobación externa: recorre TARGETS y exige 200", () => {
  const script = readFileSync(join(ROOT, SCRIPT_REL), "utf8");

  it("no acepta un 308 como salud: sólo es «TLS pendiente» con el origen ya en 200", () => {
    // El atajo viejo —aceptar `200|308` en el mismo camino— no puede volver.
    expect(script).not.toMatch(/200\s*\|\s*308/);
    // El 308 sólo se mira en la rama de TLS pendiente, después de comprobar el
    // origen (la app en su puerto de loopback).
    const origen = script.indexOf("http://127.0.0.1:$port/");
    expect(origen).toBeGreaterThan(-1);
    const tls = script.indexOf("TLS pendiente", origen);
    expect(tls).toBeGreaterThan(origen);
    expect(script.slice(tls, tls + 400)).toContain("DNS");
  });

  it("la comprobación externa avisa «TLS pendiente» sin contar un 308 como 200", () => {
    const externo = script.slice(script.indexOf("Comprobación desde FUERA"));
    expect(externo).toContain("TLS pendiente");
    expect(externo).toContain("DNS");
    expect(externo).toMatch(/failed=1/);
  });

  it("sondea https con --resolve contra el VPS_HOST antes de caer a http", () => {
    expect(script).toContain('--resolve "$slug.$VPS_ZONE:443:$VPS_HOST"');
    expect(script).toContain('"https://$slug.$VPS_ZONE/"');
  });

  it("el bucle externo usa TARGETS (lo pedido con --clinic), no las ocho", () => {
    const desde = script.indexOf("Comprobación desde FUERA");
    expect(desde).toBeGreaterThan(-1);
    const externo = script.slice(desde);
    expect(externo).toContain('for slug in "${TARGETS[@]}"');
    expect(externo).not.toContain("${CLINICS[@]}");
  });

  it("el dry-run anuncia el sondeo https con --resolve y el respaldo http", () => {
    const dryRun = script.slice(script.indexOf("comprobación externa:"));
    expect(dryRun).toContain("https://<slug>.$VPS_ZONE");
    expect(dryRun).toContain("--resolve");
    expect(dryRun).toMatch(/respaldo http.*Host/);
  });

  it("PRESERVE: las opciones de antes siguen funcionando (--help, --clinic)", () => {
    const help = execFileSync("bash", [SCRIPT_POSIX, "--help"], { encoding: "utf8" });
    expect(help).toContain("--dry-run");
    expect(help).toContain("--clinic");
    const dryRun = execFileSync("bash", [SCRIPT_POSIX, "--dry-run", "--clinic", "goi"], { encoding: "utf8" });
    expect(dryRun).toContain("==> desplegar goi");
    expect(dryRun).not.toContain("desplegar kp-dental");
  });
});

interface FlakyRun {
  healthy: boolean;
  /** Pausas que pidió la sonda, en orden (argumento de cada `sleep`). */
  sleeps: string[];
  /** Veces que se sondeó el origen. */
  probes: number;
  /** Tiempo real de la sonda, en ms. */
  elapsed: number;
}

/**
 * Sonda activa: el origen contesta 000 las primeras `fallos` veces y 200
 * después, así que la salud llega en el intento `fallos + 1`. El `sleep` de
 * mentira anota su argumento: con eso se ve la pausa real sin esperarla.
 */
function runHealthyFlaky(fallos: number, intentos: number): FlakyRun {
  const dir = mkdtempSync(join(tmpdir(), "deploy-vps-flaky-"));
  scratch.push(dir);
  const posix = (p: string) => p.replace(/\\/g, "/");
  const probesFile = posix(join(dir, "probes.txt"));
  const sleepsFile = posix(join(dir, "sleeps.txt"));
  const caddyfile = posix(join(dir, "Caddyfile"));
  writeFileSync(probesFile, "");
  writeFileSync(sleepsFile, "");
  writeFileSync(caddyfile, "");
  const harnessPath = join(dir, "harness.sh");
  writeFileSync(
    harnessPath,
    [
      "set -euo pipefail",
      `export CADDYFILE='${caddyfile}'`,
      `export HEALTH_ATTEMPTS=${intentos}`,
      "export HEALTH_INTERVAL=0.2",
      'slug="$1"; zone="$2"',
      'unit="clinica-$slug"',
      healthyFunction(),
      "curl() {",
      '  case "$*" in',
      "    *--resolve*) printf '200' ;;",
      '    *"Host:"*) printf \'200\' ;;',
      "    *)",
      `      printf 'x\\n' >> '${probesFile}'`,
      `      if [ "$(wc -l < '${probesFile}')" -le ${fallos} ]; then printf '000'; else printf '200'; fi`,
      "      ;;",
      "  esac",
      "}",
      "systemctl() {",
      '  case "$*" in',
      "    is-active*) return 0 ;;",
      '    *EnvironmentFiles*) : ;;',
      '    *Environment*) printf \'%s\\n\' "Environment=PORT=3009" ;;',
      "  esac",
      "  return 0",
      "}",
      `sleep() { printf '%s\\n' "$1" >> '${sleepsFile}'; }`,
      "if healthy; then echo HEALTHY; else echo UNHEALTHY; fi",
      "",
    ].join("\n"),
  );
  const started = Date.now();
  const res = spawnSync("bash", [posix(harnessPath), "kp-dental", "publiparadentistas.com"], {
    encoding: "utf8",
  });
  const elapsed = Date.now() - started;
  expect(res.status, res.stderr).toBe(0);
  const lineas = (ruta: string) =>
    readFileSync(ruta, "utf8")
      .split("\n")
      .filter((line) => line !== "");
  return {
    healthy: (res.stdout ?? "").trim() === "HEALTHY",
    sleeps: lineas(sleepsFile),
    probes: lineas(probesFile).length,
    elapsed,
  };
}

describe("healthy(): sonda activa, sin `sleep 2` fijo", () => {
  it("no queda ninguna espera de 2 s y la pausa es de 200 ms con 400 miradas (80 s de techo)", () => {
    const healthy = healthyFunction();
    expect(healthy).not.toMatch(/sleep\s+2\b/);
    expect(healthy).toContain('HEALTH_INTERVAL:-0.2');
    expect(healthy).toContain('HEALTH_ATTEMPTS:-400');
    expect(healthy).toContain('sleep "$pausa"');
    // 400 × 0,2 s = 80 s, el mismo techo que los 40 × 2 s de antes.
    expect(400 * 0.2).toBe(80);
    expect(healthy).toContain('HEALTH_TIMEOUT_SECONDS:-80');
  });

  it("un servicio que tarda dos miradas en levantar no espera 2 s: mira cada 200 ms", () => {
    const run = runHealthyFlaky(2, 10);
    expect(run.healthy).toBe(true);
    // 2 fallos + 1 acierto: la pausa de 200 ms se paga sólo entre intentos.
    expect(run.probes).toBe(3);
    expect(run.sleeps).toEqual(["0.2", "0.2"]);
    expect(run.sleeps).not.toContain("2");
    // Sin los 40 × 2 s de antes, ni con los 3 × 2 s de un `sleep 2` fijo.
    expect(run.elapsed).toBeLessThan(2000);
  });

  it("un servicio que nunca levanta se rinde al llegar al techo de intentos", () => {
    const run = runHealthyFlaky(99, 3);
    expect(run.healthy).toBe(false);
    expect(run.probes).toBe(3);
    expect(run.sleeps).toEqual(["0.2", "0.2", "0.2"]);
  });
});
