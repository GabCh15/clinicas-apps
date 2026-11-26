import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";

/**
 * La consola de operación del VPS (`ops.yml`) es una lista cerrada de tareas.
 *
 * Convivían dos convenciones: unas tareas despachaban a `scripts/ops/<tarea>.sh`
 * y otras llevaban el cuerpo inline. Este test fija una sola:
 *
 *   - la opción `tarea` es exactamente el conjunto de ramas del `case`, sin
 *     opciones huérfanas ni ramas que nadie pueda lanzar;
 *   - las tareas grandes viven en su script, y la rama sólo despacha;
 *   - todo script citado existe, vive en `scripts/ops/` y pasa `bash -n`;
 *   - los scripts comparten forma (shebang, `set -euo pipefail`, sin la
 *     indentación heredada del `run:` ni finales de línea CRLF, que rompen el
 *     propio `set` al llegar por `bash -s`);
 *   - `estado` reporta también lo que vive en `/srv/otros`, para que no mienta
 *     por omisión.
 *
 * No toca ningún servidor: todo es texto y `bash -n`.
 */
const ROOT = process.cwd();
const OPS = ".github/workflows/ops.yml";
const SCRIPTS = "scripts/ops";

interface OpsStep {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
}

interface OpsWorkflow {
  on?: {
    workflow_dispatch?: {
      inputs?: { tarea?: { options?: string[]; type?: string; required?: boolean } };
    };
  };
  jobs?: Record<string, { steps?: OpsStep[] }>;
}

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function opsWorkflow(): OpsWorkflow {
  return parseYaml(read(OPS)) as OpsWorkflow;
}

/** Todo el shell de la consola, en un solo texto (las ramas del `case` incluidas). */
function opsRun(): string {
  return Object.values(opsWorkflow().jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .map((step) => step.run ?? "")
    .join("\n");
}

/** Las tareas que el dueño puede lanzar, tal cual las declara el workflow. */
function tareas(): string[] {
  return opsWorkflow().on?.workflow_dispatch?.inputs?.tarea?.options ?? [];
}

interface Rama {
  tarea: string;
  cuerpo: string;
}

/**
 * Ramas del `case "$TAREA"`. El YAML desindenta el bloque `run:`, así que la
 * etiqueta de cada rama queda a dos espacios exactos: eso es justamente la
 * convención que este test vigila (misma sangría, misma forma de despachar).
 * El cuerpo es lo que sigue a la etiqueta; el `;;` puede cerrar en su propia
 * línea o al final del despacho, que es como lo escribe `ops.yml`.
 */
function ramas(): Rama[] {
  const run = opsRun();
  const inicio = run.search(/^case "\$TAREA" in$/m);
  expect(inicio, `falta el case "$TAREA" en ${OPS}`).toBeGreaterThanOrEqual(0);
  const lineas = run.slice(inicio).split("\n").slice(1);
  const lista: Rama[] = [];
  let abierta: Rama | null = null;
  for (const linea of lineas) {
    if (/^esac$/.test(linea)) break;
    if (abierta) {
      const cierra = linea.trimEnd().endsWith(";;");
      abierta.cuerpo += `${cierra ? linea.trim().slice(0, -2) : linea}\n`;
      if (cierra) abierta = null;
      continue;
    }
    const abre = /^ {2}([a-z0-9*-]+)\)\s*(.*)$/.exec(linea);
    if (!abre) continue;
    const resto = abre[2].trim();
    const rama: Rama = { tarea: abre[1], cuerpo: "" };
    lista.push(rama);
    if (resto.endsWith(";;")) {
      rama.cuerpo = `${resto.slice(0, -2).trim()}\n`;
    } else {
      if (resto !== "") rama.cuerpo = `${resto}\n`;
      abierta = rama;
    }
  }
  // El comodín `*)` no es una tarea lanzable.
  return lista.filter((rama) => rama.tarea !== "*");
}

/** Scripts de `scripts/ops/` a los que despacha una rama (o el workflow entero). */
function despachos(texto: string): string[] {
  return [...texto.matchAll(/scripts\/ops\/[a-z0-9-]+\.sh/g)].map((m) => m[0]);
}

/** El cuerpo real de una tarea: su script si despacha, o la rama si es corta. */
function cuerpoDe(tarea: string): string {
  const rama = ramas().find((r) => r.tarea === tarea);
  expect(rama, `falta la rama ${tarea} en ${OPS}`).toBeDefined();
  const destino = despachos(rama!.cuerpo)[0];
  return destino ? read(destino) : rama!.cuerpo;
}

/** Líneas que hacen algo: sin comentarios, sin blancos y sin cerrar la rama. */
function efectivas(cuerpo: string): string[] {
  return cuerpo
    .split("\n")
    .map((linea) => linea.trim())
    .filter((linea) => linea !== "" && !linea.startsWith("#") && linea !== ";;");
}

