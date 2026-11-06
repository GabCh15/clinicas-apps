/**
 * Landing de implantes de KP Dental (`/impl`): ingesta en la hoja de la
 * clínica, formulario de paciente y aviso por email.
 *
 * Specs: S4/S5 (adaptador de 30 columnas y append acotado), S2/S3 (ruta y
 * formulario), S6 (redirect al /gracias genérico) y S7 (aviso BREVO con código
 * de asunto propio). S8 es despliegue y no se ejerce aquí.
 */
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KP_DENTAL_SHEET_HEADER,
  KP_DENTAL_TAB,
  kpDentalAdapter,
  leadRowToAppendValues,
  resetKpDentalFetch,
  resolveKpCampaign,
  resolveKpLeadId,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import {
  GOI_SHEET_HEADER,
  WHATSAPP_LINK_FORMULA,
} from "../functions/api/adapters/goi";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";
import { clinicSheet } from "../functions/api/_lib/sheetContract";
import { DEFAULT_NOTIFY_TO, resolveNotifyTo } from "../functions/api/_lib/notify";
import { clearRateLimit, handleLeadRequest, redirectFor } from "../functions/api/lead";
import { adapterFor } from "../src/pages/api/lead";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";
const FECHA = "2026-11-06T10:20:30.400Z";

const lead: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34600111222",
  email: "ana@example.com",
  horario: "tarde",
  slug: "impl",
  consent: true,
  clinic: "kp-dental",
  utms: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "implantes-madrid" },
};

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({
    client_email: "test@proj.iam.gserviceaccount.com",
    private_key: pem,
  });
}

interface Call {
  url: string;
  method: string;
  values?: string[][];
}

/** Seam de Google Sheets: token, fila 1 viva y append. Registra cada llamada. */
function mockSheets(opts: { header?: string[] } = {}) {
  const calls: Call[] = [];
  const header = opts.header ?? [...KP_DENTAL_SHEET_HEADER];
  const fn = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    let values: string[][] | undefined;
    if (init?.body) {
      try {
        values = (JSON.parse(String(init.body)) as { values?: string[][] }).values;
      } catch {
        values = undefined;
      }
    }
    calls.push({ url, method, values });
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    if (url.includes("/values/") && method === "GET") {
      return Response.json({ values: [header] });
    }
    if (url.includes(":append")) {
      return Response.json({ updates: { updatedRange: `'${KP_DENTAL_TAB}'!A2:AD2` } });
    }
    return Response.json({});
  };
  setKpDentalFetch(fn);
  return { calls };
}

const okAdapter: LeadAdapter = {
  async persistLead() {
    return undefined;
  },
};

describe("S4 · contrato de 30 columnas clonado de GOI", () => {
  it("declara los mismos 30 nombres y en el mismo orden que la cola de GOI", () => {
    expect(KP_DENTAL_SHEET_HEADER).toHaveLength(30);
    expect(KP_DENTAL_SHEET_HEADER).toEqual([...GOI_SHEET_HEADER]);
    expect(KP_DENTAL_SHEET_HEADER[0]).toBe("FECHA");
    expect(KP_DENTAL_SHEET_HEADER[9]).toBe("ENLACE WHATSAPP");
    expect(KP_DENTAL_SHEET_HEADER[26]).toBe("ID");
    expect(KP_DENTAL_SHEET_HEADER.slice(27)).toEqual(["UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN"]);
    expect(KP_DENTAL_TAB).toBe("LEADS_IMPLANTES");
  });

  it("escribe el enlace de WhatsApp en el índice 9 leyendo el mensaje de CONFIGURACION!$B$1", () => {
    const values = leadRowToAppendValues(lead, FECHA);
    expect(values).toHaveLength(30);
    expect(values[9]).toBe(WHATSAPP_LINK_FORMULA);
    expect(values[9]).toContain("CONFIGURACION!$B$1");
    expect(values[9]).toContain('INDIRECT("D" & ROW())');
    expect(values[9].startsWith("=HYPERLINK(")).toBe(true);
  });

  it("coloca contacto, ID y atribución y deja vacío el bloque de la clínica", () => {
    const values = leadRowToAppendValues(lead, FECHA);

    expect(values[0]).toBe(FECHA);
    expect(values[1]).toBe("tarde");
    expect(values[2]).toBe("Ana Pérez");
    expect(values[3]).toBe("+34600111222");
    expect(values[4]).toBe("ana@example.com");
    expect(values[26]).toMatch(/^kp-[0-9a-f]{16}$/);
    expect(values[27]).toBe("meta");
    expect(values[28]).toBe("cpc");
    expect(values[29]).toBe("implantes-madrid");

    const appOwned = new Set([0, 1, 2, 3, 4, 9, 26, 27, 28, 29]);
    values.forEach((value, index) => {
      if (appOwned.has(index)) return;
      expect(`${index}:${value}`).toBe(`${index}:`);
    });
  });

  it("la campaña nunca bloquea: vacía, ausente o recortada a 120", () => {
    expect(resolveKpCampaign({ ...lead, utms: {} })).toBe("");
    expect(resolveKpCampaign({ ...lead, utms: { utm_campaign: "   " } })).toBe("");
    expect(resolveKpCampaign({ ...lead, utms: { utm_campaign: "x".repeat(200) } })).toHaveLength(120);
  });

  it("el ID es estable para reintentos, distingue contactos y no expone la PII", () => {
    const first = resolveKpLeadId(lead);
    expect(resolveKpLeadId({ ...lead })).toBe(first);
    expect(resolveKpLeadId({ ...lead, telefono: "+34600999888" })).not.toBe(first);
    expect(first).not.toContain("600111222");
    expect(first).not.toContain("ana@example.com");
    // Un lead_id explícito del flujo existente se respeta tal cual.
    expect(resolveKpLeadId({ ...lead, lead_id: " lead-1 " })).toBe("lead-1");
  });
});

