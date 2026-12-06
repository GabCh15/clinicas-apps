/**
 * Landing de implantes de KP Dental (`/impl`): ingesta en la hoja de la
 * clínica, formulario de paciente y aviso por email.
 *
 * Specs: S4 (registro de la planilla), S2/S3 (ruta y formulario), S6 (redirect
 * al `/gracias` genérico) y S7 (aviso BREVO con código de asunto propio). S8 es
 * despliegue y no se ejerce aquí.
 *
 * La escritura sigue `docs/hojas-estandar.md` y la decisión del dueño de
 * 2026-12: UNA sola `LEADS` de 34 columnas para toda la clínica, un solo
 * escritor, todo por nombre contra la fila 1 viva, fecha real en hora de Madrid,
 * teléfono como texto, `DETALLE` con la sede delante y dedup por `ID`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KP_DENTAL_SHEET_ID_DEFAULT,
  KP_LEADS_COLUMN_WARN_KEY,
  KP_SHEET_TAB_LEADS,
  formatKpCampaignDate,
  kpDentalAdapter,
  kpLeadsCells,
  resetKpDentalFetch,
  resolveKpCampaign,
  resolveKpLeadId,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { FetchLike } from "../functions/api/adapters/sheets";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";
import { clinicSheet } from "../functions/api/_lib/sheetContract";
import { DEFAULT_NOTIFY_TO, resolveNotifyTo } from "../functions/api/_lib/notify";
import { clearRateLimit, handleLeadRequest, redirectFor } from "../functions/api/lead";
import { adapterFor } from "../src/pages/api/lead";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const SHEET_ID = "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U";
/** Instante fijo de entrada: 10:20 UTC = 11:20 en Madrid (CET). */
const FECHA = "2026-11-06T10:20:30.400Z";
const FECHA_MADRID = "06/11/2026 11:20";

/**
 * Id de campaña verificado en este repositorio: `campaigns/planes/goi-alineadores.yaml`
 * ("la campaña 120250361176390097") y su nombre leído de la API viva en
 * `tests/campana-dry-run.test.ts`. El nombre legible depende SÓLO del id, así que
 * el mismo id demuestra la resolución de `CAMPAÑA` en cualquier clínica.
 */
const KNOWN_CAMPAIGN_ID = "120250361176390097";
const KNOWN_CAMPAIGN_LABEL = "GOI | ALINEADORES | ABO 15 | Landing | NOV2026";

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

const okAdapter: LeadAdapter = {
  async persistLead() {
    return undefined;
  },
};

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, `spreadsheets.get` con grid data y `values` (PUT).
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  /** Filas de datos desde la fila 2. */
  rows: string[][];
}

interface SheetCall {
  kind: "token" | "grid" | "values-put" | "values-append" | "otra";
  tab?: string;
  range?: string;
  url: string;
  body?: unknown;
}

