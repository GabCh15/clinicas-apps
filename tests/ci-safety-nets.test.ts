import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
const CI_FILE = ".github/workflows/ci.yml";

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

  it("despliega las 9 clínicas a su proyecto clinica-<clinic>", () => {
    // (c) Las clínicas con proyecto Pages siguen en la matriz y se despliegan
    // con el mismo comando que se usaba antes del arreglo.
    const step = deployStep();
    expect(String(step.with?.command ?? "")).toContain(
      "pages deploy dist --project-name clinica-${{ matrix.clinic }}",
    );
    expect(deployText()).toContain('"lahera-dental"');
    for (const clinic of CLINICS) {
      expect(deployText(), clinic).toContain(`"${clinic}"`);
    }
  });
});

/**
 * Proyecto Pages inexistente: desde la migración al VPS, Pages es sólo la red
 * de seguridad para poder revertir. Un sitio nuevo no tiene nada que revertir,
 * así que la ausencia de su proyecto no puede romper el build de nadie.
 *
 * Los tests ejecutan el `run:` real del paso que detecta el proyecto (extraído
 * del propio `ci.yml`, no una copia a mano) con un `curl` de mentira: el cuerpo
 * y el status de la API los pone el test, así que no hay red ni token.
 */
const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

interface Step {
  id?: string;
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
}

function deploySteps(): Step[] {
  const doc = parseYaml(read(CI_FILE)) as CiDoc & {
    jobs?: Record<string, { steps?: Step[] }>;
  };
  return doc.jobs?.["deploy"]?.steps ?? [];
}

/** Paso que consulta la API antes de desplegar. */
function detectionStep(): Step {
  const step = deploySteps().find((s) => s.id === "pages_project");
  expect(step, "deploy necesita el paso `id: pages_project`").toBeDefined();
  expect(typeof step?.run, "el paso de detección corre un script").toBe("string");
  return step!;
}

/** Paso que publica en Pages. */
function deployStep(): Step {
  const step = deploySteps().find((s) => String(s.uses ?? "").includes("wrangler-action"));
  expect(step, "deploy necesita el paso de wrangler-action").toBeDefined();
  return step!;
}

interface GateResult {
  status: number;
  stdout: string;
  stderr: string;
  /** Contenido de $GITHUB_OUTPUT: lo que el job ve de verdad. */
  outputs: string;
  /** Argumentos con los que el script llamó a curl. */
  calls: string[];
}

const LISTA_CON_PROYECTO = JSON.stringify({
  success: true,
  errors: [],
  result: [{ name: "clinica-goi" }, { name: "clinica-lahera-dental" }],
});

const LISTA_SIN_PROYECTO = JSON.stringify({
  success: true,
  errors: [],
  result: [{ name: "clinica-goi" }, { name: "clinica-kp-dental" }],
});

function runGate(opts: {
  status?: string;
  body?: string;
  curlFails?: boolean;
  clinic?: string;
}): GateResult {
  const dir = mkdtempSync(join(tmpdir(), "ci-pages-project-"));
  scratch.push(dir);
  const posix = (p: string) => p.replace(/\\/g, "/");
  const outputsFile = posix(join(dir, "github-output"));
  const callsFile = posix(join(dir, "curl-calls"));
  const bodyFile = posix(join(dir, "api-body.json"));
  writeFileSync(outputsFile, "");
  writeFileSync(callsFile, "");
  writeFileSync(bodyFile, opts.body ?? "");

  // El script del workflow, tal cual está en ci.yml.
  writeFileSync(join(dir, "step.sh"), detectionStep().run ?? "");

  const harness = join(dir, "harness.sh");
  writeFileSync(
    harness,
    [
      "set -uo pipefail",
      "curl() {",
      `  printf '%s\\n' "$*" >> '${callsFile}'`,
      '  local out="" prev=""',
      '  for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done',
      ...(opts.curlFails
        ? ["  return 7"]
        : [`  [ -n "$out" ] && cat '${bodyFile}' > "$out"`, `  printf '%s' '${opts.status ?? "200"}'`]),
      "}",
      `source '${posix(join(dir, "step.sh"))}'`,
      'echo "STEP_TERMINO"',
      "",
    ].join("\n"),
  );

  const res = spawnSync("bash", [posix(harness)], {
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_OUTPUT: outputsFile,
      TMPDIR: posix(dir),
      CLINIC: opts.clinic ?? "lahera-dental",
      CLOUDFLARE_API_TOKEN: "token-de-prueba",
      CLOUDFLARE_ACCOUNT_ID: "cuenta-de-prueba",
    },
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    outputs: readFileSync(outputsFile, "utf8"),
    calls: readFileSync(callsFile, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== ""),
  };
}

