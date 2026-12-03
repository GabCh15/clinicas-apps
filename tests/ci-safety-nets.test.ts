import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

/**
 * CI mínimo: sólo pruebas.
 *
 * Cloudflare Pages ya no se publica desde CI. Lo que servía esta red era el
 * gate "nada se despliega a Cloudflare si el CI está en rojo", y dejó de tener
 * sentido cuando los sitios pasaron al VPS propio: `deploy-vps.yml` es quien
 * publica, y la vuelta atrás es el build anterior (`dist.prev`) en el servidor.
 *
 * El job de despliegue se fue enteró con su matriz por clínica, la detección
 * del proyecto de Pages y la acción de wrangler. Lo que este test protege ahora
 * es que no vuelvan: un push no puede costar nueve despliegues que nadie mira,
 * y el workflow no necesita ningún secreto de Cloudflare.
 */
const ROOT = process.cwd();
const CI_FILE = ".github/workflows/ci.yml";
const WORKFLOWS = ".github/workflows";

/** Workflows de Pages que quedaron muertos con la migración al VPS. */
const WORKFLOWS_MUERTOS = [
  ".github/workflows/sync-pages-env.yml",
  ".github/workflows/limpiar-env-pages.yml",
  ".github/workflows/preview-env.yml",
];

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

interface CiDoc {
  jobs?: Record<string, { needs?: string | string[]; if?: string; steps?: Array<Record<string, unknown>> }>;
}

describe("red de seguridad: CI mínimo en cada push", () => {
  it("existe .github/workflows/ci.yml", () => {
    expect(() => read(CI_FILE)).not.toThrow();
  });

  it("corre en cada push con Node 22 + npm ci + npm test", () => {
    const yml = read(CI_FILE);
    expect(yml).toMatch(/on:\s*\n\s*push/);
    expect(yml).toMatch(/node-version:\s*["']?22/);
    expect(yml).toMatch(/npm ci/);
    expect(yml).toMatch(/npm test/);
  });

  it("el job test existe y corre npm test (rojo si la suite falla)", () => {
    const doc = parseYaml(read(CI_FILE)) as CiDoc;
    const test = doc.jobs?.["test"];
    expect(test).toBeDefined();
    const steps = test?.steps ?? [];
    const runs = steps.map((s) => String(s.run ?? "")).join("\n");
    expect(runs).toMatch(/npm test/);
  });
});

describe("CI: Pages se retiró del pipeline", () => {
  it("el workflow tiene un solo job: test", () => {
    const doc = parseYaml(read(CI_FILE)) as CiDoc;
    expect(Object.keys(doc.jobs ?? {})).toEqual(["test"]);
  });

  it("no queda rastro del despliegue a Pages (ni matriz, ni wrangler, ni needs)", () => {
    const yml = read(CI_FILE);
    expect(yml).not.toMatch(/wrangler/i);
    expect(yml).not.toMatch(/pages deploy/i);
    // El paso que consultaba la API de Pages murió con el job.
    expect(yml).not.toMatch(/pages_project/);
    expect(yml).not.toMatch(/matrix/);
    expect(yml).not.toMatch(/needs:/);
    // Y sin despliegue no hace falta ningún secreto de Cloudflare.
    expect(yml).not.toMatch(/secrets\./);
  });

  it("la cabecera explica el cambio: Pages no se publica y la vuelta atrás es dist.prev en el VPS", () => {
    const yml = read(CI_FILE);
    expect(yml).toMatch(/dist\.prev/);
    expect(yml).toMatch(/rollback|rolling back/i);
    expect(yml).toMatch(/Pages/);
    expect(yml).toMatch(/no longer/i);
  });

  it("ningún workflow del repo publica en Pages a mano", () => {
    const archivos = readdirSync(join(ROOT, WORKFLOWS)).filter((nombre) => /\.ya?ml$/.test(nombre));
    expect(archivos.length).toBeGreaterThan(0);
    for (const nombre of archivos) {
      const yml = read(join(WORKFLOWS, nombre));
      expect(yml, `${nombre}: volvió wrangler`).not.toMatch(/wrangler/i);
      expect(yml, `${nombre}: volvió un "pages deploy"`).not.toMatch(/pages deploy/i);
    }
  });

  it("los tres workflows de Pages que quedaron muertos ya no están", () => {
    for (const rel of WORKFLOWS_MUERTOS) {
      expect(existsSync(join(ROOT, rel)), `${rel} sigue en el repo`).toBe(false);
    }
  });
});
