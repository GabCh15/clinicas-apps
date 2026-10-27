import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateLead } from "../functions/api/_lib/validate";
import {
  resolveDoctorTouronCampaign,
  leadRowToAppendValues,
  leadRowToTouronRawValues,
  doctorTouronAdapter,
  setDoctorTouronFetch,
  resetDoctorTouronFetch,
  DOCTOR_TOURON_RAW_HEADER,
  DOCTOR_TOURON_RAW_TAB,
  DOCTOR_TOURON_SHEET_HEADER,
  SHEET_TAB_DOCTOR_TOURON,
} from "../functions/api/adapters/doctor-touron";
import { ensureHeaderAndAppend, findLastContentRow } from "../functions/api/adapters/sheets";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

/**
 * Fila 1 viva medida en `LEADS_IMPLANTES`: 32 columnas (A..AF) heredadas de una
 * plantilla. NOMBRE está en C y CAMPAÑA en Y (25); el resto de huecos son
 * columnas de plantilla que la app no escribe.
 */
const FAMILY_LIVE_HEADER: string[] = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "INTENTO CONTACTO #1",
  "INTENTO CONTACTO #2",
  "INTENTO CONTACTO #3",
  "ENLACE WHATSAPP",
  "FECHA DE CITA",
  "PRESUPUESTO",
  "ESTADO",
  ...new Array(12).fill(""),
  "CAMPAÑA",
  ...new Array(7).fill(""),
];

/** Fila de 32 celdas a partir de un mapa columna (1-based) → valor. */
function familyRow(cells: Record<number, string>): string[] {
  const row = new Array(FAMILY_LIVE_HEADER.length).fill("");
  for (const [col, value] of Object.entries(cells)) row[Number(col) - 1] = value;
  return row;
}

/**
 * Fake de la Sheets API para escaneos por bloques: `content` mapea fila
 * (1-based) → celdas. Cada GET de bloque devuelve el tramo pedido recortado a
 * su última fila con contenido (como Google) o `values: []` si está vacío.
 */
function fakeSheetApi(
  content: Map<number, string[]>,
  calls: { url: string; method: string; body?: string }[] = [],
) {
  return (async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
    if (method !== "GET") return Response.json({});
    const decoded = decodeURIComponent(url);
    const header = content.get(1) ?? [];
    if (decoded.includes("!1:1")) {
      return Response.json(header.length > 0 ? { values: [header] } : { values: [] });
    }
    const m = decoded.match(/!A(\d+):[A-Z]+(\d+)$/);
    if (!m) return Response.json({ values: [] });
    const start = Number(m[1]);
    const end = Number(m[2]);
    let lastRow = start - 1;
    for (let r = start; r <= end; r += 1) if (content.has(r)) lastRow = r;
    if (lastRow < start) return Response.json({ values: [] });
    const values: string[][] = [];
    for (let r = start; r <= lastRow; r += 1) {
      const cells = content.get(r) ?? [];
      values.push(header.map((_, i) => cells[i] ?? ""));
    }
    return Response.json({ values });
  }) as typeof fetch;
}