describe("S5 · append posicional con rango explícito", () => {
  afterEach(() => resetKpDentalFetch());

  it("escribe en SHEET_ID_KP_DENTAL con 'LEADS_IMPLANTES'!A:AD y USER_ENTERED", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets();

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    const append = calls.find((c) => c.method === "POST" && c.url.includes(":append"));
    expect(append).toBeDefined();
    expect(append!.url).toContain(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/`);
    expect(decodeURIComponent(append!.url)).toContain(
      `'${KP_DENTAL_TAB}'!A:AD:append?valueInputOption=USER_ENTERED`,
    );
    // Nunca A1: Google arrancaría la fila fuera de A en una hoja discontigua.
    expect(decodeURIComponent(append!.url)).not.toContain("!A1:");
    expect(append!.values).toHaveLength(1);
    const row = append!.values![0];
    expect(row).toHaveLength(30);
    expect(row[2]).toBe("Ana Pérez");
    expect(row[3]).toBe("+34600111222");
    expect(row[9]).toBe(WHATSAPP_LINK_FORMULA);
    expect(row[26]).toMatch(/^kp-[0-9a-f]{16}$/);
    expect(row[27]).toBe("meta");
    expect(row[29]).toBe("implantes-madrid");
  });

  it("lee la fila 1 de la pestaña LEADS_IMPLANTES y no reescribe el header completo", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets();

    await kpDentalAdapter.persistLead(lead, {
      SHEET_ID_KP_DENTAL: SHEET_ID,
      GOOGLE_SA_JSON: sa,
    });

    const headerRead = calls.find(
      (c) => c.method === "GET" && decodeURIComponent(c.url).includes(`'${KP_DENTAL_TAB}'!1:1`),
    );
    expect(headerRead).toBeDefined();
    // El tab ya trae las 30 columnas: no hay PUT que reescriba la fila 1.
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("falla con missing SHEET_ID_KP_DENTAL sin tocar la red", async () => {
    const sa = await makeSaJson();
    const { calls } = mockSheets();

    await expect(kpDentalAdapter.persistLead(lead, { GOOGLE_SA_JSON: sa })).rejects.toThrow(
      "missing SHEET_ID_KP_DENTAL",
    );
    expect(calls).toHaveLength(0);
  });

  it("SHEETS_MOCK=1 no toca Google (stub local)", async () => {
    const { calls } = mockSheets();
    await expect(kpDentalAdapter.persistLead(lead, { SHEETS_MOCK: "1" })).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});

describe("S4 · registro de la planilla", () => {
  it("declara la hoja, la cola de implantes y su ingesta en el contrato", () => {
    const entry = clinicSheet("kp-dental");
    expect(entry).toBeDefined();
    expect(entry!.sheetId).toBe(SHEET_ID);
    expect(entry!.ingestaTab).toBe("LEADS");
    expect(entry!.queues.map((queue) => queue.tab)).toEqual([KP_DENTAL_TAB]);
    expect(entry!.queues[0].identity).toEqual({ motivo: true });
  });

  it("el adaptador de la clínica es el de KP, no el genérico", () => {
    expect(adapterFor("kp-dental")).toBe(kpDentalAdapter);
  });
});

describe("S7 · aviso por email desde el servidor", () => {
  afterEach(() => {
    resetKpDentalFetch();
    clearRateLimit();
  });

  it("suma el buzón de la clínica a los destinatarios internos", () => {
    const to = resolveNotifyTo("kp-dental");
    expect(to).toContain("info@kpdental.es");
    expect(to.split(",")).toEqual(expect.arrayContaining(DEFAULT_NOTIFY_TO.split(",")));
  });

  it("envía un único aviso BREVO con el código de asunto propio de KP", async () => {
    clearRateLimit();
    const brevo: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      if (url.includes("api.brevo.com")) {
        brevo.push({ url, init });
        return new Response(null, { status: 201 });
      }
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    const res = await handleLeadRequest(
      {
        clinic: "kp-dental",
        nombre: "Ana Pérez",
        telefono: "600111222",
        email: "ana@example.com",
        horario: "tarde",
        slug: "impl",
        consent: true,
      },
      { BREVO_API_KEY: "brevo-test" } as Env,
      okAdapter,
      { ip: "10.77.0.1", fetchFn },
    );

    expect(res.status).toBe(200);
    expect(brevo).toHaveLength(1);
    expect(brevo[0].url).toBe("https://api.brevo.com/v3/smtp/email");
    const body = JSON.parse(String(brevo[0].init.body)) as {
      subject: string;
      to: Array<{ email: string }>;
      textContent: string;
    };
    // Código propio de la clínica + código de la landing.
    expect(body.subject).toContain("KP");
    expect(body.subject).toContain("IMP");
    expect(body.subject).not.toContain("GOI");
    expect(body.to.map((r) => r.email)).toContain("info@kpdental.es");
    expect(body.textContent).toContain("Ana Pérez");
    expect(body.textContent).toContain("600111222");
  });
});

describe("S6 · cierre en el /gracias genérico", () => {
  it("redirige a /gracias?lead_ok=1 (la misma tarjeta y el mismo píxel ya cableados)", () => {
    expect(redirectFor("kp-dental", undefined, "impl")).toBe("/gracias?lead_ok=1");
  });
});

describe("S2 · la ruta /impl sólo existe en el despliegue de KP", () => {
  const page = read("src/pages/impl.astro");

  it("se renderiza en el servidor y corta con 404 en cualquier otra clínica", () => {
    expect(page).toContain("export const prerender = false;");
    expect(page).toContain('clinic !== "kp-dental"');
    expect(page).toContain('return new Response("Not found", { status: 404 })');
  });

  it("monta el formulario de KP sobre su propio píxel", () => {
    expect(page).toContain("<FormLeadKp clinic={clinic} />");
    expect(page).toContain("pixelId={config.pixelId}");
    expect(page).toContain("getClinicConfig(clinic)");
  });
});

describe("S3 · formulario de paciente mínimo", () => {
  const form = read("src/components/FormLeadKp.astro");

  it("pide nombre y móvil obligatorios, email opcional y consentimiento", () => {
    expect(form).toMatch(/name="nombre"[\s\S]*?required/);
    expect(form).toMatch(/name="telefono"[\s\S]*?required/);
    expect(form).toContain('name="email"');
    expect(form).toContain('name="consent"');
    expect(form).toContain("type=\"checkbox\"");
  });

  it("enlaza la política de privacidad que sirve /privacidad", () => {
    expect(form).toContain('const privacyHref = "/privacidad";');
    expect(form).toContain("href={privacyHref}");
  });

  it("no añade campos de salud, texto libre ni selects de motivo", () => {
    // Lista cerrada de campos: cualquier nombre nuevo rompe este test.
    const names = [...form.matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(
      new Set(["nombre", "telefono", "email", "horario", "consent", "hp"]),
    );
    expect(form.toLowerCase()).not.toContain("<textarea");
    expect(form.toLowerCase()).not.toContain("<select");
  });
});
