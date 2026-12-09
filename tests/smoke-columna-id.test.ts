/**
 * Sin `columnaId` el smoke se niega a verificar la fila.
 *
 * `buscaFila` tenía un atajo: si la entrada no declaraba la columna del `ID`,
 * buscaba el id en CUALQUIER celda de la fila y la daba por buena. Una fila
 * corrida una columna (el rojo de Lahera) volvía a pasar en verde. La regla
 * nueva: toda landing que espere fila declara `columnaId`; si no lo hace, la
 * comprobación es «no verificable» con su motivo, nunca «encontrada». La única
 * excepción es `doctor-touron-impl`, que declara su migración pendiente.
 *
 * Doble de red: aquí no se llama a Google.
 */
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buscaFila, verificarAusenciaFila, verificarFila } from "../smoke/hoja.mjs";
import { LANDINGS } from "../smoke/landings.config.mjs";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const CREDENCIALES = { client_email: "smoke@ejemplo.test", private_key: privateKey };

const CABECERA = ["ID", "SLUG", "NOMBRE", "TELEFONO"];
const FILA = ["dt-1", "impl", "SMOKE QA", "600629462"];

function respuesta(cuerpo: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => cuerpo };
}

function dobleHoja(filas: string[][]) {
  const lecturas: string[] = [];
  const fetchFn = vi.fn(async (url: string) => {
    if (String(url).includes("oauth2.googleapis.com")) {
      return respuesta({ access_token: "token-de-prueba" });
    }
    lecturas.push(String(url));
    return respuesta({ values: filas });
  });
  return { fetchFn, lecturas };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sin columnaId no hay «encontrada»", () => {
  it("buscaFila con lead_id y sin columnaId devuelve no verificable con el motivo", () => {
    const resultado = buscaFila([CABECERA, FILA], { leadId: "dt-1", telefono: "600629462" });
    expect(resultado.estado).toBe("no-verificable");
    expect(resultado.motivo).toContain("columnaId");
  });

  it("verificarFila no lee la hoja si la entrada no declara columnaId", async () => {
    const doble = dobleHoja([CABECERA, FILA]);
    const resultado = await verificarFila({
      credenciales: CREDENCIALES,
      hoja: { id: "hoja-de-prueba", tab: "LEADS_IMPLANTES" },
      leadId: "dt-1",
      telefono: "600629462",
      fetchFn: doble.fetchFn,
    });
    expect(resultado.estado).toBe("no-verificable");
    expect(resultado.motivo).toContain("columnaId");
    expect(doble.fetchFn).not.toHaveBeenCalled();
  });

  it("una migración declarada se dice tal cual: pendiente de migrar al estándar", async () => {
    const doble = dobleHoja([CABECERA, FILA]);
    const resultado = await verificarFila({
      credenciales: CREDENCIALES,
      hoja: {
        id: "hoja-de-prueba",
        tab: "LEADS_IMPLANTES",
        migracion: "pendiente de migrar al estándar",
      },
      leadId: "dt-1",
      telefono: "600629462",
      fetchFn: doble.fetchFn,
    });
    expect(resultado.estado).toBe("no-verificable");
    expect(resultado.motivo).toContain("pendiente de migrar al estándar");
    expect(doble.fetchFn).not.toHaveBeenCalled();
  });

  it("con columnaId declarado, un ID fuera de su columna es fila corrida", async () => {
    const corrida = ["", "dt-1", "impl", "SMOKE QA", "600629462"];
    const doble = dobleHoja([CABECERA, corrida]);
    vi.stubGlobal("fetch", doble.fetchFn);
    const resultado = await verificarFila({
      credenciales: CREDENCIALES,
      hoja: { id: "hoja-de-prueba", tab: "LEADS", columnaId: "ID" },
      leadId: "dt-1",
    });
    expect(resultado.estado).toBe("corrida");
    expect(resultado.motivo).toContain("columna B");
  });

  it("si la cabecera no tiene la columna declarada, el ID en otra celda también es corrida", () => {
    const resultado = buscaFila([["NOMBRE", "ID_ANTIGUO"], ["SMOKE QA", "dt-1"]], {
      leadId: "dt-1",
      columnaId: "ID",
    });
    expect(resultado.estado).toBe("corrida");
    expect(resultado.motivo).toContain("no tiene la columna");
  });
});

describe("la ausencia de fila conserva la búsqueda ancha", () => {
  it("un honeypot que escribe el ID en cualquier columna sigue siendo rojo", async () => {
    // Para una AUSENCIA, encontrar el id en cualquier celda es la prueba de que
    // el honeypot escribió: aquí la búsqueda ancha es la correcta y no se toca.
    const doble = dobleHoja([CABECERA, FILA]);
    const resultado = await verificarAusenciaFila({
      credenciales: CREDENCIALES,
      hoja: { id: "hoja-de-prueba", tab: "LEADS" },
      leadId: "dt-1",
      esperaMs: 0,
      fetchFn: doble.fetchFn,
    });
    expect(resultado.estado).toBe("encontrada");
  });
});

describe("la configuración no puede olvidar el columnaId", () => {
  it("toda landing con hoja declara columnaId o su migración pendiente", () => {
    for (const landing of LANDINGS) {
      if (!landing.hoja) continue;
      const declaraColumna = typeof landing.hoja.columnaId === "string" && landing.hoja.columnaId.trim();
      const declaraMigracion = typeof landing.hoja.migracion === "string" && landing.hoja.migracion.trim();
      expect(Boolean(declaraColumna) || Boolean(declaraMigracion), landing.clave).toBe(true);
    }
  });

  it("doctor-touron-impl es la única fuera, y su estado de migración es explícito", () => {
    const fuera = LANDINGS.filter((landing) => landing.hoja && !landing.hoja.columnaId);
    expect(fuera.map((landing) => landing.clave)).toEqual(["doctor-touron-impl"]);
    expect(fuera[0].hoja.migracion).toBe("pendiente de migrar al estándar");
  });
});