async function makeSaJson(): Promise<string> {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

describe("doctor touron jornada-implantes-octubre", () => {
  it("el formulario envía slug fijo jornada-implantes-octubre", () => {
    const src = read("src/components/FormLeadTouron.astro");
    expect(src).toContain('slug: "jornada-implantes-octubre"');
  });

  it("email opcional en el formulario (sin required, con placeholder)", () => {
    const src = read("src/components/FormLeadTouron.astro");
    expect(src).toContain('placeholder="Tu email (opcional)"');
    expect(src).not.toMatch(/name="email"[^>]*required/);
  });

  it("validate acepta el slug y lo guarda en la fila; email opcional", () => {
    const r = validateLead({
      clinic: "doctor-touron",
      slug: "jornada-implantes-octubre",
      nombre: "Ana",
      telefono: "612345678",
      horario: "manana",
      consent: true,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.slug).toBe("jornada-implantes-octubre");
      expect(r.row.email).toBeUndefined();
    }
  });

  it("CAMPAÑA usa utm_campaign y si no hay, el slug (sin mezclar orígenes)", () => {
    const base = { nombre: "Ana", telefono: "612345678", consent: true as const, clinic: "doctor-touron", utms: {} };
    expect(resolveDoctorTouronCampaign({ ...base, slug: "jornada-implantes-octubre" })).toBe("jornada-implantes-octubre");
    expect(
      resolveDoctorTouronCampaign({ ...base, slug: "jornada-implantes-octubre", utms: { utm_campaign: "oct-meta" } }),
    ).toBe("oct-meta");
    expect(resolveDoctorTouronCampaign({ ...base })).toBe("");
  });

  it("la fila serializada lleva la campaña resuelta en la última columna", () => {
    const row = {
      nombre: "Ana",
      telefono: "612345678",
      consent: true as const,
      clinic: "doctor-touron",
      utms: {},
      slug: "jornada-implantes-octubre",
    };
    expect(leadRowToAppendValues(row, "F")[5]).toBe("jornada-implantes-octubre");
  });

  it("placeAfterLastContentRow: escribe con PUT en A justo debajo del último lead (sin POST append)", async () => {
    const live = ["FECHA", "HORARIO", "NOMBRE", "MÓVIL", "EMAIL", "CAMPAÑA"];
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetchFn = (async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
      if (method === "GET" && decodeURIComponent(url).includes("!1:1")) {
        return Response.json({ values: [live] });
      }
      if (method === "GET") {
        const m = decodeURIComponent(url).match(/A(\d+):[A-Z]+(\d+)/);
        // Solo el primer bloque trae contenido; el resto vacío (fin de hoja).
        if (m && Number(m[1]) > 1) return Response.json({ values: [] });
        // Escaneo A:BK: cabecera + 2 leads + fila de totales con SUM.
        return Response.json({
          values: [
            live,
            ["2026-10-24T10:00:00.000Z", "manana", "A", "600000001", "", ""],
            ["", "", "", "", "", ""],
            ["", "", "", "", "", ""],
            ["", "", "", "", "", "=SUM(F1:F4)"],
          ],
        });
      }
      return Response.json({});
    }) as typeof fetch;
    const where = await ensureHeaderAndAppend({
      fetchFn,
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: "LEADS_IMPLANTES",
      header: [...live],
      row: ["F", "manana", "Prueba", "600000099", "", "jornada-implantes-octubre"],
      placeAfterLastContentRow: true,
    });
    // La última fila con contenido es la 5 (totales con SUM): PUT en A6:F6.
    expect(where).toBe("'LEADS_IMPLANTES'!A6:F6");
    expect(calls.some((c) => c.method === "POST" && c.url.includes(":append"))).toBe(false);
    const put = calls.find((c) => c.method === "PUT" && decodeURIComponent(c.url).includes("A6:F6"));
    expect(put).toBeDefined();
    expect(JSON.parse(put!.body!).values).toEqual([
      ["F", "manana", "Prueba", "600000099", "", "jornada-implantes-octubre"],
    ]);
  });

  it("escanea SOLO las columnas declaradas: un valor suelto en BK no mueve el ancla", async () => {
    const live = ["ID", "FECHA ENTRADA", "NOMBRE", "MÓVIL", "EMAIL", "SLUG"];
    const calls: { url: string; method: string }[] = [];
    const fetchFn = (async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (method === "GET" && decodeURIComponent(url).includes("!1:1")) {
        return Response.json({ values: [live] });
      }
      if (method === "GET") {
        const m = decodeURIComponent(url).match(/A(\d+):([A-Z]+)(\d+)/);
        if (!m) return Response.json({ values: [] });
        const start = Number(m[1]);
        if (start > 1) {
          // El bloque profundo trae basura SOLO en BK (columna 63, fuera del header).
          if (start === 401) {
            const fila = new Array(63).fill("");
            fila[62] = "nota interna";
            return Response.json({ values: [fila] });
          }
          return Response.json({ values: [] });
        }
        return Response.json({
          values: [
            live,
            ["id-1", "2026-10-25", "Uno", "600000001", "", "x"],
            ["id-2", "2026-10-26", "Dos", "600000002", "", "x"],
          ],
        });
      }
      return Response.json({});
    }) as typeof fetch;

    const where = await ensureHeaderAndAppend({
      fetchFn,
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: "LEADS",
      header: [...live],
      row: ["id-3", "2026-10-27", "Tres", "600000003", "", "jornada-implantes-octubre"],
      placeAfterLastContentRow: true,
    });

    // Cae justo debajo del último lead real, no al fondo de la hoja.
    expect(where).toBe("'LEADS'!A4:F4");
    // Y el barrido nunca pidió columnas fuera del header declarado (nada de BK).
    const escaneos = calls.filter(
      (c) => c.method === "GET" && !decodeURIComponent(c.url).includes("!1:1") && /A\d+:/.test(decodeURIComponent(c.url)),
    );
    expect(escaneos.length).toBeGreaterThan(0);
    for (const e of escaneos) expect(decodeURIComponent(e.url)).not.toContain("BK");
  });

  it("la pestaña familia ancla en NOMBRE: los totales no empujan el lead al fondo", async () => {
    const content = new Map<number, string[]>();
    content.set(1, [...FAMILY_LIVE_HEADER]);
    // Fila 214: lead completo (A..E + CAMPAÑA en Y).
    content.set(
      214,
      familyRow({ 1: "2026-10-01T10:00:00.000Z", 2: "manana", 3: "Luisa Pabon", 4: "600000214", 5: "luisa@example.com", 25: "jornada-implantes-octubre" }),
    );
    // Fila 215: último lead real, SIN nada en A (medido en vivo: Mercedes).
    content.set(
      215,
      familyRow({ 3: "Mercedes Pintos", 4: "600000215", 9: "https://wa.me/600000215", 11: "3.500", 15: "pendiente", 16: "219785", 17: "107740", 18: "71665" }),
    );
    // Fila 228: totales de la plantilla, solo P/Q/R (nada de NOMBRE).
    content.set(228, familyRow({ 16: "219.785,00 €", 17: "107.740,00 €", 18: "71.665,00 €" }));
    const calls: { url: string; method: string; body?: string }[] = [];

    const where = await ensureHeaderAndAppend({
      fetchFn: fakeSheetApi(content, calls),
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: SHEET_TAB_DOCTOR_TOURON,
      header: [...DOCTOR_TOURON_SHEET_HEADER],
      row: ["F", "manana", "Prueba", "600000099", "", "jornada-implantes-octubre"],
      placeAfterLastContentRow: true,
      anchorColumn: 3,
    });

    // El ancla es el último NOMBRE (fila 215) → PUT en la 216, encima
    // de los totales de la 228 (que solo tienen P/Q/R).
    expect(where).toBe("'LEADS_IMPLANTES'!A216:AF216");
    expect(calls.some((c) => c.method === "PUT" && decodeURIComponent(c.url).includes("A229:"))).toBe(false);
    const put = calls.find((c) => c.method === "PUT" && decodeURIComponent(c.url).includes("A216:AF216"));
    expect(put).toBeDefined();
    const values = JSON.parse(put!.body!).values[0];
    expect(values).toHaveLength(FAMILY_LIVE_HEADER.length);
    // Nombre bajo NOMBRE (C) y campaña bajo CAMPAÑA (Y).
    expect(values[2]).toBe("Prueba");
    expect(values[24]).toBe("jornada-implantes-octubre");
  });

  it("con anchorColumn, un valor suelto en Y no mueve el ancla", async () => {
    const content = new Map<number, string[]>();
    content.set(1, [...FAMILY_LIVE_HEADER]);
    content.set(2, familyRow({ 3: "Uno" }));
    content.set(3, familyRow({ 3: "Dos" }));
    // Resto de nota heredada de la plantilla: solo CAMPAÑA (Y), sin NOMBRE.
    content.set(300, familyRow({ 25: "jornada-implantes-octubre" }));

    const where = await ensureHeaderAndAppend({
      fetchFn: fakeSheetApi(content),
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: SHEET_TAB_DOCTOR_TOURON,
      header: [...DOCTOR_TOURON_SHEET_HEADER],
      row: ["F", "manana", "Tres", "600000099", "", "jornada-implantes-octubre"],
      placeAfterLastContentRow: true,
      anchorColumn: 3,
    });

    // Último NOMBRE en la fila 3 → el lead entra en la 4, no en la 301.
    expect(where).toBe("'LEADS_IMPLANTES'!A4:AF4");
  });

  it("preserve: sin anchorColumn, findLastContentRow sigue contando cualquier celda del ancho", async () => {
    const content = new Map<number, string[]>();
    content.set(1, [...FAMILY_LIVE_HEADER]);
    content.set(228, familyRow({ 16: "219.785,00 €", 17: "107.740,00 €", 18: "71.665,00 €" }));
    const fetchFn = fakeSheetApi(content);

    // Comportamiento histórico (otros llamadores): cualquier celda dentro del
    // ancho declarado cuenta, incluida la fila de totales.
    expect(
      await findLastContentRow({ fetchFn, accessToken: "tok", sheetId: "sheet-1", tab: SHEET_TAB_DOCTOR_TOURON, width: 32 }),
    ).toBe(228);
    // Con ancla en NOMBRE ese mismo contenido no cuenta: solo la fila 1 (header).
    expect(
      await findLastContentRow({
        fetchFn,
        accessToken: "tok",
        sheetId: "sheet-1",
        tab: SHEET_TAB_DOCTOR_TOURON,
        width: 32,
        anchorColumn: 3,
      }),
    ).toBe(1);
    // Si ninguna fila tiene valor en la columna ancla, se cae a 0 (fila 2).
    const sinNombre = new Map<number, string[]>([[1, ["FECHA", "HORARIO"]]]);
    expect(
      await findLastContentRow({
        fetchFn: fakeSheetApi(sinNombre),
        accessToken: "tok",
        sheetId: "sheet-1",
        tab: SHEET_TAB_DOCTOR_TOURON,
        width: 2,
        anchorColumn: 3,
      }),
    ).toBe(0);
  });

  it("un valor dentro del header declarado, muy abajo, sí se respeta (no pisa filas)", async () => {
    const live = ["ID", "FECHA ENTRADA", "NOMBRE", "MÓVIL", "EMAIL", "SLUG"];
    const fetchFn = (async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      if (method === "GET" && decodeURIComponent(url).includes("!1:1")) {
        return Response.json({ values: [live] });
      }
      if (method === "GET") {
        const m = decodeURIComponent(url).match(/A(\d+):[A-Z]+(\d+)/);
        if (!m) return Response.json({ values: [] });
        const start = Number(m[1]);
        if (start === 401) {
          return Response.json({
            values: [
              ["", "", "", "", "", ""],
              ["id-9", "2026-09-01", "Viejo", "600000009", "", "x"],
            ],
          });
        }
        if (start > 401) return Response.json({ values: [] });
        return Response.json({ values: [live, ["id-1", "2026-10-25", "Uno", "600000001", "", "x"]] });
      }
      return Response.json({});
    }) as typeof fetch;

    const where = await ensureHeaderAndAppend({
      fetchFn,
      accessToken: "tok",
      sheetId: "sheet-1",
      tab: "LEADS",
      header: [...live],
      row: ["id-3", "2026-10-27", "Tres", "600000003", "", "jornada-implantes-octubre"],
      placeAfterLastContentRow: true,
    });
    // El último contenido real está en la fila 402 → se escribe en la 403.
    expect(where).toBe("'LEADS'!A403:F403");
  });
});

