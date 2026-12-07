/**
 * La cuota de Google Sheets no puede costar un alta.
 *
 * Un `429 RESOURCE_EXHAUSTED` es lo más pasajero que hay: la cuota se repone en
 * segundos. Cuando le toca a un alta real, la escritura falla, el adaptador
 * degrada y el paciente ve «inténtalo de nuevo»; el único consuelo es el correo
 * «LEAD SIN GUARDAR». Estos tests fijan el reintento con espera creciente en el
 * ÚNICO sitio por el que salen todas las peticiones a Sheets: el cliente
 * (`resolveSheetsFetch`).
 *
 * Lo que se fija aquí:
 * - 429, 5xx y caída de red se reintentan (espera creciente y acotada);
 * - 400, 403 y 404 NO: esos no se arreglan esperando;
 * - agotados los intentos se propaga el MISMO error `sheets_*_failed:<detalle>`
 *   de siempre, para que la degradación y el correo sigan funcionando igual;
 * - el `append` no es idempotente: reintenta la respuesta 429/5xx de Google,
 *   pero NUNCA una caída de red (duplicaría la fila).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendValuesRow,
  resetSheetsFetch,
  resetSheetsRetrySleep,
  resolveSheetsFetch,
  setSheetsFetch,
  setSheetsRetrySleep,
  SHEETS_RETRY_TOTAL_BUDGET_MS,
  SHEETS_RETRY_WAITS_MS,
  updateRangeValues,
} from "../functions/api/adapters/sheets";
import type { FetchLike } from "../functions/api/adapters/sheets";

/** Lo que hace la petición n-ésima; la última respuesta se repite. */
type Respuesta = () => Response | Promise<Response>;

function servidor(respuestas: Respuesta[]) {
  const llamadas: string[] = [];
  const fetchFn: FetchLike = async (url) => {
    llamadas.push(url);
    const respuesta = respuestas[Math.min(llamadas.length - 1, respuestas.length - 1)];
    return respuesta();
  };
  return { fetchFn, llamadas };
}

/** El 429 real de cuota agotada, con el enum que viaja al log. */
function cuotaAgotada(): Response {
  return Response.json(
    { error: { code: 429, message: "Quota exceeded for quota metric", status: "RESOURCE_EXHAUSTED" } },
    { status: 429 },
  );
}

function googleCaido(): Response {
  return Response.json(
    { error: { code: 503, message: "The service is currently unavailable", status: "UNAVAILABLE" } },
    { status: 503 },
  );
}

function permisoDenegado(): Response {
  return Response.json(
    { error: { code: 403, message: "The caller does not have permission", status: "PERMISSION_DENIED" } },
    { status: 403 },
  );
}

function sinRed(): Response {
  // `fetch` rechazado: no hay respuesta HTTP, la petición ni llegó a Google.
  throw new TypeError("fetch failed");
}

const ok = () => Response.json({});

/** Escritura anclada (PUT a un rango concreto): reintentar es seguro. */
function escribir(fetchFn: FetchLike) {
  return updateRangeValues({
    fetchFn,
    accessToken: "tok",
    sheetId: "s",
    range: "LEADS!A2:C2",
    values: [["ld-1", "Ana", "600111222"]],
  });
}

/** Append de respaldo: NO es idempotente (ver la nota del cliente). */
function appendear(fetchFn: FetchLike) {
  return appendValuesRow({
    fetchFn,
    accessToken: "tok",
    sheetId: "s",
    tab: "LEADS",
    row: ["ld-1", "Ana", "600111222"],
  });
}

let esperas: number[] = [];

beforeEach(() => {
  resetSheetsFetch();
  esperas = [];
  // Las esperas se apuntan, no se duermen: el test mide la política, no el reloj.
  setSheetsRetrySleep(async (ms) => {
    esperas.push(ms);
  });
});

afterEach(() => {
  resetSheetsRetrySleep();
  resetSheetsFetch();
});

describe("un 429 pasajero no cuesta el alta", () => {
  it("reintenta y acaba escribiendo, con la primera espera del presupuesto", async () => {
    const { fetchFn, llamadas } = servidor([cuotaAgotada, ok]);
    setSheetsFetch(fetchFn);

    await escribir(resolveSheetsFetch());

    // Dos peticiones (la rechazada y la que vale) y una espera entre medias.
    expect(llamadas).toHaveLength(2);
    expect(esperas).toEqual([SHEETS_RETRY_WAITS_MS[0]]);
  });

  it("también reintenta un 5xx de Google", async () => {
    const { fetchFn, llamadas } = servidor([googleCaido, ok]);
    setSheetsFetch(fetchFn);

    await escribir(resolveSheetsFetch());

    expect(llamadas).toHaveLength(2);
    expect(esperas).toEqual([SHEETS_RETRY_WAITS_MS[0]]);
  });

  it("reintenta una caída de red (fetch rechazado), que hoy rompe igual", async () => {
    const { fetchFn, llamadas } = servidor([sinRed, ok]);
    setSheetsFetch(fetchFn);

    await escribir(resolveSheetsFetch());

    expect(llamadas).toHaveLength(2);
    expect(esperas).toEqual([SHEETS_RETRY_WAITS_MS[0]]);
  });
});

