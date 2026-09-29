import { describe, expect, it } from "vitest";
import {
  ensureHeaderAndAppend,
  type FetchLike,
} from "../functions/api/adapters/sheets";

const EXPECTED = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CAMPAÑA",
];

const ROW = ["2026-09-29T00:00:00.000Z", "tarde", "María López", "+34612345678", "maria@example.com", "implantes-goi"];

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

/** Mock fetch: GET header devuelve el header vivo dado; captura PUT/POST. */
function mockSheets(liveHeader: string[][] | undefined): { fetchFn: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn: FetchLike = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    let body: unknown;
    try {
      body = init?.body ? JSON.parse(String(init.body)) : undefined;
    } catch {
      body = undefined;
    }
    calls.push({ url, method, body });
    if (method === "GET" && url.includes("/values/")) {
      return Response.json(liveHeader === undefined ? {} : { values: liveHeader });
    }
    if (method === "PUT") return Response.json({});
    if (url.includes(":append")) {
      return Response.json({ updates: { updatedRange: "TAB!A2:F2" } });
    }
    return Response.json({});
  };
  return { fetchFn, calls };
}

const ARGS = { accessToken: "tok", sheetId: "sheet-1", tab: "LEADS_IMPLANTES" };

function appendBody(calls: Call[]): string[][] {
  const post = calls.find((c) => c.url.includes(":append"));
  expect(post).toBeDefined();
  return (post!.body as { values: string[][] }).values;
}

describe("ensureHeaderAndAppend alinea por NOMBRE de columna (RED→GREEN)", () => {
  it("header reordenado: valores caen bajo su nombre", async () => {
    const live = [...EXPECTED].reverse();
    const { fetchFn, calls } = mockSheets([live]);
    await ensureHeaderAndAppend({ fetchFn, ...ARGS, header: [...EXPECTED], row: [...ROW] });
    expect(appendBody(calls)[0]).toEqual([...ROW].reverse());
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("header extendido con columna manual intermedia: se respeta y rellena ''", async () => {
    const live = ["FECHA", "NOTAS_MANUAL", ...EXPECTED.slice(1)];
    const { fetchFn, calls } = mockSheets([live]);
    await ensureHeaderAndAppend({ fetchFn, ...ARGS, header: [...EXPECTED], row: [...ROW] });
    expect(appendBody(calls)[0]).toEqual([ROW[0], "", ...ROW.slice(1)]);
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("columna esperada faltante: valor appendeado al final + header extendido vía PUT", async () => {
    const live = ["FECHA", "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA", "NOMBRE", "MÓVIL", "CAMPAÑA"];
    const { fetchFn, calls } = mockSheets([live]);
    await ensureHeaderAndAppend({ fetchFn, ...ARGS, header: [...EXPECTED], row: [...ROW] });
    // Fila del ancho del vivo + EMAIL (faltante) al final.
    expect(appendBody(calls)[0]).toEqual([ROW[0], ROW[1], ROW[2], ROW[3], ROW[5], ROW[4]]);
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(1);
    expect((puts[0].body as { values: string[][] }).values[0]).toEqual([...live, "EMAIL"]);
  });

  it("header idéntico: comportamiento actual byte a byte (sin PUT, fila intacta)", async () => {
    const { fetchFn, calls } = mockSheets([[...EXPECTED]]);
    await ensureHeaderAndAppend({ fetchFn, ...ARGS, header: [...EXPECTED], row: [...ROW] });
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    expect(appendBody(calls)[0]).toEqual(ROW);
  });
});
