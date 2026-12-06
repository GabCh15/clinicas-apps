import { describe, expect, it, beforeEach } from "vitest";
import {
  clearDentalaraMock,
  combineDentalaraManejo,
  dentalaraAdapter,
  dentalaraValuesToLeadRow,
  DENTALARA_COMERCIAL_HEADER,
  DENTALARA_RAW_HEADER,
  DENTALARA_TAB_TCAE,
  DENTALARA_TCAE_HEADER,
  getDentalaraMock,
  leadRowToDentalaraValues,
} from "../functions/api/adapters/dentalara";
import {
  clearDentalaraSheetGidCache,
  resetSheetsFetch,
  setSheetsFetch,
} from "../functions/api/adapters/sheets";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";
import { validateLead } from "../functions/api/_lib/validate";
import type { LeadRow } from "../functions/api/adapters/base";

/**
 * BUG (evidencia Sheet real, tab LEADS_RRHH_TCAE): el update del paso 2
 * escribía 14 valores pero el tab real tiene 10 columnas
 * (ID|FECHA ENTRADA|NOMBRE|MÓVIL|EMAIL|TITULACION|EXPERIENCIA|MANEJO|
 * APOYO RECEPCION|MOTIVACION). Los 4 valores de más se volcaban fuera
 * del header (columnas K/M con "Sí" y motivación cortada).
 * Además el update reescribía la fila solo con campos de paso 2
 * (el mock hace merge) y el tab comercial tampoco tiene MOTIVACION.
 *
 * Invariantes que pinean estos tests:
 * - leadRowToValues produce EXACTAMENTE N valores para N columnas reales.
 * - paso 2 real = leer fila → merge → escribir (conserva paso 1 + FECHA).
 */

const REAL_COMERCIAL = [
  "ID",
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "AUTONOMO",
  "EXPERIENCIA EN VENTA CONSULTIVA",
  "HA CERRADO 3K O MÁS EN ALGÚN PRESUPUESTO",
  "EXPERIENCIA SECTOR DENTAL O SANITARIO",
  "EXPERIENCIA DE CIERRES",
];

const REAL_TCAE = [
  "ID",
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "TITULACION",
  "EXPERIENCIA",
  "MANEJO",
  "APOYO RECEPCION",
  "MOTIVACION",
];

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status });
}

async function ephemeralSaJson(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  let bin = "";
  for (const b of der) bin += String.fromCharCode(b);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
}

function paso1Tcae() {
  return {
    clinic: "dentalara",
    slug: "reclutamiento-tcae",
    step: 1,
    nombre: "María López",
    telefono: "612345678",
    email: "maria@example.com",
    consent: true as const,
    hp: "",
    utms: {},
  };
}

function paso2Tcae(leadId: string, over: Record<string, unknown> = {}) {
  return {
    ...paso1Tcae(),
    step: 2,
    lead_id: leadId,
    titulacion: "Sí",
    experiencia: "Menos de 1 año",
    manejo_gesden: "Sí",
    manejo_radio: "Sí",
    manejo_esterilizacion: "Sí",
    manejo_cirugia: "Sí",
    manejo_orto: "Sí",
    apoyo_recepcion: "Sí",
    motivacion: "Me desenvuelvo bien",
    ...over,
  };
}

describe("headers reales dentalara (10 columnas por tab)", () => {
  it("comercial coincide exacto con el header real (sin MOTIVACION)", () => {
    expect(DENTALARA_COMERCIAL_HEADER).toEqual(REAL_COMERCIAL);
  });

  it("tcae coincide exacto con el header real (MANEJO único)", () => {
    expect(DENTALARA_TCAE_HEADER).toEqual(REAL_TCAE);
  });
});