describe("los intentos son finitos y la espera acotada", () => {
  it("un 429 que no se va propaga el error de siempre tras agotar los intentos", async () => {
    const { fetchFn, llamadas } = servidor([cuotaAgotada]);
    setSheetsFetch(fetchFn);

    await expect(escribir(resolveSheetsFetch())).rejects.toThrow(
      "sheets_update_failed:429:RESOURCE_EXHAUSTED",
    );
    // intentos = esperas + 1, y las esperas crecen: 400, 800, 1600.
    expect(esperas).toEqual([400, 800, 1600]);
    expect(llamadas).toHaveLength(esperas.length + 1);
  });

  it("una caída de red permanente propaga el fallo de red tal cual", async () => {
    const { fetchFn, llamadas } = servidor([sinRed]);
    setSheetsFetch(fetchFn);

    await expect(escribir(resolveSheetsFetch())).rejects.toThrow("fetch failed");
    expect(llamadas).toHaveLength(esperas.length + 1);
  });

  it("el presupuesto de espera de una petición es finito: agotado, no se espera más", async () => {
    const { fetchFn, llamadas } = servidor([cuotaAgotada]);
    setSheetsFetch(fetchFn);
    const fetchConReintentos = resolveSheetsFetch();

    await expect(escribir(fetchConReintentos)).rejects.toThrow(/sheets_update_failed/);
    await expect(escribir(fetchConReintentos)).rejects.toThrow(/sheets_update_failed/);
    const llamadasAntes = llamadas.length;
    await expect(escribir(fetchConReintentos)).rejects.toThrow(/sheets_update_failed/);

    const totalEsperado = esperas.reduce((total, ms) => total + ms, 0);
    expect(totalEsperado).toBe(SHEETS_RETRY_TOTAL_BUDGET_MS);
    // Sin presupuesto no hay espera: la tercera escritura es un solo intento.
    expect(llamadas.length - llamadasAntes).toBe(1);
  });
});

describe("lo que no se arregla esperando no se espera", () => {
  it("un 403 no se reintenta ni una vez", async () => {
    const { fetchFn, llamadas } = servidor([permisoDenegado]);
    setSheetsFetch(fetchFn);

    await expect(escribir(resolveSheetsFetch())).rejects.toThrow(
      "sheets_update_failed:403:PERMISSION_DENIED",
    );
    expect(llamadas).toHaveLength(1);
    expect(esperas).toEqual([]);
  });

  it("un 400 no se reintenta ni una vez", async () => {
    const { fetchFn, llamadas } = servidor([
      () => Response.json({ error: { code: 400, status: "INVALID_ARGUMENT" } }, { status: 400 }),
    ]);
    setSheetsFetch(fetchFn);

    await expect(escribir(resolveSheetsFetch())).rejects.toThrow(
      "sheets_update_failed:400:INVALID_ARGUMENT",
    );
    expect(llamadas).toHaveLength(1);
    expect(esperas).toEqual([]);
  });

  it("un 404 no se reintenta ni una vez", async () => {
    const { fetchFn, llamadas } = servidor([() => new Response("no", { status: 404 })]);
    setSheetsFetch(fetchFn);

    await expect(escribir(resolveSheetsFetch())).rejects.toThrow("sheets_update_failed:404");
    expect(llamadas).toHaveLength(1);
    expect(esperas).toEqual([]);
  });

  it("una escritura que va bien a la primera no espera nada", async () => {
    const { fetchFn, llamadas } = servidor([ok]);
    setSheetsFetch(fetchFn);

    await escribir(resolveSheetsFetch());

    expect(llamadas).toHaveLength(1);
    expect(esperas).toEqual([]);
  });
});

describe("el append de respaldo no arriesga una fila duplicada", () => {
  it("un 429 de Google sí se reintenta (la respuesta dice que no escribió)", async () => {
    const { fetchFn, llamadas } = servidor([cuotaAgotada, ok]);
    setSheetsFetch(fetchFn);

    await appendear(resolveSheetsFetch());

    expect(llamadas).toHaveLength(2);
    expect(esperas).toEqual([SHEETS_RETRY_WAITS_MS[0]]);
  });

  it("una caída de red NO se reintenta: Google pudo escribir la fila", async () => {
    const { fetchFn, llamadas } = servidor([sinRed]);
    setSheetsFetch(fetchFn);

    await expect(appendear(resolveSheetsFetch())).rejects.toThrow("fetch failed");
    expect(llamadas).toHaveLength(1);
    expect(esperas).toEqual([]);
  });
});
