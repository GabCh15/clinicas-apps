import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * T3 · Qué clínicas hay que desplegar para un push dado.
 *
 * `scripts/clinicas-afectadas.mjs` convierte `git diff --name-only` en la lista
 * de clínicas afectadas, o en `ALL` / `NONE`. La regla de oro es asimétrica:
 * desplegar de más cuesta segundos, desplegar de menos deja un sitio sirviendo
 * el build viejo y no se ve en ningún log. Por eso cada caso dudoso tiene que
 * caer en `ALL`, y el test lo comprueba por la interfaz pública (stdout del
 * script), no por sus funciones internas.
 *
 * Las clínicas no se duplican en el script: salen de `CLINICS=(…)` en
 * `scripts/deploy-vps.sh`. Varios casos comparan contra esa misma lista leída
 * del despliegue, así que si alguien añade una clínica allí y se olvida acá, el
 * test lo dice.
 */
const ROOT = process.cwd();
const SCRIPT = join(ROOT, "scripts", "clinicas-afectadas.mjs");
const DEPLOY = join(ROOT, "scripts", "deploy-vps.sh");

const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

/** Las clínicas desplegables, leídas del script de despliegue (no copiadas). */
const CLINICS = /^[ \t]*CLINICS=\(([^)]*)\)/m
  .exec(readFileSync(DEPLOY, "utf8"))![1]
  .split(/\s+/)
  .filter(Boolean);

interface Run {
  stdout: string;
  stderr: string;
  status: number | null;
  /** stdout troceado en líneas no vacías. */
  lines: string[];
}

function run(files: string[], modo: "stdin" | "argv"): Run {
  const res =
    modo === "stdin"
      ? spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", input: files.join("\n") + "\n" })
      : spawnSync(process.execPath, [SCRIPT, ...files], { encoding: "utf8" });
  const stdout = res.stdout ?? "";
  return {
    stdout,
    stderr: res.stderr ?? "",
    status: res.status,
    lines: stdout.split("\n").filter((l) => l !== ""),
  };
}

/** Respuesta del script para una lista de archivos (por stdin, como el workflow). */
function afectadas(...files: string[]): string[] {
  const res = run(files, "stdin");
  expect(res.status, res.stderr).toBe(0);
  return res.lines;
}

