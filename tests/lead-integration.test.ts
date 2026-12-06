import { describe, expect, it } from "vitest";
import { handleLeadRequest, clearRateLimit } from "../functions/api/lead";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";

/**
 * PR4-4.1 Integration: POST /api/lead → mock adapter.
 * Simula el Sheet con un store en memoria; verifica que UTMs/fbc/fbp/
 * lead_id/step/estado sobreviven validate→handle→persist.
 * El adaptador custom de 2 hojas prueba que personalizar = adaptador
 * nuevo sin tocar el núcleo (contrato persistLead intacto).
 */

function memorySheetAdapter(store: LeadRow[]): LeadAdapter {
  return {
    async persistLead(row: LeadRow, _env: Env): Promise<void> {
      store.push(structuredClone(row));
    },
  };
}

/** Ejemplo de adaptador custom 2 hojas: deriva sin mutar el núcleo. */
function twoSheetAdapter(primary: LeadRow[], archive: LeadRow[]): LeadAdapter {
  return {
    async persistLead(row: LeadRow, _env: Env): Promise<void> {
      primary.push(structuredClone(row));
      archive.push(structuredClone({ ...row, estado: row.estado ?? "archivado" }));
    },
  };
}

const env: Env = { CLINIC: "goi", SHEET_ID_GOI: "sheet-goi-piloto" };

const postBody = {
  clinic: "goi",
  nombre: "Ana Ruiz",
  telefono: "612 345 678",
  email: "ana@example.com",
  horario: "manana",
  consent: true,
  hp: "",
  utms: {
    utm_source: "meta",
    utm_medium: "cpc",
    utm_campaign: "implantes-goi",
    utm_term: "implante",
    utm_content: "v1",
    evil_param: "DROP TABLE",
  },
  fbc: "fb.1.123.abc",
  fbp: "fb.1.456.def",
  lead_id: "lead-42",
  step: 1,
  estado: "nuevo",
};

describe("POST /api/lead integration (mock adapter)", () => {
  it("persiste 1 fila con UTMs/fbc/fbp/lead_id tolerados y responde {ok, redirect}", async () => {
    clearRateLimit();
    const sheet: LeadRow[] = [];
    const res = await handleLeadRequest(postBody, env, memorySheetAdapter(sheet), { ip: "10.0.0.41" });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(sheet).toHaveLength(1);
    const row = sheet[0];
    expect(row.telefono).toBe("612345678");
    expect(row.email).toBe("ana@example.com");
    expect(row.horario).toBe("manana");
    expect(row.utms).toEqual({
      utm_source: "meta",
      utm_medium: "cpc",
      utm_campaign: "implantes-goi",
      utm_term: "implante",
      utm_content: "v1",
    });
    expect(row.utms).not.toHaveProperty("evil_param");
    expect(row.fbc).toBe("fb.1.123.abc");
    expect(row.fbp).toBe("fb.1.456.def");
    expect(row.lead_id).toBe("lead-42");
    expect(row.step).toBe(1);
    expect(row.estado).toBe("nuevo");
  });

  it("adaptador custom 2 hojas escribe su formato sin modificar el núcleo", async () => {
    clearRateLimit();
    const primary: LeadRow[] = [];
    const archive: LeadRow[] = [];
    const res = await handleLeadRequest(postBody, env, twoSheetAdapter(primary, archive), {
      ip: "10.0.0.42",
    });
    expect(res.status).toBe(200);
    expect(primary).toHaveLength(1);
    expect(archive).toHaveLength(1);
    expect(archive[0].estado).toBe("nuevo");
    // Sin lead_id/step el contrato sigue intacto (opcionales tolerados)
    const minimal = { ...postBody, lead_id: undefined, step: undefined, estado: undefined };
    const res2 = await handleLeadRequest(minimal, env, memorySheetAdapter(primary), {
      ip: "10.0.0.43",
    });
    expect(res2.status).toBe(200);
    expect(primary).toHaveLength(2);
    expect(primary[1].lead_id).toBeUndefined();
  });

  it("lead de /impl sin horario persiste el hijo y redirige a /gracias", async () => {
    clearRateLimit();
    const sheet: LeadRow[] = [];
    const res = await handleLeadRequest(
      {
        clinic: "doctor-touron",
        slug: "impl",
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        hijo: "Hugo, 6 años",
        consent: true,
        hp: "",
        utms: { utm_source: "meta" },
      },
      env,
      memorySheetAdapter(sheet),
      { ip: "10.0.0.50" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    expect(sheet).toHaveLength(1);
    expect(sheet[0].hijo).toBe("Hugo, 6 años");
    expect(sheet[0].horario).toBeUndefined();
  });

  it("un lead sin hijo sigue aceptándose (hijo opcional)", async () => {
    clearRateLimit();
    const sheet: LeadRow[] = [];
    const res = await handleLeadRequest(
      {
        clinic: "doctor-touron",
        slug: "impl",
        nombre: "Lucía Gil",
        telefono: "612345678",
        email: "lucia@example.com",
        consent: true,
        hp: "",
        utms: {},
      },
      env,
      memorySheetAdapter(sheet),
      { ip: "10.0.0.51" },
    );
    expect(res.status).toBe(200);
    expect(sheet).toHaveLength(1);
    expect(sheet[0].hijo).toBeUndefined();
  });

  it("honeypot responde 200 falso sin escribir; error sin PII", async () => {
    clearRateLimit();
    const sheet: LeadRow[] = [];
    const spam = await handleLeadRequest(
      { ...postBody, hp: "bot" },
      env,
      memorySheetAdapter(sheet),
      { ip: "10.0.0.44" },
    );
    expect(spam.status).toBe(200);
    expect(sheet).toHaveLength(0);
    const bad = await handleLeadRequest(
      { ...postBody, clinic: "evil" },
      env,
      memorySheetAdapter(sheet),
      { ip: "10.0.0.45" },
    );
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.json)).not.toContain("612345678");
    expect(sheet).toHaveLength(0);
  });
});