describe("doctor touron dual-write a LEADS", () => {
  afterEach(() => {
    resetDoctorTouronFetch();
  });

  it("la fila bruta lleva ID + UTMs en orden canónico y exige lead_id", () => {
    const base = {
      nombre: "Ana",
      telefono: "612345678",
      consent: true as const,
      clinic: "doctor-touron",
      utms: { utm_source: "meta", utm_campaign: "oct" },
      slug: "jornada-implantes-octubre",
    };
    expect(() => leadRowToTouronRawValues(base)).toThrow("missing_lead_id");
    const row = leadRowToTouronRawValues({ ...base, lead_id: "L1" }, "F");
    expect(row).toHaveLength(DOCTOR_TOURON_RAW_HEADER.length);
    expect(row).toEqual(["L1", "F", "Ana", "612345678", "", "jornada-implantes-octubre", "meta", "", "oct", "", ""]);
  });

  it("persist escribe familia en la familia y bruta en LEADS con el mismo lead_id y fecha", async () => {
    // Fila 1 viva de la familia: los 6 nombres declarados + relleno hasta 25.
    const liveFamily = [
      "FECHA ENTRADA",
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
      "CAMPAÑA",
      ...new Array(19).fill(""),
    ];
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetchFn = (async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
      const decoded = decodeURIComponent(url);
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "tok", expires_in: 3600 });
      }
      if (method === "GET" && decoded.includes("!1:1")) {
        // LEADS arranca vacío (se crea su header); la familia ya tiene el suyo.
        return Response.json({ values: decoded.includes("LEADS_IMPLANTES") ? [liveFamily] : [] });
      }
      if (method === "GET") {
        // Escaneo del ancho declarado: solo la familia tiene contenido (2 filas de leads).
        // Cada lead real lleva NOMBRE en C, que es el ancla del tab familia.
        if (/A1:[A-Z]+200/.test(decoded) && decoded.includes("LEADS_IMPLANTES")) {
          return Response.json({ values: [liveFamily, ["", "", "Uno"], ["", "", "Dos"]] });
        }
        return Response.json({ values: [] });
      }
      return Response.json({});
    }) as typeof fetch;
    setDoctorTouronFetch(fetchFn);
    const { handleLeadRequest } = await import("../functions/api/lead");
    const r = await handleLeadRequest(
      { clinic: "doctor-touron", slug: "jornada-implantes-octubre", nombre: "Ana", telefono: "612345678", horario: "manana", consent: true, utms: { utm_source: "meta" } },
      { SHEETS_MOCK: undefined, GOOGLE_SA_JSON: await makeSaJson() } as never,
      doctorTouronAdapter,
    );
    expect(r.status).toBe(200);
    // Sin POST append en ningún tab: todo va por PUT determinista.
    expect(calls.some((c) => c.method === "POST" && c.url.includes(":append"))).toBe(false);
    const puts = calls.filter((c) => c.method === "PUT" && decodeURIComponent(c.url).includes("/values/"));
    // Familia: 3 filas con contenido → la nueva entra en la 4.
    const fam = puts.find((c) => decodeURIComponent(c.url).includes(`'${SHEET_TAB_DOCTOR_TOURON}'!A4:`));
    expect(fam, "familia en la fila 4").toBeDefined();
    const famValues = JSON.parse(fam!.body!).values[0];
    expect(famValues[0]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(famValues.slice(1, 6)).toEqual(["manana", "Ana", "612345678", "", "jornada-implantes-octubre"]);
    // LEADS: header creado (tab vacío) + fila bruta en A2 con el mismo timestamp.
    const rawHeader = puts.find((c) => decodeURIComponent(c.url).includes(`'${DOCTOR_TOURON_RAW_TAB}'!A1:`));
    expect(rawHeader, "header LEADS creado").toBeDefined();
    expect(JSON.parse(rawHeader!.body!).values[0]).toEqual([...DOCTOR_TOURON_RAW_HEADER]);
    const raw = puts.find((c) => decodeURIComponent(c.url).includes(`'${DOCTOR_TOURON_RAW_TAB}'!A2:`));
    expect(raw, "bruta en A2").toBeDefined();
    const rawValues = JSON.parse(raw!.body!).values[0];
    expect(rawValues).toHaveLength(DOCTOR_TOURON_RAW_HEADER.length);
    expect(rawValues[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(rawValues[1]).toBe(famValues[0]);
    expect(rawValues.slice(2, 6)).toEqual(["Ana", "612345678", "", "jornada-implantes-octubre"]);
    expect(rawValues[6]).toBe("meta");
    resetDoctorTouronFetch();
  });
});
