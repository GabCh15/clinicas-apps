import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clinicaEstaActiva, ejecutarCli } from "../metricas/cli.mjs";
import { obtenerClinica } from "../metricas/clinicas.mjs";

// Nombres reales de la carpeta de clínicas activas (Drive), 2026-12-24.
const CARPETAS_ACTIVAS = Object.freeze([
  "🟢 00_CD_BASE",
  "🟢 01_CD GOI",
  "🟢 04_CD Dr Touron",
  "🟢 05_CD Fades",
  "🟢 06_CD Trinidad Fonollá",
  "🟢 10_CD KP Dental",
  "🟢 11_CD Lahera Dental",
  "🟢 12_CD Jane Doe",
  "🟢 13_CD Amedent",
]);

describe("clínicas activas (carpeta de Drive)", () => {
  it("empareja cada clínica del registro con las carpetas activas (sin acentos ni mayúsculas)", () => {
    for (const key of [
      "goi",
      "doctor-touron",
      "kp",
      "fades",
      "trinidad-fonolla",
      "lahera-dental",
    ]) {
      expect(clinicaEstaActiva(obtenerClinica(key), CARPETAS_ACTIVAS)).toBe(true);
    }
  });

  it("Bárbara Lizaur no está en la carpeta activa", () => {
    expect(clinicaEstaActiva(obtenerClinica("barbara-lizaur"), CARPETAS_ACTIVAS)).toBe(false);
  });

  it("con --clinica inactiva falla metrics-clinica-inactiva sin leer datos", async () => {
    const out = join(await mkdtemp(join(tmpdir(), "metricas-activas-")), "out.json");
    let leidos = 0;
    const resultado = await ejecutarCli(["--clinica", "barbara-lizaur", "--out", out], {
      listarActivas: async () => [...CARPETAS_ACTIVAS],
      leerLeads: async () => {
        leidos += 1;
        throw new Error("no debería leer");
      },
    });
    expect(resultado.exitCode).toBe(1);
    expect(leidos).toBe(0);
    expect(resultado.omitidas).toContainEqual({
      clinica: "barbara-lizaur",
      motivo: "no está en la carpeta de clínicas activas",
    });
    expect(resultado.errores).toContainEqual(
      expect.objectContaining({ clinica: "barbara-lizaur", codigo: "metrics-clinica-inactiva" }),
    );
    expect(resultado.informes).toEqual([]);
  });

  it("con --dry-run una clínica inactiva se omite sin error", async () => {
    const out = join(await mkdtemp(join(tmpdir(), "metricas-activas-")), "out.json");
    const resultado = await ejecutarCli(
      ["--clinica", "barbara-lizaur", "--dry-run", "--out", out],
      {
        listarActivas: async () => [...CARPETAS_ACTIVAS],
        leerLeads: async () => {
          throw new Error("no debería leer");
        },
      },
    );
    expect(resultado.errores).toEqual([]);
    expect(resultado.omitidas).toContainEqual({
      clinica: "barbara-lizaur",
      motivo: "no está en la carpeta de clínicas activas",
    });
  });
});
