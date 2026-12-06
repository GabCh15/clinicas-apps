/**
 * El alta deja el `DETALLE` completo en una nota de su propia celda.
 *
 * Decisión del dueño: el texto largo se lee al pasar el ratón, sin ensanchar la
 * columna ni hacer crecer la fila. La nota se escribe al dar de alta, así que no
 * hay que refrescarla a mano.
 */
import { describe, expect, it } from "vitest";
import { anotarDetalleEnFila, escribirFilaAnclada } from "../functions/api/adapters/sheets";
import type { FetchLike } from "../functions/api/adapters/sheets";

// Un libro por prueba: el `sheetId` de la pestaña se cachea por proceso, y
// compartir libro entre casos haría que el segundo no pidiera nada.
const HOJA = (sufijo: string) => `1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-${sufijo}`;
const CABECERA = ["ID", "NOMBRE", "DETALLE", "TELEFONO"];
const VALORES = ["ld-1", "Ana", "Sede: Moratalaz · método de pago: Financia", "600111222"];

function doble({ conPestana = true } = {}) {
  const notas = [];
  const filas = [];
  const fetchFn: FetchLike = async (url, init) => {
    if (url.includes("fields=") && url.includes("/v4/spreadsheets/")) {
      if (!conPestana) return new Response("boom", { status: 500 });
      return Response.json({ sheets: [{ properties: { title: "LEADS", sheetId: 1234 } }] });
    }
    if (init?.method === "PUT") {
      filas.push(JSON.parse(String(init?.body)));
      return Response.json({});
    }
    if (url.includes(":batchUpdate")) {
      notas.push(JSON.parse(String(init?.body)));
      return Response.json({});
    }
    return Response.json({});
  };
  return { fetchFn, notas, filas };
}

describe("la nota de DETALLE", () => {
  it("se escribe en la celda de DETALLE de la fila del alta, con su texto", async () => {
    const { fetchFn, notas, filas } = doble();
    const fila = await escribirFilaAnclada({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("a"),
      tab: "LEADS",
      header: CABECERA,
      rows: [],
      valores: VALORES,
      warningKey: "prueba",
    });
    expect(fila).toBe(2);
    expect(notas).toHaveLength(1);
    const peticion = notas[0].requests[0].updateCells;
    expect(peticion.range).toEqual({ sheetId: 1234, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 2, endColumnIndex: 3 });
    // La nota lleva los trozos uno por línea y cada renglón en mayúscula.
    expect(peticion.rows[0].values[0].note).toBe("Sede: Moratalaz\nMétodo de pago: Financia");
    expect(peticion.fields).toBe("note");
    // Y la celda se escribe con los mismos trozos separados por « · » y en mayúscula.
    expect(filas[0].values[0][2]).toBe("Sede: Moratalaz · Método de pago: Financia");
  });

  it("si la hoja no expone su pestaña, el alta se escribe igual y sin nota", async () => {
    const { fetchFn, notas } = doble({ conPestana: false });
    const fila = await escribirFilaAnclada({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("b"),
      tab: "LEADS",
      header: CABECERA,
      rows: [],
      valores: VALORES,
      warningKey: "prueba",
    });
    expect(fila).toBe(2);
    expect(notas).toHaveLength(0);
  });

  it("si el alta no trae DETALLE no se escribe nota", async () => {
    const { fetchFn, notas } = doble();
    await escribirFilaAnclada({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("c"),
      tab: "LEADS",
      header: CABECERA,
      rows: [],
      valores: ["ld-2", "Luis", "", "600111333"],
      warningKey: "prueba",
    });
    expect(notas).toHaveLength(0);
  });
});

describe("la nota cuando el DETALLE llega en el segundo paso", () => {
  it("escribe la nota con el texto ya resuelto, aunque no haya fila completa", async () => {
    const notas = [];
    const fetchFn = (async (url, init) => {
      if (url.includes("fields=")) {
        return Response.json({ sheets: [{ properties: { title: "LEADS", sheetId: 77 } }] });
      }
      notas.push(JSON.parse(String(init?.body)));
      return Response.json({});
    });
    await anotarDetalleEnFila({
      fetchFn,
      accessToken: "tok",
      sheetId: HOJA("segundo-paso"),
      tab: "LEADS",
      header: CABECERA,
      textoDetalle: "Sede: Moratalaz " + String.fromCharCode(183) + " nómina: Sí",
      fila: 5,
    });
    expect(notas).toHaveLength(1);
    const peticion = notas[0].requests[0].updateCells;
    expect(peticion.range.startRowIndex).toBe(4);
    expect(peticion.rows[0].values[0].note).toBe("Sede: Moratalaz" + String.fromCharCode(10) + "Nómina: Sí");
  });
});
