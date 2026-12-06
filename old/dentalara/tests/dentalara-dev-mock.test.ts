import { describe, expect, it, beforeEach } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clearDentalaraMock,
  dentalaraAdapter,
  getDentalaraMock,
  resolveDentalaraTab,
  shouldUseDentalaraMock,
} from "../functions/api/adapters/dentalara";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";

const DEV_ENV = {}; // dev sin credenciales: ni SHEETS_MOCK ni GOOGLE_SA_JSON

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

describe("dentalara dev sin credenciales usa mock en memoria (fix 500)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
  });

  it("shouldUseDentalaraMock es true sin GOOGLE_SA_JSON aunque SHEETS_MOCK no esté", () => {
    expect(shouldUseDentalaraMock({})).toBe(true);
    expect(shouldUseDentalaraMock({ SHEETS_MOCK: "1" })).toBe(true);
  });

  it("shouldUseDentalaraMock es false en prod con credenciales", () => {
    expect(
      shouldUseDentalaraMock({
        GOOGLE_SA_JSON: '{"client_email":"a@b.iam.gserviceaccount.com","private_key":"k"}',
      }),
    ).toBe(false);
  });

  it("flujo paso1→paso2 funciona en dev sin credenciales (mock fallback)", async () => {
    const r1 = await handleLeadRequest(paso1Body(), DEV_ENV, dentalaraAdapter);
    expect(r1.status).toBe(200);
    const leadId = (r1.json as { lead_id?: unknown }).lead_id;
    expect(typeof leadId).toBe("string");

    const r2 = await handleLeadRequest(
      {
        ...paso1Body(),
        step: 2,
        lead_id: leadId as string,
        autonomo: "Sí, estoy de alta",
        exp_venta: "1 a 3 años",
        cierre_3k: "Alguna vez",
        exp_dental: "Sí",
        exp_cierres: "No",
        motivacion: "quiero cerrar bien",
      },
      DEV_ENV,
      dentalaraAdapter,
    );
    expect(r2.status).toBe(200);
    expect(r2.json).toEqual({ ok: true, redirect: "/gracias-reclutamiento?lead_ok=1" });

    const rows = getDentalaraMock(resolveDentalaraTab({ slug: "reclutamiento-comercial" }));
    expect(rows).toHaveLength(1);
    expect(rows[0].lead_id).toBe(leadId);
    expect(rows[0].autonomo).toBe("Sí, estoy de alta");
  });

  it("paso2 con lead_id desconocido en dev sin credenciales responde 404 lead_not_found", async () => {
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
      DEV_ENV,
      dentalaraAdapter,
    );
    expect(r.status).toBe(404);
    expect(r.json).toEqual({ ok: false, error: "lead_not_found" });
  });
});

describe("favicon silencia GET /favicon.ico 404", () => {
  it("public/favicon.ico existe y el layout lo referencia", () => {
    expect(existsSync(join(__dirname, "..", "public", "favicon.ico"))).toBe(true);
    const layout = readFileSync(join(__dirname, "..", "src", "layouts", "LandingLayout.astro"), "utf8");
    expect(layout).toContain("/favicon.ico");
  });
});