describe("ops.yml: la lista cerrada de tareas", () => {
  it("las opciones son exactamente las ramas del case (ni sobras ni faltas)", () => {
    const opciones = tareas();
    const nombres = ramas().map((rama) => rama.tarea);
    // Un repetido pasaría desapercibido al comparar conjuntos.
    expect(new Set(opciones).size, "hay tareas repetidas en la lista").toBe(opciones.length);
    expect(new Set(nombres).size, "hay ramas repetidas en el case").toBe(nombres.length);
    expect([...opciones].sort()).toEqual([...nombres].sort());
  });

  it("sigue siendo una lista cerrada: nada de shell libre como tarea", () => {
    expect(tareas().filter((tarea) => !/^[a-z0-9-]+$/.test(tarea))).toEqual([]);
  });

  it("las tareas grandes viven en su script y la rama sólo despacha", () => {
    const porTarea = new Map(ramas().map((rama) => [rama.tarea, rama.cuerpo]));
    for (const tarea of ["caddy-sync", "otros-deploy-key", "laurachvs-service", "env-parity", "panel-service-role"]) {
      const cuerpo = porTarea.get(tarea);
      expect(cuerpo, `falta la rama ${tarea}`).toBeDefined();
      expect(cuerpo, tarea).toContain(`scripts/ops/${tarea}.sh`);
      // Una sola línea efectiva: el despacho. El resto es comentario o `;;`.
      expect(efectivas(cuerpo!), `${tarea} sigue llevando su cuerpo inline`).toHaveLength(1);
    }
  });
});

describe("ops.yml: cada despacho tiene su script", () => {
  it("toda tarea que despacha a scripts/ops/<x>.sh encuentra el archivo", () => {
    const referencias = ramas().flatMap((rama) =>
      despachos(rama.cuerpo).map((ruta) => ({ tarea: rama.tarea, ruta })),
    );
    expect(referencias.length).toBeGreaterThan(0);
    for (const { tarea, ruta } of referencias) {
      expect(existsSync(join(ROOT, ruta)), `la tarea ${tarea} despacha a ${ruta}, que no existe`).toBe(true);
    }
  });

  it("ninguna tarea despacha a un script inexistente, y todos pasan `bash -n`", () => {
    const rutas = [...new Set(despachos(opsRun()))];
    expect(rutas.length).toBeGreaterThan(0);
    for (const ruta of rutas) {
      expect(existsSync(join(ROOT, ruta)), `${OPS} cita ${ruta}, que no existe`).toBe(true);
      const resultado = spawnSync("bash", ["-n", join(ROOT, ruta)], { encoding: "utf8" });
      expect(resultado.status, `${ruta}: ${resultado.stderr}`).toBe(0);
    }
  });
});

describe("scripts/ops: todos los cuerpos se leen igual", () => {
  const archivos = readdirSync(join(ROOT, SCRIPTS))
    .filter((nombre) => nombre.endsWith(".sh"))
    .sort();

  it("hay scripts que revisar", () => {
    expect(archivos.length).toBeGreaterThan(0);
  });

  it("cada script arranca con shebang de bash y activa `set -euo pipefail`", () => {
    for (const nombre of archivos) {
      const texto = read(join(SCRIPTS, nombre));
      // Una tarea que falla a la mitad tiene que parar, no seguir escribiendo.
      expect(texto.startsWith("#!/usr/bin/env bash\n"), `${nombre}: falta el shebang`).toBe(true);
      expect(texto, `${nombre}: falta set -euo pipefail`).toContain("set -euo pipefail");
    }
  });

  it("ninguno arrastra la indentación del `run:` de ops.yml", () => {
    for (const nombre of archivos) {
      const sangradas = read(join(SCRIPTS, nombre))
        .split("\n")
        .filter((linea) => /^ {12,}\S/.test(linea));
      expect(sangradas, `${nombre}: ${sangradas[0] ?? ""}`).toEqual([]);
    }
  });

  it("ninguno usa CRLF: al llegar por `bash -s` un \\r rompe el propio `set`", () => {
    for (const nombre of archivos) {
      expect(read(join(SCRIPTS, nombre)), `${nombre} tiene finales de línea CRLF`).not.toContain("\r");
    }
  });
});

describe("ops.yml: la tarea estado no miente por omisión", () => {
  const estado = cuerpoDe("estado");

  it("revisa las clínicas, el panel y los servicios de /srv/otros", () => {
    expect(estado).toContain("systemctl is-active");
    expect(estado).toContain("clinica-*.service");
    expect(estado).toContain("panel-publiparadentistas.service");
    // Los dos que no empiezan por `clinica-`: sin nombrarlos, no aparecen.
    expect(estado).toContain("laurachvs.service");
    expect(estado).toContain("fades-form.service");
    // Y cualquier sitio nuevo de /srv/otros aparece sin tocar el workflow.
    expect(estado).toContain("/srv/otros");
  });

  it("sólo reporta: no reinicia nada ni imprime valores de entorno", () => {
    expect(estado).not.toMatch(/systemctl\s+(restart|reload|start|stop|enable|disable)/);
    expect(estado).not.toMatch(/\btee\b/);
    expect(estado).not.toMatch(/\b(?:cat|cut|sed|grep)\b[^\n]*\.env\b/);
    expect(estado).not.toMatch(/secrets\./);
  });
});