/** Cabecera del estándar (34 columnas, A..AH). */
const LEADS_HEADER = [
  "FECHA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "ORIGEN",
  "CAMPAÑA",
  "DETALLE",
  "ENVIO WHATSAPP",
  "MOTIVO DE CONSULTA",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO 24H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "FORMA DE PAGO",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "ANOTACIONES",
  "",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

const COL = {
  fecha: 0,
  nombre: 1,
  telefono: 2,
  email: 3,
  origen: 4,
  campana: 5,
  detalle: 6,
  formaPago: 19,
  presupuesto: 21,
  estado: 24,
  id: 27,
  slug: 28,
  utmSource: 29,
  utmMedium: 30,
  utmCampaign: 31,
  utmContent: 32,
  utmTerm: 33,
};

function columnIndex(letters: string): number {
  let index = 0;
  for (const ch of letters.toUpperCase()) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

function fakeSheets(tab: FakeTab) {
  const calls: SheetCall[] = [];

  const escribir = (range: string, values: string[]) => {
    const m = /^'?(.+?)'?!([A-Z]+)(\d+)/.exec(range);
    if (!m) return;
    const fila = Number(m[3]);
    if (fila === 1) return; // nunca la cabecera
    while (tab.rows.length < fila - 1) tab.rows.push([]);
    const celdas = tab.rows[fila - 2];
    const desde = columnIndex(m[2]);
    while (celdas.length < desde + values.length) celdas.push("");
    values.forEach((valor, i) => {
      celdas[desde + i] = valor;
    });
  };

  const fetchFn: FetchLike = async (url, init) => {
    const metodo = init?.method ?? "GET";
    if (url.includes("oauth2.googleapis.com/token")) {
      calls.push({ kind: "token", url });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    const descodificada = decodeURIComponent(url);
    if (metodo === "GET" && descodificada.includes("includeGridData=true")) {
      const pedida = /ranges=([^!]+)!/.exec(descodificada)?.[1]?.replace(/^'|'$/g, "") ?? "";
      calls.push({ kind: "grid", tab: pedida, url: descodificada });
      if (pedida !== KP_SHEET_TAB_LEADS) return new Response("not found", { status: 404 });
      const toCells = (row: string[]) =>
        row.map((value) => (value ? { userEnteredValue: { stringValue: value } } : {}));
      return Response.json({
        sheets: [
          {
            properties: { title: pedida, sheetId: 1684738129 },
            data: [{ rowData: [{ values: toCells(tab.header) }, ...tab.rows.map((row) => ({ values: toCells(row) }))] }],
          },
        ],
      });
    }
    if (descodificada.includes(":append")) {
      calls.push({ kind: "values-append", url: descodificada });
      return new Response("append prohibido", { status: 500 });
    }
    if (metodo === "PUT") {
      const range = decodeURIComponent(/\/values\/(.+)\?/.exec(descodificada)?.[1] ?? "");
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-put", range, url: descodificada, body });
      escribir(range, body.values[0]);
      return Response.json({});
    }
    calls.push({ kind: "otra", url: descodificada });
    return Response.json({});
  };

  setKpDentalFetch(fetchFn);
  return { calls };
}

const env = (sa: string): Env => ({ SHEET_ID_KP_DENTAL: SHEET_ID, GOOGLE_SA_JSON: sa });

/**
 * Congela el reloj en el instante del lead: la fecha que se escribe es
 * determinista (hora de Madrid de un instante fijo), no la del test run.
 */
function freezeClock(): void {
  vi.useFakeTimers({ now: new Date(FECHA) });
}

/** Celda de una fila por NOMBRE de columna (nunca por posición fija). */
function celdaPorNombre(tab: FakeTab, fila: number, nombre: string): string {
  const row = tab.rows[fila - 2] ?? [];
  return String(row[tab.header.indexOf(nombre)] ?? "");
}

afterEach(() => {
  vi.useRealTimers();
  resetKpDentalFetch();
});

/* -------------------------------------------------------------------------- *
 * Vocabulario: lo único que la app nombra (el layout es de la hoja).
 * ------------------------------------------------------------------------ */

describe("S10 · vocabulario de la LEADS del estándar", () => {
  it("aporta el bloque de identidad y atribución, por NOMBRE", () => {
    const cells = kpLeadsCells(lead, FECHA);
    expect(cells).not.toHaveProperty("CONTACTO WHATSAPP");
    expect(cells.NOMBRE).toBe("Ana Pérez");
    expect(cells.TELEFONO).toBe("'+34600111222");
    expect(cells.EMAIL).toBe("ana@example.com");
    expect(cells.ORIGEN).toBe("Implantes");
    expect(cells.SLUG).toBe("impl");
    expect(cells["CAMPAÑA"]).toBe("implantes-madrid");
    expect(cells.UTM_CAMPAIGN).toBe("implantes-madrid");
    expect(cells.DETALLE).toBe("Horario de llamada: Tarde");
  });

  it("la campaña nunca bloquea: vacía, ausente o recortada a 120", () => {
    expect(resolveKpCampaign({ ...lead, utms: {} })).toBe("");
    expect(resolveKpCampaign({ ...lead, utms: { utm_campaign: "  " } })).toBe("");
    expect(resolveKpCampaign({ ...lead, utms: { utm_campaign: "x".repeat(200) } })).toHaveLength(120);
    expect(resolveKpCampaign({ ...lead, utms: { utm_campaign: 7 as never } })).toBe("");
  });

  it("el ID es estable para reintentos, distingue contactos y no expone la PII", () => {
    const id = resolveKpLeadId(lead);
    expect(id).toBe(resolveKpLeadId({ ...lead }));
    expect(id).toMatch(/^kp-[0-9a-f]{16}$/);
    expect(id).not.toContain("Ana");
    expect(resolveKpLeadId({ ...lead, telefono: "600000000" })).not.toBe(id);
    // Un id explícito se respeta: es la llave que cruza los dos pasos.
    expect(resolveKpLeadId({ ...lead, lead_id: "kp-abc123" })).toBe("kp-abc123");
  });
});

describe("S10 · la fecha es real y en hora de Madrid", () => {
  it("formatea `dd/mm/aaaa hh:mm` en Madrid", () => {
    expect(formatKpCampaignDate(FECHA)).toBe(FECHA_MADRID);
    expect(formatKpCampaignDate("no-es-una-fecha")).toBe("");
  });

  it("la fila nueva lleva la fecha real, no el ISO crudo", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tab: FakeTab = { header: [...LEADS_HEADER], rows: [] };
    fakeSheets(tab);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(celdaPorNombre(tab, 2, "FECHA")).toBe(FECHA_MADRID);
    // Y viaja en USER_ENTERED: la hoja la guarda como fecha, no como texto.
    expect((kpLeadsCells(lead, FECHA) as Record<string, string>).FECHA).toBe(FECHA_MADRID);
  });
});

/* -------------------------------------------------------------------------- *
 * Escritura: una fila, por nombre, sin tocar las columnas de la clínica.
 * ------------------------------------------------------------------------ */

describe("S10 · escritura de la fila nueva", () => {
  it("escribe fecha, nombre, teléfono, email, origen y atribución en su columna", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tab: FakeTab = { header: [...LEADS_HEADER], rows: [] };
    fakeSheets(tab);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(celdaPorNombre(tab, 2, "FECHA")).toBe(FECHA_MADRID);
    expect(celdaPorNombre(tab, 2, "NOMBRE")).toBe("Ana Pérez");
    expect(celdaPorNombre(tab, 2, "TELEFONO")).toBe("'+34600111222");
    expect(celdaPorNombre(tab, 2, "EMAIL")).toBe("ana@example.com");
    expect(celdaPorNombre(tab, 2, "ORIGEN")).toBe("Implantes");
    expect(celdaPorNombre(tab, 2, "CAMPAÑA")).toBe("implantes-madrid");
    expect(celdaPorNombre(tab, 2, "UTM_SOURCE")).toBe("meta");
    expect(celdaPorNombre(tab, 2, "UTM_MEDIUM")).toBe("cpc");
    expect(celdaPorNombre(tab, 2, "SLUG")).toBe("impl");
    expect(celdaPorNombre(tab, 2, "ID")).toBe(resolveKpLeadId(lead));
  });

  it("NO escribe en las columnas de la clínica", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tab: FakeTab = { header: [...LEADS_HEADER], rows: [] };
    fakeSheets(tab);

    await kpDentalAdapter.persistLead(lead, env(sa));

    for (const delDueno of ["MOTIVO DE CONSULTA", "FORMA DE PAGO", "ESTADO", "PRESUPUESTO (€)", "ENVIO WHATSAPP"]) {
      expect(celdaPorNombre(tab, 2, delDueno), delDueno).toBe("");
    }
  });

  it("la fila se alinea contra la fila 1 VIVA: una columna nueva del dueño no la desparrama", async () => {
    freezeClock();
    const sa = await makeSaJson();
    // El dueño inserta una columna suya en medio: todo lo de la app se mueve.
    const header = [...LEADS_HEADER];
    header.splice(3, 0, "COLUMNA DEL DUEÑO");
    const tab: FakeTab = { header, rows: [] };
    fakeSheets(tab);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(celdaPorNombre(tab, 2, "NOMBRE")).toBe("Ana Pérez");
    expect(celdaPorNombre(tab, 2, "TELEFONO")).toBe("'+34600111222");
    expect(celdaPorNombre(tab, 2, "EMAIL")).toBe("ana@example.com");
    expect(celdaPorNombre(tab, 2, "COLUMNA DEL DUEÑO")).toBe("");
    expect(celdaPorNombre(tab, 2, "ID")).toBe(resolveKpLeadId(lead));
  });

  it("nunca usa append y gasta una lectura y una escritura", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tab: FakeTab = { header: [...LEADS_HEADER], rows: [] };
    const { calls } = fakeSheets(tab);

    await kpDentalAdapter.persistLead(lead, env(sa));

    expect(calls.filter((call) => call.kind === "values-append")).toHaveLength(0);
    expect(calls.filter((call) => call.kind === "grid")).toHaveLength(1);
    expect(calls.filter((call) => call.kind === "values-put")).toHaveLength(1);
  });

  it("una columna ausente avisa y NO tira el alta (ni la escribe dos veces)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sa = await makeSaJson();
    const tab: FakeTab = { header: LEADS_HEADER.filter((name) => name !== "TELEFONO"), rows: [] };
    fakeSheets(tab);

    const result = await kpDentalAdapter.persistLead(lead, env(sa));

    expect(result).toMatchObject({ id: expect.any(String) });
    const aviso = warn.mock.calls.find((call) => call[0] === KP_LEADS_COLUMN_WARN_KEY);
    expect(aviso?.[1]).toEqual(["TELEFONO"]);
    expect(tab.rows).toHaveLength(1);
    expect(celdaPorNombre(tab, 2, "NOMBRE")).toBe("Ana Pérez");
    warn.mockRestore();
  });

  it("una fila 1 vacía falla con 502 y no adivina ningún layout", async () => {
    const sa = await makeSaJson();
    const tab: FakeTab = { header: [], rows: [] };
    const { calls } = fakeSheets(tab);

    await expect(kpDentalAdapter.persistLead(lead, env(sa))).rejects.toThrow(
      `sheets_header_mismatch:${KP_SHEET_TAB_LEADS} empty header`,
    );
    expect(calls.filter((call) => call.kind === "values-put")).toHaveLength(0);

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
      env(sa),
      kpDentalAdapter,
    );
    expect(res.status).toBe(502);
    expect(String(res.json.error)).toContain("sheets_header_mismatch");
  });

  it("sin SHEET_ID_KP_DENTAL en el entorno usa la hoja declarada en el código", async () => {
    const sa = await makeSaJson();
    const tab: FakeTab = { header: [...LEADS_HEADER], rows: [] };
    const { calls } = fakeSheets(tab);

    await kpDentalAdapter.persistLead(lead, { GOOGLE_SA_JSON: sa });

    const hojas = calls.filter((call) => call.url.includes("sheets.googleapis.com"));
    expect(hojas.length).toBeGreaterThan(0);
    expect(hojas.every((call) => call.url.includes(KP_DENTAL_SHEET_ID_DEFAULT))).toBe(true);
  });

  it("SHEETS_MOCK=1 no toca Google (stub local)", async () => {
    const tab: FakeTab = { header: [...LEADS_HEADER], rows: [] };
    const { calls } = fakeSheets(tab);
    await expect(kpDentalAdapter.persistLead(lead, { SHEETS_MOCK: "1" })).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- *
 * Atribución: `CAMPAÑA` es el nombre legible y `UTM_CAMPAIGN` el id crudo.
 * ------------------------------------------------------------------------ */

describe("S9 · atribución en la misma fila", () => {
  it("`CAMPAÑA` lleva el nombre legible del id verificado", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tab: FakeTab = { header: [...LEADS_HEADER], rows: [] };
    fakeSheets(tab);

    await kpDentalAdapter.persistLead(
      { ...lead, utms: { ...lead.utms, utm_campaign: KNOWN_CAMPAIGN_ID } },
      env(sa),
    );

    expect(celdaPorNombre(tab, 2, "UTM_CAMPAIGN")).toBe(KNOWN_CAMPAIGN_ID);
    expect(celdaPorNombre(tab, 2, "CAMPAÑA")).toBe(KNOWN_CAMPAIGN_LABEL);
  });

  it("un id que no está en el catálogo deja el id crudo, nunca una celda vacía", async () => {
    freezeClock();
    const sa = await makeSaJson();
    const tab: FakeTab = { header: [...LEADS_HEADER], rows: [] };
    fakeSheets(tab);

    await kpDentalAdapter.persistLead(
      { ...lead, utms: { ...lead.utms, utm_campaign: "campana-x" } },
      env(sa),
    );

    expect(celdaPorNombre(tab, 2, "CAMPAÑA")).toBe("campana-x");
  });
});

/* -------------------------------------------------------------------------- *
 * S4 · registro de la planilla.
 * ------------------------------------------------------------------------ */

describe("S4 · registro de la planilla", () => {
  it("declara la hoja y su ingesta `LEADS`: la pestaña se materializa, no se improvisa", () => {
    const entry = clinicSheet("kp-dental");
    expect(entry).toBeDefined();
    expect(entry!.sheetId).toBe(SHEET_ID);
    expect(entry!.ingestaTab).toBe("LEADS");
    // Las pestañas por sede y la cola histórica siguen declaradas (existen en la
    // hoja), pero la app ya no escribe ahí: lo dice la nota del contrato.
    expect(entry!.note).toContain("SÓLO `LEADS`");
  });

  it("el adaptador de la clínica es el de KP, no el genérico", () => {
    expect(adapterFor("kp-dental")).toBe(kpDentalAdapter);
  });
});

/* -------------------------------------------------------------------------- *
 * S7 · aviso por email desde el servidor.
 * ------------------------------------------------------------------------ */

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

describe("S3 · formulario de paciente mínimo", () => {
  const form = read("src/components/FormLeadKp.astro");

  it("pide nombre y móvil obligatorios, email opcional y consentimiento", () => {
    expect(form).toMatch(/name="nombre"[\s\S]*?required/);
    expect(form).toMatch(/name="telefono"[\s\S]*?required/);
    expect(form).toContain('name="email"');
    // El consentimiento es informativo ("al enviar aceptas la política"), sin
    // checkbox: viaja como hidden con value="on".
    expect(form).toContain('<input name="consent" type="hidden" value="on" />');
    expect(form).not.toContain('type="checkbox"');
  });

  it("enlaza la política de privacidad que sirve /privacidad", () => {
    expect(form).toContain('const privacyHref = "/privacidad";');
    expect(form).toContain("href={privacyHref}");
  });

  it("recupera los errores en una pantalla amarilla con aviso accesible y el mismo formulario", () => {
    expect(form).toContain("Ups, no hemos podido enviar tus datos");
    expect(form).toContain("data-kp-error-screen-header");
    expect(form).toContain('background: #ffdd57 !important');
    expect(form).toContain('background: #44447f !important');
    expect(form).toContain('gap: 0.75rem !important');
    expect(form).toContain('margin-top: 1rem !important');
    expect(form).toContain('form.classList.add("kp-error-screen")');
  });

  it("usa los placeholders breves en mayúsculas por defecto", () => {
    expect(form).toContain('namePlaceholder = "TU NOMBRE"');
    expect(form).toContain('phonePlaceholder = "TELÉFONO"');
    expect(form).toContain('emailPlaceholder = "EMAIL (opcional)"');
  });

  it("mantiene un solo paso y usa radios cerrados en vez de texto libre", () => {
    const names = [...form.matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(
      new Set(["nombre", "telefono", "email", "nomina", "forma_pago", "cuota_mensual", "consent", "hp"]),
    );
    // Sin campo de texto libre (Meta/RGPD) ni horario: un solo paso.
    expect(form).not.toContain("<textarea");
    expect(form).not.toContain('name="situacion"');
    expect(form).not.toContain('name="horario"');
    expect(form).not.toContain("progressive");
    expect(form.toLowerCase()).not.toContain("<select");
  });
});
