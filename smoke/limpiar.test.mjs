import { describe, expect, it } from "vitest";
import { LANDINGS } from "./landings.config.mjs";
import {
  columnasDeCabecera,
  filasDePrueba,
  normalizar,
  rangosDescendentes,
  seleccionarHojas,
} from "./limpiar-plan.mjs";

/** Cabecera viva de una pestaña de LEADS, con el orden real (FECHA primero). */
const CABECERA = ["FECHA", "NOMBRE", "TELEFONO", "EMAIL", "UTM_SOURCE"];

function fila({ fecha = "2026-01-10", nombre = "SMOKE QA", telefono = "600111222", email = "smoke@example.com", utm = "" } = {}) {
  return [fecha, nombre, telefono, email, utm];
}

describe("cabecera viva de la hoja", () => {
  it("localiza NOMBRE y TELÉFONO por nombre, con tilde o sin ella", () => {
    expect(columnasDeCabecera(["FECHA", "Nombre", "Teléfono"])).toMatchObject({
      columnas: { nombre: 1, telefono: 2 },
      faltan: [],
    });
  });

  it("acepta MOVIL, que es como llaman al teléfono las pestañas de KP", () => {
    expect(columnasDeCabecera(["FECHA ENTRADA", "NOMBRE", "MOVIL", "EMAIL"])).toMatchObject({
      columnas: { nombre: 1, telefono: 2, fecha: 0 },
      faltan: [],
    });
  });

  it("no se fía de la posición fija: si NOMBRE va al final, lo encuentra igual", () => {
    const { columnas } = columnasDeCabecera(["FECHA", "TELÉFONO", "EMAIL", "NOMBRE"]);
    expect(columnas).toMatchObject({ nombre: 3, telefono: 1 });
  });

  it("dice qué columna falta en vez de adivinar", () => {
    const { faltan } = columnasDeCabecera(["FECHA", "NOMBRE"]);
    expect(faltan).toEqual(["TELEFONO"]);
  });

  it("normaliza espacios y mayúsculas", () => {
    expect(normalizar("  teléfono   de contacto ")).toBe("TELEFONO DE CONTACTO");
  });
});

describe("qué filas son de prueba", () => {
  const { columnas } = columnasDeCabecera(CABECERA);

  it("borra sólo la fila cuyo nombre empieza por SMOKE y cuyo teléfono es el pedido", () => {
    const filas = [CABECERA, fila(), fila({ nombre: "Ana Pérez", telefono: "600111222" }), fila({ telefono: "600999999" })];
    const { borrar, ignoradas } = filasDePrueba(filas, { columnas, telefono: "600111222" });
    expect(borrar).toHaveLength(1);
    expect(borrar[0]).toMatchObject({ numeroFila: 2, nombre: "SMOKE QA", telefono: "600111222", fecha: "2026-01-10" });
    expect(ignoradas.map((f) => f.numeroFila).sort()).toEqual([3, 4]);
  });

  it("con nombre de prueba pero otro teléfono no toca la fila y lo dice", () => {
    const filas = [CABECERA, fila({ nombre: "SMOKE QA", telefono: "600999999" })];
    const { borrar, ignoradas } = filasDePrueba(filas, { columnas, telefono: "600111222" });
    expect(borrar).toEqual([]);
    expect(ignoradas[0].motivo).toContain("no es el pedido");
  });

  it("con el teléfono pedido pero un nombre que no es de prueba tampoco la toca", () => {
    const filas = [CABECERA, fila({ nombre: "Paciente Real" })];
    const { borrar, ignoradas } = filasDePrueba(filas, { columnas, telefono: "600111222" });
    expect(borrar).toEqual([]);
    expect(ignoradas[0].motivo).toContain("el nombre no empieza por SMOKE");
  });

  it("sin teléfono pedido borra las filas SMOKE con un teléfono identificable, no las que no lo tienen", () => {
    const filas = [CABECERA, fila({ telefono: "600111222" }), fila({ nombre: "SMOKE QA", telefono: "" })];
    const { borrar, ignoradas } = filasDePrueba(filas, { columnas });
    expect(borrar.map((f) => f.numeroFila)).toEqual([2]);
    expect(ignoradas[0].motivo).toContain("no tiene un teléfono");
  });

  it("compara el teléfono por sus últimos 9 dígitos, con espacios o prefijo", () => {
    const filas = [CABECERA, fila({ telefono: "+34 600 11 12 22" })];
    const { borrar } = filasDePrueba(filas, { columnas, telefono: "600111222" });
    expect(borrar).toHaveLength(1);
  });

  it("nunca mira la cabecera como si fuera un dato", () => {
    const filas = [["FECHA", "SMOKE", "600111222"], fila()];
    const { borrar } = filasDePrueba(filas, { columnas: { nombre: 1, telefono: 2, fecha: 0 }, telefono: "600111222" });
    expect(borrar.map((f) => f.numeroFila)).toEqual([2]);
  });
});

