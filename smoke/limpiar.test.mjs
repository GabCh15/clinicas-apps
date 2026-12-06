import { describe, expect, it } from "vitest";
import { LANDINGS } from "./landings.config.mjs";
import {
  PASOS_BUILD,
  PASOS_DESPLEGAR,
  borrarFilasVerificadas,
  columnasDeCabecera,
  pedirConEspera,
  comprobarFilaSigueIgual,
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

  it("sin teléfono pedido borra las filas SMOKE con un teléfono identificable Y las huérfanas sin teléfono", () => {
    const filas = [CABECERA, fila({ telefono: "600111222" }), fila({ nombre: "SMOKE QA", telefono: "" })];
    const { borrar } = filasDePrueba(filas, { columnas });
    expect(borrar.map((f) => f.numeroFila)).toEqual([2, 3]);
  });

  it("una huérfana sin teléfono se borra aunque la fila esté a medias (la dejó el paso 1)", () => {
    // Es la forma exacta de las filas 47 y 48 de «⭕ LEADS_AVASTURIAS»: NOMBRE y
    // EMAIL escritos, MÓVIL vacío y la financiación sin completar. El alta exige
    // teléfono, así que una fila SMOKE sin él no puede ser de un paciente real.
    const filas = [
      CABECERA,
      ["06/12/2026 4:30", "SMOKE QA", "", "smoke@example.com", ""],
      ["05/12/2026 21:41", "Sara Ramos Fermosell", "+34633650395", "sara@example.com", ""],
    ];
    const { borrar, ignoradas } = filasDePrueba(filas, { columnas });
    expect(borrar).toHaveLength(1);
    expect(borrar[0]).toMatchObject({ numeroFila: 2, nombre: "SMOKE QA", telefono: "" });
    expect(ignoradas).toEqual([]);
  });

  it("con un teléfono pedido, la huérfana sin teléfono NO se toca: se pidió otra fila", () => {
    const filas = [CABECERA, fila({ nombre: "SMOKE QA", telefono: "" })];
    const { borrar, ignoradas } = filasDePrueba(filas, { columnas, telefono: "600111222" });
    expect(borrar).toEqual([]);
    expect(ignoradas[0].motivo).toContain("no es el pedido");
    expect(ignoradas[0].telefono).toBe("");
  });

  it("una fila sin teléfono y sin nombre de prueba no se toca nunca", () => {
    const filas = [CABECERA, ["", "", "", "", ""], ["", "Marta", "", "marta@example.com", ""]];
    expect(filasDePrueba(filas, { columnas }).borrar).toEqual([]);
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

describe("verificación justo antes de cada borrado", () => {
  const { columnas } = columnasDeCabecera(CABECERA);

  it("borra la fila que sigue coincidiendo al releerla", async () => {
    const borradas = [];
    const lineas = [];
    const resultado = await borrarFilasVerificadas({
      filas: [{ numeroFila: 2, nombre: "SMOKE QA", telefono: "600111222" }],
      columnas,
      leerFila: async (numeroFila) => {
        expect(numeroFila).toBe(2);
        return fila();
      },
      borrarRango: async (numeroFila) => borradas.push(numeroFila),
      log: (linea) => lineas.push(linea),
    });
    expect(borradas).toEqual([2]);
    expect(resultado).toEqual({ borradas: 1, saltadas: 0, fallos: 0 });
    expect(lineas.join("\n")).toContain("fila 2: verificada y borrada");
  });

  it("si el nombre cambió entre la lectura y el borrado, no la borra y lo dice", async () => {
    const borradas = [];
    const lineas = [];
    const resultado = await borrarFilasVerificadas({
      filas: [{ numeroFila: 45, nombre: "SMOKE QA", telefono: "600111222" }],
      columnas,
      leerFila: async () => fila({ nombre: "Paciente Real" }),
      borrarRango: async (numeroFila) => borradas.push(numeroFila),
      log: (linea) => lineas.push(linea),
    });
    expect(borradas).toEqual([]);
    expect(resultado).toEqual({ borradas: 0, saltadas: 1, fallos: 0 });
    expect(lineas).toEqual([
      "fila 45: ya no coincide, no se borra — el nombre ya no empieza por SMOKE («Paciente Real»)",
    ]);
  });

  it("si el teléfono ya no es el buscado, tampoco la borra", async () => {
    const borradas = [];
    const lineas = [];
    await borrarFilasVerificadas({
      filas: [{ numeroFila: 7, nombre: "SMOKE QA", telefono: "600111222" }],
      columnas,
      leerFila: async () => fila({ telefono: "600999999" }),
      borrarRango: async (numeroFila) => borradas.push(numeroFila),
      log: (linea) => lineas.push(linea),
    });
    expect(borradas).toEqual([]);
    expect(lineas[0]).toContain("fila 7: ya no coincide, no se borra");
    expect(lineas[0]).toContain("600999999");
  });

  it("una fila que ya no existe no se borra y no lanza", async () => {
    const borradas = [];
    const lineas = [];
    const resultado = await borrarFilasVerificadas({
      filas: [{ numeroFila: 9, nombre: "SMOKE QA", telefono: "600111222" }],
      columnas,
      leerFila: async () => null,
      borrarRango: async (numeroFila) => borradas.push(numeroFila),
      log: (linea) => lineas.push(linea),
    });
    expect(borradas).toEqual([]);
    expect(resultado).toEqual({ borradas: 0, saltadas: 1, fallos: 0 });
    expect(lineas).toEqual(["fila 9: ya no existe (la borró alguien a mano), no se borra"]);
  });

  it("dos filas de la misma pestaña se borran de abajo arriba y los índices no se pisan", async () => {
    // Hoja de verdad en miniatura: la fila N de la hoja es hoja[N-1].
    const hoja = [CABECERA, fila(), fila(), fila({ nombre: "Paciente Real", telefono: "600999999" })];
    const orden = [];
    const resultado = await borrarFilasVerificadas({
      filas: [
        { numeroFila: 2, nombre: "SMOKE QA", telefono: "600111222" },
        { numeroFila: 3, nombre: "SMOKE QA", telefono: "600111222" },
      ],
      columnas,
      leerFila: async (numeroFila) => hoja[numeroFila - 1] ?? null,
      borrarRango: async (numeroFila) => {
        orden.push(numeroFila);
        hoja.splice(numeroFila - 1, 1);
      },
    });
    expect(orden).toEqual([3, 2]);
    expect(resultado).toEqual({ borradas: 2, saltadas: 0, fallos: 0 });
    // La fila real sigue donde estaba: no se ha borrado nada que no fuera de prueba.
    expect(hoja).toHaveLength(2);
    expect(hoja[1][1]).toBe("Paciente Real");
  });

  it("un error al releer la fila no borra y se cuenta como fallo, sin parar el resto", async () => {
    const borradas = [];
    const resultado = await borrarFilasVerificadas({
      filas: [
        { numeroFila: 2, nombre: "SMOKE QA", telefono: "600111222" },
        { numeroFila: 5, nombre: "SMOKE QA", telefono: "600111222" },
      ],
      columnas,
      leerFila: async (numeroFila) => {
        if (numeroFila === 5) throw new Error("Sheets respondió HTTP 503");
        return fila();
      },
      borrarRango: async (numeroFila) => borradas.push(numeroFila),
    });
    expect(borradas).toEqual([2]);
    expect(resultado).toEqual({ borradas: 1, saltadas: 0, fallos: 1 });
  });

  it("la comprobación exige las dos condiciones sobre la fila releída", () => {
    expect(comprobarFilaSigueIgual(fila(), { columnas, telefonoEsperado: "600111222" })).toMatchObject({
      coincide: true,
    });
    expect(comprobarFilaSigueIgual(fila(), { columnas, telefonoEsperado: "600 11 12 22" }).coincide).toBe(true);
    expect(comprobarFilaSigueIgual(fila({ nombre: "" }), { columnas, telefonoEsperado: "600111222" }).coincide).toBe(false);
    expect(comprobarFilaSigueIgual(fila({ telefono: "" }), { columnas, telefonoEsperado: "600111222" }).coincide).toBe(false);
    expect(comprobarFilaSigueIgual([], { columnas, telefonoEsperado: "600111222" }).coincide).toBe(false);
  });

  it("la huérfana sin teléfono también se re-verifica antes de borrar: nombre SMOKE y ningún teléfono", () => {
    // La huérfana se identifica por lo que ES (sin teléfono), no por lo que no se
    // pudo comprobar: si entre la lectura y el borrado alguien le pone un
    // teléfono a esa fila, deja de coincidir y no se toca.
    expect(comprobarFilaSigueIgual(fila({ telefono: "" }), { columnas, telefonoEsperado: "" })).toMatchObject({
      coincide: true,
    });
    expect(
      comprobarFilaSigueIgual(fila({ telefono: "600999999" }), { columnas, telefonoEsperado: "" }).coincide,
    ).toBe(false);
    expect(comprobarFilaSigueIgual(fila({ nombre: "", telefono: "" }), { columnas, telefonoEsperado: "" }).coincide).toBe(
      false,
    );
  });
});

describe("la limpieza es el primer paso de la corrida", () => {
  it("en smoke:build va antes de compilar y de probar el build", () => {
    expect(PASOS_BUILD[0]).toBe("limpiar");
    expect(PASOS_BUILD.indexOf("limpiar")).toBeLessThan(PASOS_BUILD.indexOf("compilar"));
    expect(PASOS_BUILD.indexOf("limpiar")).toBeLessThan(PASOS_BUILD.indexOf("probar"));
  });

  it("en npm run desplegar va antes del smoke del build, del push y del smoke de producción", () => {
    expect(PASOS_DESPLEGAR[0]).toBe("limpiar");
    for (const despues of ["smoke-build", "push", "smoke-produccion"]) {
      expect(PASOS_DESPLEGAR.indexOf("limpiar"), despues).toBeLessThan(PASOS_DESPLEGAR.indexOf(despues));
    }
  });
});

describe("qué hojas se limpian", () => {
  it("sin argumentos, todas las declaradas y sin repetir pestañas", () => {
    const { hojas, telefono, errores } = seleccionarHojas(LANDINGS, []);
    expect(errores).toEqual([]);
    expect(telefono).toBe("");
    const llaves = hojas.map((hoja) => `${hoja.id}::${hoja.tab}`);
    expect(new Set(llaves).size).toBe(llaves.length);
    // Las dos sedes de KP comparten libro Y pestaña (`LEADS`): una sola hoja que
    // limpiar, igual que cualquier otra clínica del estándar.
    expect(hojas.filter((hoja) => hoja.id === hojas.find((h) => h.clave === "kp-moratalaz").id)).toHaveLength(1);
  });

  it("un argumento suelto filtra por clínica o por clave", () => {
    // Una sola `LEADS` para las dos sedes: la limpieza de KP es UNA hoja.
    expect(seleccionarHojas(LANDINGS, ["kp-dental"]).hojas.map((h) => h.clave)).toEqual(["kp-moratalaz"]);
    expect(seleccionarHojas(LANDINGS, ["kp-av-asturias"]).hojas.map((h) => h.clave)).toEqual(["kp-av-asturias"]);
    expect(seleccionarHojas(LANDINGS, ["kp-dental"]).hojas.map((h) => h.tab)).toEqual(["LEADS"]);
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

describe("filas corridas una columna", () => {
  // La cabecera real de `LEADS` (GOI): el ID primero, luego el bloque técnico.
  const columnas = { nombre: 7, telefono: 8, fecha: 0 };

  it("una fila de prueba escrita desplazada también se borra, y se marca como corrida", () => {
    const filas = [
      ["FECHA", "NOMBRE", "TELEFONO"],
      // Lo que había en la hoja: la fecha bajo NOMBRE y el nombre bajo TELEFONO.
      ["", "goi-abc", "06/12/2026 1:14", "SMOKE QA", "600094614", "smoke@example.com"],
    ];
    const { borrar } = filasDePrueba(filas, { columnas });
    expect(borrar).toHaveLength(1);
    expect(borrar[0].corrida).toBe(true);
    expect(borrar[0].telefono).toBe("600094614");
  });

  it("un paciente real con el correo de prueba NO se toca", () => {
    const filas = [
      ["FECHA", "NOMBRE", "TELEFONO"],
      ["", "goi-real", "06/12/2026 1:14", "Marta", "600094615", "smoke@example.com"],
    ];
    expect(filasDePrueba(filas, { columnas }).borrar).toEqual([]);
  });
});

describe("los límites de Google no rompen una limpieza correcta", () => {
  const respuesta = (status) => ({ status, ok: status >= 200 && status < 300 });

  it("un 429 pasajero se reintenta y la petición acaba bien", async () => {
    const estados = [429, 429, 200];
    let llamadas = 0;
    const resultado = await pedirConEspera("url", {}, {
      fetchFn: async () => respuesta(estados[llamadas++]),
      esperaMs: 0,
    });
    expect(resultado.status).toBe(200);
    expect(llamadas).toBe(3);
  });

  it("un 403 no se reintenta: es un error de verdad y se ve enseguida", async () => {
    let llamadas = 0;
    const resultado = await pedirConEspera("url", {}, {
      fetchFn: async () => respuesta(403),
      esperaMs: 0,
    });
    expect(resultado.status).toBe(403);
    expect(llamadas).toBe(0);
  });

  it("si los límites no aflojan, se rinde y devuelve el último estado", async () => {
    let llamadas = 0;
    const resultado = await pedirConEspera("url", {}, {
      fetchFn: async () => respuesta(429),
      intentos: 3,
      esperaMs: 0,
    });
    expect(resultado.status).toBe(429);
  });
});

describe("una caída de red tampoco rompe la limpieza", () => {
  const respuesta = (status) => ({ status, ok: status >= 200 && status < 300 });

  it("si `fetch` falla una vez, se reintenta y acaba bien", async () => {
    let llamadas = 0;
    const resultado = await pedirConEspera("url", {}, {
      fetchFn: async () => {
        llamadas += 1;
        if (llamadas === 1) throw new TypeError("fetch failed");
        return respuesta(200);
      },
      esperaMs: 0,
    });
    expect(resultado.status).toBe(200);
    expect(llamadas).toBe(2);
  });

  it("si la red no vuelve, el error se propaga en vez de fingir un éxito", async () => {
    await expect(
      pedirConEspera("url", {}, {
        fetchFn: async () => { throw new TypeError("fetch failed"); },
        intentos: 2,
        esperaMs: 0,
      }),
    ).rejects.toThrow("fetch failed");
  });
});
