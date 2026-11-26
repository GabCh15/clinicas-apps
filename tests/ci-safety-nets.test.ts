import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

/**
 * Gate de deploy: NADA se despliega a Cloudflare si el CI está en rojo.
 * Decisión firme del usuario (2026-09-25) + simplificación máxima:
 *
 * - Job `deploy` con `needs: test` + solo en `main`.
 * - Deploy secuencial explícito por clínica (goi, dentalara, sanchez-arranz)
 *   vía wrangler-action, sin wrangler local ni package.json.
 *   fades SÍ se despliega desde 2026-10-13 (parciales + adapter + píxel real).
 *   template NO se despliega: molde sin proyecto Pages.
 * - Nombre de proyecto Pages DERIVADO: `clinica-$CLINIC` (convención
 *   `clinica-<clinic>`). Sin vars CLOUDFLARE_PROJECT_*.
 * - El píxel se resuelve desde el código (src/config/clinic.ts PIXEL_IDS):
 *   sin secrets PIXEL_ID_* en el workflow.
 * - Únicos secrets necesarios: CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID.
 * - Runtime (SHEET_ID_*, GOOGLE_SA_JSON) queda en el dashboard de Pages.
 * - Cero secretos literales en el repo.
 */
const ROOT = process.cwd();

const CLINICS = [
  "goi",
  "dentalara",
  "sanchez-arranz",
  "fades",
  "doctor-touron",
  "barbara-lizaur",
  "trinidad-fonolla",
  "kp-dental",
  "lahera-dental",
] as const;

// Presente en el código pero SIN proyecto Pages: no se despliega.
const NOT_DEPLOYED = ["template"] as const;

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

interface CiDoc {
  jobs?: Record<
    string,
    {
      needs?: string | string[];
      if?: string;
      steps?: Array<Record<string, unknown>>;
    }
  >;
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
    const doc = parseYaml(read(CI)) as CiDoc;
    const test = doc.jobs?.["test"];
    expect(test).toBeDefined();
    const steps = test?.steps ?? [];
    const runs = steps.map((s) => String(s.run ?? "")).join("\n");
    expect(runs).toMatch(/npm test/);
  });
});

describe("gate de deploy: solo verde a main llega a Cloudflare", () => {
  const CI = ".github/workflows/ci.yml";

  function doc(): CiDoc {
    return parseYaml(read(CI)) as CiDoc;
  }

  function deployText(): string {
    const deploy = doc().jobs?.["deploy"];
    expect(deploy).toBeDefined();
    return JSON.stringify(deploy);
  }

  it("existe el job deploy", () => {
    expect(doc().jobs?.["deploy"]).toBeDefined();
  });

  it("deploy depende del job test (needs: test)", () => {
    const deploy = doc().jobs?.["deploy"];
    const needs = deploy?.needs;
    const list = Array.isArray(needs) ? needs : [needs];
    expect(list).toContain("test");
  });

  it("deploy solo corre en main", () => {
    const deploy = doc().jobs?.["deploy"];
    expect(String(deploy?.if ?? "")).toMatch(/refs\/heads\/main/);
  });

  it("despliega una vez por clínica, en paralelo; template queda fuera del deploy", () => {
    const text = deployText();
    // Un trabajo por clínica: la lista del matrix es la fuente de verdad.
    expect(text).toMatch(/"matrix"/);
    for (const clinic of CLINICS) {
      expect(text, clinic).toContain(`"${clinic}"`);
    }
    // template es molde sin proyecto Pages: no se compila ni se despliega.
    for (const clinic of NOT_DEPLOYED) {
      expect(text, clinic).not.toContain(`"${clinic}"`);
    }
    // Se compila con el CLINIC de la matriz, no con uno escrito a mano.
    expect(text).toMatch(/CLINIC=\$\{\{ matrix\.clinic \}\}/);
  });

  it("deriva el proyecto Pages como clinica-<clinic> (sin vars CLOUDFLARE_PROJECT_*)", () => {
    const text = deployText();
    // El proyecto sale del CLINIC de la matriz: un solo sitio que mantiene el par.
    expect(text).toContain("clinica-${{ matrix.clinic }}");
    expect(text).toMatch(/CLINIC=\$\{\{ matrix\.clinic \}\}/);
    expect(text).not.toMatch(/vars\.CLOUDFLARE_PROJECT_/);
  });

  it("el píxel viene del código: sin secrets PIXEL_ID_* en el workflow", () => {
    const text = deployText();
    expect(text).not.toMatch(/secrets\.PIXEL_ID_/);
  });

  it("solo necesita 2 secrets: CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID", () => {
    const yml = read(CI);
    const refs = [...yml.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]);
    const unique = [...new Set(refs)].sort();
    expect(unique).toEqual(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]);
  });

  it("sin secretos literales en el repo (solo referencias secrets.*)", () => {
    const yml = read(CI);
    // Prohíbe patrones típicos de secreto hardcodeado; las referencias
    // ${{ secrets.X }} están permitidas.
    expect(yml).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/); // JWT / SA JSON
    expect(yml).not.toMatch(/AIza[A-Za-z0-9_-]{10,}/); // Google API key
    expect(yml).not.toMatch(/ghp_[A-Za-z0-9]{10,}/); // GitHub PAT
    expect(yml).not.toMatch(/CLOUDFLARE_API_TOKEN\s*:\s*[^$\s]/);
    expect(yml).not.toMatch(/GOOGLE_SA_JSON\s*:\s*["'{]/);
  });
});