describe("clínica sin proyecto Pages: aviso, no rojo", () => {
  it("(a) la clínica sin proyecto no rompe el run: ::notice:: y se salta el deploy", () => {
    const r = runGate({ status: "200", body: LISTA_SIN_PROYECTO });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("::notice::");
    // El aviso dice qué falta y por qué no es fatal.
    expect(r.stdout).toContain("clinica-lahera-dental");
    expect(r.stdout).toMatch(/red de seguridad/);
    expect(r.stdout).not.toContain("::error::");
    // El paso siguiente (el deploy) se lo salta el `if:` del job.
    expect(r.outputs.trim()).toBe("exists=false");
  });

  it("consulta el proyecto por nombre contra el account del repo", () => {
    const r = runGate({ status: "200", body: LISTA_SIN_PROYECTO });
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]).toContain("/accounts/cuenta-de-prueba/pages/projects");
    // La lista completa: «no existe» se lee del cuerpo, no de un mensaje de error.
    expect(r.calls[0]).toContain("per_page=10");
    expect(r.calls[0]).toContain("page=1");
    expect(r.calls[0]).toContain("Bearer token-de-prueba");
  });
});

describe("clínica con proyecto Pages: se despliega igual que hoy", () => {
  it("(c) proyecto encontrado: sin aviso y el deploy corre", () => {
    const r = runGate({ status: "200", body: LISTA_CON_PROYECTO });
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("::notice::");
    expect(r.outputs.trim()).toBe("exists=true");
  });

  it("(c) el job sólo publica si el proyecto existe", () => {
    expect(String(deployStep().if ?? "")).toMatch(/steps\.pages_project\.outputs\.exists\s*==\s*'true'/);
  });
});

describe("cualquier otro error de la API sigue en rojo", () => {
  it("(b) 401/403/429/500 no se confunden con «el proyecto no existe»", () => {
    for (const status of ["401", "403", "429", "500"]) {
      const r = runGate({ status, body: LISTA_SIN_PROYECTO });
      expect(r.status, `status ${status}`).not.toBe(0);
      expect(r.stdout, `status ${status}`).toContain("::error::");
      expect(r.stdout, `status ${status}`).not.toContain("::notice::");
      // Un run rechazado no deja salida a medias.
      expect(r.outputs.trim(), `status ${status}`).toBe("");
    }
  });

  it("(b) 200 con success:false (permisos/token) sigue fallando", () => {
    const r = runGate({
      status: "200",
      body: JSON.stringify({
        success: false,
        errors: [{ code: 9109, message: "Unauthorized to access requested resource" }],
        result: null,
      }),
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain("::error::");
    expect(r.outputs.trim()).toBe("");
  });

  it("(b) si la API no contesta (curl falla), el run falla", () => {
    const r = runGate({ curlFails: true });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain("::error::");
    expect(r.outputs.trim()).toBe("");
  });
});

describe("la detección no lee mensajes de wrangler", () => {
  it("pregunta a la API antes de desplegar, sin grep sobre la salida de wrangler", () => {
    const step = detectionStep();
    const run = String(step.run ?? "");
    // La detección consulta la API: no despliega ni interpreta la salida de
    // nadie, así que no puede romperse por un cambio de redacción de wrangler.
    expect(run).not.toMatch(/pages deploy/);
    expect(run).not.toMatch(/grep/);
    expect(run).not.toMatch(/wrangler-action/);
    expect(run).toContain("/pages/projects");
    // Y en todo el workflow no hay ningún grep de «project not found».
    const yml = read(CI_FILE);
    expect(yml).not.toMatch(/project not found/i);
    expect(yml).not.toMatch(/grep[^\n]*wrangler/i);
  });
});
