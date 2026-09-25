import { describe, expect, it, beforeEach } from "vitest";
import {
  clearDentalaraMock,
  dentalaraAdapter,
  getDentalaraMock,
  resolveDentalaraTab,
  DENTALARA_TAB_COMERCIAL,
} from "../functions/api/adapters/dentalara";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";

const ENV = { SHEETS_MOCK: "1" };

function paso1Body() {
  return {
    clinic: "dentalara",
    slug: "reclutamiento-comercial",
    step: 1,
    nombre: "Ana Pérez",
    telefono: "612345678",
    email: "ana@example.com",
    consent: true as const,
  };
}

describe("dentalara adapter mock crear + actualizar misma fila", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
  });

  it("append paso 1 crea fila y update paso 2 completa la misma fila", async () => {
    const r1 = await handleLeadRequest(paso1Body(), ENV, dentalaraAdapter);
    expect(r1.status).toBe(200);
    const leadId = (r1.json as { lead_id?: string }).lead_id;
    expect(typeof leadId).toBe("string");

    const r2 = await handleLeadRequest(
      {
        ...paso1Body(),
        step: 2,
        lead_id: leadId,
        autonomo: "Sí, estoy de alta",
        exp_venta: "1 a 3 años",
        cierre_3k: "Alguna vez",
        exp_dental: "Sí",
        exp_cierres: "No",
        motivacion: "cierro bien",
      },
      ENV,
      dentalaraAdapter,
    );
    expect(r2.status).toBe(200);
    expect(r2.json).toEqual({ ok: true, redirect: "/gracias-reclutamiento?lead_ok=1" });

    const rows = getDentalaraMock(resolveDentalaraTab({ slug: "reclutamiento-comercial" }));
    expect(rows).toHaveLength(1);
    expect(rows[0].lead_id).toBe(leadId);
    expect(rows[0].autonomo).toBe("Sí, estoy de alta");
  });

  it("paso 1 responde {ok, lead_id} sin redirect", async () => {
    const r = await handleLeadRequest(paso1Body(), ENV, dentalaraAdapter);
    expect(r.json).toMatchObject({ ok: true });
    expect(typeof (r.json as { lead_id?: unknown }).lead_id).toBe("string");
    expect((r.json as { redirect?: unknown }).redirect).toBeUndefined();
  });

  it("paso 2 sin lead_id responde 400 missing_lead_id y no crea fila", async () => {
    const r = await handleLeadRequest(
      { ...paso1Body(), step: 2, autonomo: "Sí" },
      ENV,
      dentalaraAdapter,
    );
    expect(r).toEqual({ status: 400, json: { ok: false, error: "missing_lead_id" } });
    expect(getDentalaraMock(DENTALARA_TAB_COMERCIAL)).toHaveLength(0);
  });

  it("paso 2 con lead_id desconocido responde 404 lead_not_found", async () => {
    const r = await handleLeadRequest(
      {
        ...paso1Body(),
        step: 2,
        lead_id: "no-existe",
        autonomo: "Sí, estoy de alta",
        exp_venta: "1 a 3 años",
        cierre_3k: "Alguna vez",
        exp_dental: "Sí",
        exp_cierres: "No",
      },
      ENV,
      dentalaraAdapter,
    );
    expect(r.status).toBe(404);
    expect(r.json).toEqual({ ok: false, error: "lead_not_found" });
  });
});