describe("serialización con N exacto (sin overflow)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
    resetSheetsFetch();
  });

  it("comercial produce exactamente 10 valores en orden real", () => {
    const values = leadRowToDentalaraValues(
      {
        nombre: "Ana",
        telefono: "+34612345678",
        email: "a@x.com",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-comercial",
        lead_id: "L1",
        autonomo: "Sí",
        exp_venta: "1 a 3 años",
        cierre_3k: "Alguna vez",
        exp_dental: "Sí",
        exp_cierres: "No",
        motivacion: "debería ignorarse: sin columna real",
      },
      DENTALARA_COMERCIAL_HEADER,
      "2026-01-01T00:00:00.000Z",
    );
    expect(values).toHaveLength(10);
    expect(values).toEqual([
      "L1",
      "2026-01-01T00:00:00.000Z",
      "Ana",
      "+34612345678",
      "a@x.com",
      "Sí",
      "1 a 3 años",
      "Alguna vez",
      "Sí",
      "No",
    ]);
  });

  it("tcae produce exactamente 10 valores con MANEJO combinado", () => {
    const values = leadRowToDentalaraValues(
      {
        nombre: "María",
        telefono: "+34612345678",
        email: "m@x.com",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "reclutamiento-tcae",
        lead_id: "L2",
        titulacion: "Sí",
        experiencia: "Menos de 1 año",
        manejo_radio: "Sí",
        manejo_orto: "No",
        manejo_cirugia: "Sí",
        manejo_esterilizacion: "No",
        manejo_gesden: "Sí",
        apoyo_recepcion: "Sí",
        motivacion: "Me desenvuelvo bien",
      },
      DENTALARA_TCAE_HEADER,
      "2026-01-01T00:00:00.000Z",
    );
    expect(values).toHaveLength(10);
    expect(values.slice(0, 7)).toEqual([
      "L2",
      "2026-01-01T00:00:00.000Z",
      "María",
      "+34612345678",
      "m@x.com",
      "Sí",
      "Menos de 1 año",
    ]);
    expect(values[7]).toContain("GESDEN:Sí");
    expect(values[7]).toContain("ORTO:No");
    expect(values.slice(8)).toEqual(["Sí", "Me desenvuelvo bien"]);
  });

  it("combineDentalaraManejo une los 5 manejos con salto de línea (triangulación)", () => {
    expect(
      combineDentalaraManejo({ manejo_radio: "Sí", manejo_orto: "No" }),
    ).toBe("RADIO:Sí\nORTO:No");
    expect(combineDentalaraManejo({})).toBe("");
    expect(
      combineDentalaraManejo({
        manejo_radio: "Sí",
        manejo_orto: "Sí",
        manejo_cirugia: "Sí",
        manejo_esterilizacion: "Sí",
        manejo_gesden: "Sí",
      }),
    ).toBe("RADIO:Sí\nORTO:Sí\nCIRUGIA:Sí\nESTERILIZACION:Sí\nGESDEN:Sí");
    // Omite vacíos, mantiene orden fijo.
    expect(
      combineDentalaraManejo({ manejo_radio: "Sí", manejo_gesden: "Sí" }),
    ).toBe("RADIO:Sí\nGESDEN:Sí");
  });

  it("parse inverso recupera la fila desde valores del Sheet", () => {
    const row = dentalaraValuesToLeadRow(REAL_TCAE, [
      "L9",
      "2026-09-01T00:00:00.000Z",
      "María",
      "+34612345678",
      "m@x.com",
      "Sí",
      "Menos de 1 año",
      "RADIO:Sí\nORTO:No",
      "Sí",
      "Motivo",
    ]);
    expect(row.lead_id).toBe("L9");
    expect(row.nombre).toBe("María");
    expect(row.telefono).toBe("+34612345678");
    expect(row.email).toBe("m@x.com");
    expect(row.titulacion).toBe("Sí");
    expect(row.manejo).toBe("RADIO:Sí\nORTO:No");
    expect(row.apoyo_recepcion).toBe("Sí");
    expect(row.motivacion).toBe("Motivo");
  });
});

describe("round-trip paso1→paso2 conserva paso 1 (update real con merge)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
    resetSheetsFetch();
    clearDentalaraSheetGidCache();
  });

  it("el batchUpdate del paso 2 lleva 10 columnas con los datos del paso 1 intactos", async () => {
    const saJson = await ephemeralSaJson();
    const leadId = "lead_merge1";
    const fechaPaso1 = "2026-09-20T10:00:00.000Z";
    const filaPaso1 = [
      leadId,
      fechaPaso1,
      "María López",
      "+34612345678",
      "maria@example.com",
      "",
      "",
      "",
      "",
      "",
    ];
    let updatedRow: string[] = [];
    setSheetsFetch(async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") return jsonResponse({ access_token: "tok" });
      if (url.includes("A%3AA")) return jsonResponse({ values: [["ID"], [leadId]] });
      if (url.includes("/spreadsheets/") && !url.includes("/values/") && !url.includes(":batchUpdate")) {
        return jsonResponse({ sheets: [{ properties: { sheetId: 22, title: DENTALARA_TAB_TCAE } }] });
      }
      if (url.includes(":batchUpdate")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          requests: Array<{
            updateCells: { rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }> };
          }>;
        };
        updatedRow = body.requests[0].updateCells.rows[0].values.map((c) => c.userEnteredValue.stringValue);
        return jsonResponse({});
      }
      // Header vivo del tab LEADS global (dual-write en dos pasos): el
      // canónico de 11 columnas; la col A devuelve la fila del paso 1.
      if (decodeURIComponent(url).includes("'LEADS'")) return jsonResponse({ values: [DENTALARA_RAW_HEADER] });
      return jsonResponse({ values: [filaPaso1] });
    });
    const r2 = await handleLeadRequest(paso2Tcae(leadId), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r2.status).toBe(200);
    // N exacto, sin overflow.
    expect(updatedRow).toHaveLength(10);
    // Datos del paso 1 conservados aunque el paso 2 no los reenvíe igual.
    expect(updatedRow[0]).toBe(leadId);
    expect(updatedRow[1]).toBe(fechaPaso1);
    expect(updatedRow[2]).toBe("María López");
    expect(updatedRow[3]).toBe("612345678");
    expect(updatedRow[4]).toBe("maria@example.com");
    // Campos nuevos del paso 2 presentes.
    expect(updatedRow[5]).toBe("Sí");
    expect(updatedRow[9]).toBe("Me desenvuelvo bien");
    resetSheetsFetch();
  });

  it("mock round-trip: paso 2 sin reenviar nombre/tel/email conserva paso 1", async () => {
    const r1 = await handleLeadRequest(paso1Tcae(), { SHEETS_MOCK: "1" }, dentalaraAdapter);
    const leadId = (r1.json as { lead_id: string }).lead_id;
    const v = validateLead(paso2Tcae(leadId));
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    // Simula un cliente que NO reenvía nombre/tel/email en paso 2.
    const sparse = { ...v.row } as Record<string, unknown>;
    delete sparse.nombre;
    delete sparse.telefono;
    delete sparse.email;
    await dentalaraAdapter.persistLead(sparse as unknown as LeadRow, { SHEETS_MOCK: "1" });
    const rows = getDentalaraMock(DENTALARA_TAB_TCAE);
    expect(rows).toHaveLength(1);
    expect(rows[0].nombre).toBe("María López");
    expect(rows[0].telefono).toBe("612345678");
    expect(rows[0].email).toBe("maria@example.com");
    expect(rows[0].titulacion).toBe("Sí");
  });
});
