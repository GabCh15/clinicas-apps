import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  ADAPTERS,
  adapterFor,
  genericSheetAdapter,
} from "../functions/api/adapters/registry";
import { adapterFor as routeAdapterFor } from "../src/pages/api/lead";
import { goiAdapter } from "../functions/api/adapters/goi";
import { sanchezArranzAdapter } from "../functions/api/adapters/sanchez-arranz";
import { dentalaraAdapter } from "../functions/api/adapters/dentalara";
import { fadesAdapter } from "../functions/api/adapters/fades";
import { doctorTouronAdapter } from "../functions/api/adapters/doctor-touron";
import { barbaraLizaurAdapter } from "../functions/api/adapters/barbara-lizaur";
import { trinidadFonollaAdapter } from "../functions/api/adapters/trinidad-fonolla";
import { kpDentalAdapter } from "../functions/api/adapters/kp-dental";
import { laheraDentalAdapter } from "../functions/api/adapters/lahera-dental";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * T4 · Un solo registro de adaptadores.
 *
 * El mapa vivía dentro de `src/pages/api/lead.ts` y no había ninguna garantía
 * de que el módulo del borde (`functions/api/*`) resolviera el mismo adaptador
 * para cada clínica: un adaptador nuevo en un lado y no en el otro sólo se
 * descubría en producción, con el lead cayendo en el genérico.
 *
 * Estos tests fallan si los dos lados dejan de coincidir: si un adaptador
 * existe como módulo y falta en el registro, si el registro tiene una clave
 * sin módulo, si las claves no son exactamente las clínicas desplegables, si
 * aparece un segundo mapa en cualquier otro archivo, o si la ruta HTTP resuelve
 * un objeto distinto del registrado.
 */
const ROOT = process.cwd();
const ADAPTERS_DIR = "functions/api/adapters";

/** Módulos que NO son un adaptador de clínica. */
const NOT_ADAPTERS = new Set([
  "base", // contrato + baseAdapter
  "registry", // el registro único (no es un adaptador)
  "sheets", // cliente Sheets
  "sheets-columns", // mapa de columnas
  "template", // molde sin proyecto: no se despliega ni se registra
]);

const EXPECTED = {
  goi: goiAdapter,
  "sanchez-arranz": sanchezArranzAdapter,
  dentalara: dentalaraAdapter,
  fades: fadesAdapter,
  "doctor-touron": doctorTouronAdapter,
  "barbara-lizaur": barbaraLizaurAdapter,
  "trinidad-fonolla": trinidadFonollaAdapter,
  "kp-dental": kpDentalAdapter,
  "lahera-dental": laheraDentalAdapter,
} as const;

/** Slugs de clínica que tienen un módulo de adaptador en `functions/api/adapters`. */
function adapterModules(): string[] {
  return readdirSync(join(ROOT, ADAPTERS_DIR))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => file.slice(0, -".ts".length))
    .filter((slug) => !NOT_ADAPTERS.has(slug))
    .sort();
}

/** Clínicas permitidas, leídas de `ALLOWED_CLINICS` (no se exporta a propósito). */
function allowedClinics(): string[] {
  const source = readFileSync(join(ROOT, "src/config/clinic.ts"), "utf8");
  const match = /const ALLOWED_CLINICS = \[([\s\S]*?)\] as const;/.exec(source);
  expect(match, "src/config/clinic.ts debe declarar ALLOWED_CLINICS").not.toBeNull();
  return [...match![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
}

/** Todos los .ts de `src/` y `functions/` (sin node_modules): busca mapas duplicados. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("registro único de adaptadores", () => {
  it("el registro tiene exactamente un adaptador por módulo, sin sobras ni faltantes", () => {
    expect(Object.keys(ADAPTERS).sort()).toEqual(adapterModules());
  });

  it("las claves son las clínicas desplegables: las permitidas menos `template`", () => {
    const deployable = allowedClinics().filter((slug) => slug !== "template");
    expect(Object.keys(ADAPTERS).sort()).toEqual(deployable);
  });

  it("cada entrada es el adaptador que exporta su módulo (misma identidad)", () => {
    for (const [clinic, adapter] of Object.entries(EXPECTED)) {
      expect(ADAPTERS[clinic], `ADAPTERS["${clinic}"]`).toBe(adapter);
    }
  });

  it("no hay un segundo mapa de adaptadores en src/ ni en functions/", () => {
    // Un segundo registro se reconoce por declarar el mapa o el resolutor; la
    // ruta de la web sólo re-exporta el del registro compartido.
    const declaracion = /\b(?:const|let|var)\s+\w*ADAPTERS\b\s*[:=]|\bfunction\s+adapterFor\b/;
    const duplicados = sourceFiles(join(ROOT, "src"))
      .concat(sourceFiles(join(ROOT, "functions")))
      .filter((file) => declaracion.test(readFileSync(file, "utf8")))
      .map((file) => file.slice(ROOT.length + 1).replace(/\\/g, "/"))
      .filter((rel) => rel !== "functions/api/adapters/registry.ts");
    expect(duplicados).toEqual([]);
  });

  it("la ruta HTTP resuelve los mismos objetos que el registro", () => {
    expect(routeAdapterFor).toBe(adapterFor);
    for (const clinic of Object.keys(EXPECTED)) {
      expect(routeAdapterFor(clinic)).toBe(ADAPTERS[clinic]);
    }
  });

  it("clínica desconocida → undefined; permitida sin adaptador propio → genérico", () => {
    expect(adapterFor("no-existe")).toBeUndefined();
    expect(adapterFor("")).toBeUndefined();
    expect(adapterFor("template")).toBe(genericSheetAdapter);
  });

  it("el adaptador genérico conserva su contrato: SHEET_ID_<CLINIC> o error explícito", async () => {
    const row = {
      nombre: "Ana",
      telefono: "600000000",
      consent: true,
      clinic: "template",
      utms: {},
    } as unknown as LeadRow;
    await expect(genericSheetAdapter.persistLead(row, {})).rejects.toThrow("missing SHEET_ID_TEMPLATE");
    await expect(genericSheetAdapter.persistLead(row, { SHEET_ID_TEMPLATE: "abc" })).resolves.toBeUndefined();
  });
});
