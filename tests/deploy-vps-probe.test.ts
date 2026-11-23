import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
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
 */
function healthyFunction(): string {
  const remote = remoteDeployScript();
  const match = /^healthy\(\) \{\n[\s\S]*?\n\}\n/m.exec(remote);
  expect(match, "remote_deploy_script debe definir healthy()").not.toBeNull();
  return match![0];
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
  const harnessPath = join(dir, "harness.sh");
  writeFileSync(callsFile, "");
  writeFileSync(
    harnessPath,
    [
      "set -euo pipefail",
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

describe("comprobación externa: recorre TARGETS y exige 200", () => {
  const script = readFileSync(join(ROOT, SCRIPT_REL), "utf8");

  it("no queda ni un 308 aceptado como salud (sólo aparece al explicarlo)", () => {
    const conCodigo = script.split("\n").filter((line) => line.includes("308"));
    expect(conCodigo.length).toBeGreaterThan(0);
    expect(conCodigo.filter((line) => !line.trim().startsWith("#"))).toEqual([]);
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