describe("clinicas-afectadas: la tabla de casos", () => {
  it("una clínica propia (src/clinics/<clínica>/**) despliega sólo esa clínica", () => {
    expect(afectadas("src/clinics/goi/implantes.astro")).toEqual(["goi"]);
    expect(afectadas("src/clinics/kp-dental/theme.css")).toEqual(["kp-dental"]);
  });

  it("una página de slug propio resuelve la clínica por el mapa real (SLUGS_BY_CLINIC)", () => {
    expect(afectadas("src/pages/alineadores.astro")).toEqual(["goi"]);
    expect(afectadas("src/pages/carmona.astro")).toEqual(["fades"]);
    expect(afectadas("src/pages/vuelta-cole.astro")).toEqual(["sanchez-arranz"]);
    expect(afectadas("src/pages/preguntas.astro")).toEqual(["trinidad-fonolla"]);
    expect(afectadas("src/pages/navidad-preguntas.astro")).toEqual(["barbara-lizaur"]);
  });

  it("una página dedicada `<slug>-<variante>` usa la convención de nombres y el gate de la clínica", () => {
    expect(afectadas("src/pages/moratalaz-financiacion.astro")).toEqual(["kp-dental"]);
    expect(afectadas("src/pages/profesiones-moratalaz.astro")).toEqual(["kp-dental"]);
    expect(afectadas("src/pages/av-asturias-financiacion.astro")).toEqual(["kp-dental"]);
  });

  it("un archivo compartido (layout, index, [slug], api) despliega las nueve", () => {
    expect(afectadas("src/pages/index.astro")).toEqual(["ALL"]);
    expect(afectadas("src/pages/[slug].astro")).toEqual(["ALL"]);
    expect(afectadas("src/layouts/LandingLayout.astro")).toEqual(["ALL"]);
    expect(afectadas("src/pages/api/lead.ts")).toEqual(["ALL"]);
    expect(afectadas("functions/api/_lib/sheetContract.ts")).toEqual(["ALL"]);
    expect(afectadas("astro.config.mjs")).toEqual(["ALL"]);
  });

  it("un archivo nuevo desconocido en src/pages es una duda: las nueve", () => {
    expect(afectadas("src/pages/landing-que-no-existe-todavia.astro")).toEqual(["ALL"]);
    // Y no un subconjunto «por si acaso»: la regla es desplegar de más.
    expect(afectadas("src/pages/landing-nueva.astro", "src/clinics/goi/implantes.astro")).toEqual([
      "ALL",
    ]);
  });

  it("una página que sirven dos clínicas es una duda: las nueve", () => {
    // navidad es de GOI y de Bárbara Lizaur (SLUGS_BY_CLINIC).
    expect(afectadas("src/pages/navidad.astro")).toEqual(["ALL"]);
    // estetica es de GOI y de Sánchez Arranz, y además es landing declarada.
    expect(afectadas("src/pages/estetica.astro")).toEqual(["ALL"]);
  });

  it("un cambio de manifiesto afecta a las nueve", () => {
    expect(afectadas("package.json")).toEqual(["ALL"]);
    expect(afectadas("package-lock.json")).toEqual(["ALL"]);
  });

  it("sólo docs, tests o workflow no despliegan nada (NONE)", () => {
    expect(afectadas("docs/deploy-servidor.md")).toEqual(["NONE"]);
    expect(
      afectadas("tests/deploy-vps-probe.test.ts", ".github/workflows/deploy-vps.yml", "README.md"),
    ).toEqual(["NONE"]);
    expect(afectadas(".tmp/notas.md")).toEqual(["NONE"]);
  });

  it("una lista vacía (o un diff sin nombres) despliega las nueve", () => {
    expect(afectadas()).toEqual(["ALL"]);
    expect(run([], "stdin").lines).toEqual(["ALL"]);
    // Un salto de línea suelto no es un archivo.
    const vacio = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", input: "\n\n" });
    expect((vacio.stdout ?? "").trim()).toBe("ALL");
  });

  it("los archivos ignorables no ensucian un cambio real", () => {
    expect(
      afectadas("src/clinics/goi/implantes.astro", "tests/goi.test.ts", "docs/nota.md"),
    ).toEqual(["goi"]);
    expect(afectadas(".github/workflows/deploy-vps.yml", "src/pages/carmona.astro")).toEqual([
      "fades",
    ]);
  });

  it("varias clínicas se listan en el orden de CLINICS del despliegue", () => {
    const salida = afectadas(
      "src/clinics/kp-dental/theme.css",
      "src/clinics/goi/implantes.astro",
      "src/pages/carmona.astro",
    );
    expect(salida).toEqual(CLINICS.filter((c) => ["goi", "fades", "kp-dental"].includes(c)));
  });

  it("las nueve clínicas salen en el orden de CLINICS (la lista no se duplica aquí)", () => {
    const archivos = CLINICS.map((c) => `src/clinics/${c}/implantes.astro`);
    expect(afectadas(...archivos)).toEqual(CLINICS);
    expect(CLINICS).toHaveLength(9);
  });

  it("src/clinics/_template es andamiaje, no una clínica: las nueve", () => {
    expect(afectadas("src/clinics/_template/implantes.astro")).toEqual(["ALL"]);
  });

  it("acepta la lista por argv igual que por stdin", () => {
    expect(run(["src/pages/sonrisa.astro"], "argv").lines).toEqual(["trinidad-fonolla"]);
    expect(run(["docs/x.md"], "argv").lines).toEqual(["NONE"]);
  });

  it("el diagnóstico va por stderr y stdout queda limpio para el workflow", () => {
    const res = run(["src/clinics/goi/implantes.astro"], "stdin");
    expect(res.stdout).toBe("goi\n");
    expect(res.stderr).toContain("goi");
    const todo = run(["src/pages/index.astro"], "stdin");
    expect(todo.stdout).toBe("ALL\n");
    // El motivo va a stderr: index.astro no es de ninguna clínica en concreto.
    expect(todo.stderr).toContain("no se puede atribuir");
    const nada = run(["docs/x.md"], "stdin");
    expect(nada.stdout).toBe("NONE\n");
  });

  it("--help explica las tres respuestas sin tocar el despliegue", () => {
    const help = spawnSync(process.execPath, [SCRIPT, "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("ALL");
    expect(help.stdout).toContain("NONE");
    expect(help.stdout).toContain("stdin");
  });

  it("si la lista de clínicas no se puede leer, responde ALL (nunca un subconjunto)", () => {
    // Copia del script y del despliegue en un árbol de mentira, con el
    // despliegue sin `CLINICS=(…)`: el script no puede atribuir nada.
    const dir = mkdtempSync(join(tmpdir(), "clinicas-afectadas-"));
    scratch.push(dir);
    const scripts = join(dir, "scripts");
    mkdirSync(scripts, { recursive: true });
    cpSync(SCRIPT, join(scripts, "clinicas-afectadas.mjs"));
    writeFileSync(join(scripts, "deploy-vps.sh"), "#!/usr/bin/env bash\n# sin CLINICS\n");
    const res = spawnSync(process.execPath, [join(scripts, "clinicas-afectadas.mjs")], {
      encoding: "utf8",
      input: "src/clinics/goi/implantes.astro\n",
    });
    expect(res.status).toBe(0);
    expect((res.stdout ?? "").trim()).toBe("ALL");
    expect(res.stderr ?? "").toContain("CLINICS");
  });
});
