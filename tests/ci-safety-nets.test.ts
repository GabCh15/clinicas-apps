import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

/**
 * Red de seguridad: CI mínimo en cada push (solo job `test`).
 * Decisión del usuario (2026-09-25): solo CI en cada push; smoke programado
 * y gate de deploy aparcados. El pixel queda como núcleo protegido.
 * Si algún día se quiere smoke/gate, se recupera de git.
 *
 * Guard estructural: si alguien borra o vacía ci.yml, o rompe el job test,
 * la suite falla en rojo en lugar de quedarse sin red de seguridad.
 */
const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("red de seguridad: CI mínimo en cada push", () => {
  const CI = ".github/workflows/ci.yml";

  it("existe .github/workflows/ci.yml", () => {
    expect(() => read(CI)).not.toThrow();
  });

  it("corre en cada push con Node 22 + npm ci + npm test", () => {
    const yml = read(CI);
    expect(yml).toMatch(/on:\s*\n\s*push/);
    expect(yml).toMatch(/node-version:\s*["']?22/);
    expect(yml).toMatch(/npm ci/);
    expect(yml).toMatch(/npm test/);
  });

  it("el job test existe y corre npm test (rojo si la suite falla)", () => {
    const doc = parseYaml(read(CI)) as {
      jobs?: Record<string, { steps?: Array<Record<string, unknown>> }>;
    };
    const test = doc.jobs?.["test"];
    expect(test).toBeDefined();
    const steps = test?.steps ?? [];
    const runs = steps.map((s) => String(s.run ?? "")).join("\n");
    expect(runs).toMatch(/npm test/);
  });

  it("no hay job de deploy (aparcado: se recupera de git si se quiere)", () => {
    const doc = parseYaml(read(CI)) as {
      jobs?: Record<string, unknown>;
    };
    expect(doc.jobs?.["deploy"]).toBeUndefined();
  });

  it("no hay smoke programado (aparcado: se recupera de git si se quiere)", () => {
    expect(() => read(".github/workflows/smoke.yml")).toThrow();
    expect(() => read("tests/e2e/smoke-prod.spec.ts")).toThrow();
  });
});
