import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DIAS_DE_CONSERVA, anotarAlta, diasEntre, purgar } from "../functions/api/_lib/altas";

const dir = (): string => mkdtempSync(join(tmpdir(), "altas-"));

describe("Copia de las altas · nombre y móvil sí, motivo no", () => {
  it("escribe una línea con lo que sirve para reconstruir el alta", async () => {
    const d = dir();
    const r = await anotarAlta({
      dir: d,
      ahora: new Date("2026-12-12T08:06:07Z"),
      alta: { clinic: "goi", id: "goi-abc", nombre: "Ana María", telefono: "609010759", slug: "navidad" },
    });
    expect(r.escrito).toBe(true);
    const lineas = readFileSync(join(d, "altas-2026-12-12.jsonl"), "utf8").trim().split("\n");
    expect(lineas).toHaveLength(1);
    const alta = JSON.parse(lineas[0]);
    expect(alta).toMatchObject({
      clinic: "goi",
      id: "goi-abc",
      nombre: "Ana María",
      telefono: "609010759",
      slug: "navidad",
    });
    // El motivo de consulta es dato de salud: no se copia nunca.
    expect(Object.keys(alta)).not.toContain("motivo");
    expect(Object.keys(alta)).not.toContain("consulta");
  });

  it("no escribe nada sin id, nombre o teléfono", async () => {
    const d = dir();
    const r = await anotarAlta({ dir: d, alta: { clinic: "goi", id: "", nombre: "Ana", telefono: "600" } });
    expect(r.escrito).toBe(false);
    expect(readdirSync(d)).toHaveLength(0);
  });

  it("sin carpeta configurada no escribe nada, y no falla", async () => {
    const r = await anotarAlta({ dir: undefined, alta: { clinic: "goi", id: "x", nombre: "Ana", telefono: "600" } });
    expect(r.escrito).toBe(false);
  });

  it("varias altas del mismo día se acumulan en el mismo fichero", async () => {
    const d = dir();
    const ahora = new Date("2026-12-12T20:05:00Z");
    for (const id of ["goi-1", "goi-2"]) {
      await anotarAlta({ dir: d, ahora, alta: { clinic: "goi", id, nombre: "Ana", telefono: "600" } });
    }
    expect(readFileSync(join(d, "altas-2026-12-12.jsonl"), "utf8").trim().split("\n")).toHaveLength(2);
  });
});

describe("Copia de las altas · caducidad de 30 días", () => {
  it("cuenta los días que hay entre dos fechas", () => {
    expect(diasEntre("2026-12-01", "2026-12-31")).toBe(30);
    expect(diasEntre("2026-12-12", "2026-12-12")).toBe(0);
  });

  it("borra las copias de más de 30 días y deja las de dentro", async () => {
    const d = dir();
    mkdirSync(d, { recursive: true });
    for (const dia of ["2026-11-01", "2026-11-12", "2026-12-12"]) {
      writeFileSync(join(d, `altas-${dia}.jsonl`), "{}\n");
    }
    writeFileSync(join(d, "otra-cosa.txt"), "no se toca\n");

    const r = await purgar(d, new Date("2026-12-12T10:00:00Z"));
    expect(r.purgados).toBe(1);
    expect(readdirSync(d).sort()).toEqual(["altas-2026-11-12.jsonl", "altas-2026-12-12.jsonl", "otra-cosa.txt"]);
    expect(DIAS_DE_CONSERVA).toBe(30);
  });

  it("no purga dos veces dentro de la misma hora", async () => {
    const d = dir();
    writeFileSync(join(d, "altas-2026-01-01.jsonl"), "{}\n");
    const ahora = new Date("2026-12-12T10:00:00Z");
    expect((await purgar(d, ahora, new Date("2026-12-12T09:30:00Z"))).purgados).toBe(0);
    expect((await purgar(d, ahora, new Date("2026-12-12T06:00:00Z"))).purgados).toBe(1);
  });
});