describe("rangos de borrado", () => {
  it("va de abajo arriba y en índices 0-based sin contar la cabecera", () => {
    expect(rangosDescendentes([{ numeroFila: 2 }, { numeroFila: 5 }])).toEqual([
      { startIndex: 4, endIndex: 5 },
      { startIndex: 1, endIndex: 2 },
    ]);
  });

  it("agrupa las filas contiguas en un solo rango", () => {
    expect(rangosDescendentes([{ numeroFila: 9 }, { numeroFila: 8 }, { numeroFila: 7 }, { numeroFila: 3 }])).toEqual([
      { startIndex: 6, endIndex: 9 },
      { startIndex: 2, endIndex: 3 },
    ]);
  });

  it("sin filas no hay ningún rango", () => {
    expect(rangosDescendentes([])).toEqual([]);
  });
});

describe("qué hojas se limpian", () => {
  it("sin argumentos, todas las declaradas y sin repetir pestañas", () => {
    const { hojas, telefono, errores } = seleccionarHojas(LANDINGS, []);
    expect(errores).toEqual([]);
    expect(telefono).toBe("");
    const llaves = hojas.map((hoja) => `${hoja.id}::${hoja.tab}`);
    expect(new Set(llaves).size).toBe(llaves.length);
    // Las dos sedes de KP comparten libro pero no pestaña: son dos hojas.
    expect(hojas.filter((hoja) => hoja.id === hojas.find((h) => h.clave === "kp-moratalaz").id)).toHaveLength(2);
  });

  it("un argumento suelto filtra por clínica o por clave", () => {
    expect(seleccionarHojas(LANDINGS, ["kp-dental"]).hojas.map((h) => h.clave)).toEqual(["kp-moratalaz", "kp-av-asturias"]);
    expect(seleccionarHojas(LANDINGS, ["goi-estetica"]).hojas.map((h) => h.clave)).toEqual(["goi-estetica"]);
  });

  it("--telefono acepta un móvil con separadores y lo conserva tal cual", () => {
    const { telefono, errores } = seleccionarHojas(LANDINGS, ["--telefono=600 11 12 22"]);
    expect(errores).toEqual([]);
    expect(telefono).toBe("600 11 12 22");
  });

  it("un --telefono sin dígitos suficientes es un error, no un borrado silencioso", () => {
    const { telefono, errores } = seleccionarHojas(LANDINGS, ["--telefono=12"]);
    expect(telefono).toBe("");
    expect(errores[0]).toContain("--telefono inválido");
  });

  it("una landing desconocida es un error explícito", () => {
    const { errores } = seleccionarHojas(LANDINGS, ["no-existe"]);
    expect(errores[0]).toContain("landing desconocida");
  });

  it("un argumento desconocido no se interpreta como filtro", () => {
    const { errores } = seleccionarHojas(LANDINGS, ["--todo"]);
    expect(errores[0]).toContain("argumento desconocido");
  });
});
