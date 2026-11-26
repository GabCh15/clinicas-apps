/**
 * Laheradental · flujo de leads (`/impl`) y despliegue
 * (odd/tasks/lahera-dental.md: S2, S4, T6, T7).
 *
 * Las reglas que fijan estas pruebas:
 * - `/impl` de Laheradental es el formulario compartido de UN paso (nombre,
 *   teléfono, email opcional y consentimiento), así que NO exige `horario` —
 *   igual que `isTouronImplantes`. Un horario inventado se sigue rechazando.
 * - La hoja de Laheradental todavía no tiene ID (el dueño no lo ha entregado).
 *   El adaptador se NIEGA a escribir con la constante vacía y lanza un error que
 *   nombra lo que falta: nunca devuelve ok ni se salta la escritura en silencio.
 * - Con ID, cada lead deja DOS filas: la pestaña de campaña de la clínica y la
 *   consolidada `LEADS` (11 columnas canónicas + `CAMPAÑA` con el nombre legible
 *   de `campaignLabel`).
 * - El despliegue de la clínica está cableado en su matriz de CI, en su script
 *   de desarrollo y en la consola de operación del VPS.
 *
 * El fetch está simulado: ninguna prueba toca una hoja real.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { validateLead } from "../functions/api/_lib/validate";
import { campaignLabel } from "../functions/api/_lib/campanas";
import { requiredIngestaHeader, requiredQueueHeader } from "../functions/api/_lib/sheetContract";
import {
  LAHERA_DENTAL_SHEET_ID,
  LAHERA_DENTAL_SHEET_HEADER,
  persistLaheraDentalLead,
  laheraDentalAdapter,
  laheraDentalSheetId,
  leadRowToAppendValues,
  resetLaheraDentalFetch,
  setLaheraDentalFetch,
  SHEET_TAB_LAHERA_DENTAL,
} from "../functions/api/adapters/lahera-dental";
import { ADAPTERS } from "../functions/api/adapters/registry";
import type { Env, LeadRow } from "../functions/api/adapters/base";
import type { FetchLike } from "../functions/api/adapters/sheets";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const CLINIC = "lahera-dental";
const CLINIC_PAGE = "src/clinics/lahera-dental/implantes.astro";

/** ID de hoja de mentira: SÓLO para las pruebas. Nunca entra en el código. */
const TEST_SHEET_ID = "hoja-de-pruebas-lahera";

/** Pestaña consolidada de la casa. */
const INGESTA_TAB = "LEADS";

/** Id de campaña verificado en este repositorio (`campaigns/planes/…`). */
const KNOWN_CAMPAIGN_ID = "120250361176390097";
const KNOWN_CAMPAIGN_LABEL = campaignLabel(KNOWN_CAMPAIGN_ID);

const FECHA = "2026-11-06T10:20:30.400Z";

const LEAD: LeadRow = {
  nombre: "Ana Pérez",
  telefono: "+34619181532",
  email: "ana@example.com",
  consent: true,
  clinic: CLINIC,
  slug: "impl",
  utms: {
    utm_source: "meta",
    utm_medium: "cpc",
    utm_campaign: KNOWN_CAMPAIGN_ID,
    utm_content: "creatividad-1",
    utm_term: "implantes-carlet",
  },
};

/* -------------------------------------------------------------------------- *
 * Hoja en memoria: token, `values` GET/PUT y append.
 * ------------------------------------------------------------------------ */

interface FakeTab {
  header: string[];
  rows: string[][];
}

interface SheetCall {
  kind: "token" | "values-get" | "values-put" | "values-append";
  sheetId?: string;
  tab?: string;
  range?: string;
  body?: unknown;
  url: string;
}

function fakeSheets(tabs: Record<string, FakeTab>) {
  const calls: SheetCall[] = [];

  const resolveTab = (name: string): FakeTab | undefined => {
    const key = Object.keys(tabs).find((title) => title.toLowerCase() === name.toLowerCase());
    return key ? tabs[key] : undefined;
  };

  const writeCells = (sheet: FakeTab, sheetRow: number, values: string[]) => {
    if (sheetRow === 1) {
      sheet.header = [...values];
      return;
    }
    while (sheet.rows.length < sheetRow - 1) sheet.rows.push([]);
    const row = sheet.rows[sheetRow - 2];
    values.forEach((value, index) => {
      row[index] = value;
    });
  };

  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    if (url === "https://oauth2.googleapis.com/token") {
      calls.push({ kind: "token", url });
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }

    const decoded = decodeURIComponent(url);
    const sheetId = /\/spreadsheets\/([^/]+)\//.exec(decoded)?.[1];
    const afterValues = decoded.includes("/values/")
      ? decoded.slice(decoded.indexOf("/values/") + "/values/".length)
      : "";
    if (!afterValues) return new Response("unsupported", { status: 400 });

    if (afterValues.includes(":append")) {
      const raw = afterValues.slice(0, afterValues.indexOf(":append"));
      const tab = raw.split("!")[0].replace(/^'|'$/g, "");
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-append", sheetId, tab, body, url: decoded });
      const sheet = resolveTab(tab);
      if (!sheet) return new Response("Unable to parse range", { status: 400 });
      writeCells(sheet, sheet.header.length > 0 ? sheet.rows.length + 2 : 1, body.values[0]);
      return Response.json({ updates: { updatedRange: `'${tab}'!A2` } });
    }

    const raw = afterValues.split("?")[0];
    const tab = raw.split("!")[0].replace(/^'|'$/g, "");
    const range = raw.split("!")[1] ?? "";
    const sheet = resolveTab(tab);

    if (method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { values: string[][] };
      calls.push({ kind: "values-put", sheetId, tab, range, body, url: decoded });
      if (!sheet) return new Response("Unable to parse range", { status: 400 });
      const first = Number(/[A-Z]+(\d+)/.exec(range)?.[1] ?? "1");
      body.values.forEach((values, offset) => writeCells(sheet, first + offset, values));
      return Response.json({});
    }

    calls.push({ kind: "values-get", sheetId, tab, range, url: decoded });
    if (!sheet) return new Response("Unable to parse range", { status: 400 });
    return Response.json({ values: sheet.header.length > 0 ? [sheet.header] : [] });
  };

  setLaheraDentalFetch(fetchFn);
  return { calls, tabs };
}

async function makeSaJson(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const b64 = Buffer.from(der).toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({
    client_email: "test@proj.iam.gserviceaccount.com",
    private_key: pem,
  });
}

afterEach(() => {
  resetLaheraDentalFetch();
  vi.useRealTimers();
});

/* -------------------------------------------------------------------------- *
 * S2 · `/impl` guarda el lead sin horario.
 * ------------------------------------------------------------------------ */

describe("lahera-dental · /impl no exige horario (S2)", () => {
  it("acepta el alta del formulario de un paso (sin horario)", () => {
    const alta = validateLead({
      clinic: CLINIC,
      slug: "impl",
      nombre: "Ana Pérez",
      telefono: "+34619181532",
      email: "ana@example.com",
      consent: true,
    });
    expect(alta.ok).toBe(true);
    if (!alta.ok) return;
    expect(alta.row.horario).toBeUndefined();
    expect(alta.row.clinic).toBe(CLINIC);
    expect(alta.row.slug).toBe("impl");
  });

  it("sigue rechazando un horario inventado si llegara", () => {
    const alta = validateLead({
      clinic: CLINIC,
      slug: "impl",
      nombre: "Ana Pérez",
      telefono: "+34619181532",
      consent: true,
      horario: "madrugada",
    });
    expect(alta.ok).toBe(false);
    if (alta.ok) return;
    expect(alta.error).toBe("invalid_horario");
  });

  it("sigue aceptando un horario válido sin tocar el resto de la fila", () => {
    const alta = validateLead({
      clinic: CLINIC,
      slug: "impl",
      nombre: "Ana Pérez",
      telefono: "+34619181532",
      consent: true,
      horario: "tarde",
    });
    expect(alta.ok).toBe(true);
    if (!alta.ok) return;
    expect(alta.row.horario).toBe("tarde");
  });

  it("PRESERVE: la exención es de esta clínica; fades sigue exigiendo horario", () => {
    const alta = validateLead({
      clinic: "fades",
      nombre: "Ana Pérez",
      telefono: "+34600111222",
      consent: true,
    });
    expect(alta.ok).toBe(false);
    if (alta.ok) return;
    expect(alta.error).toBe("invalid_horario");
  });
});

/* -------------------------------------------------------------------------- *
 * T6 · Adaptador: pestaña de campaña + `LEADS`, y negativa con ID vacío.
 * ------------------------------------------------------------------------ */

describe("lahera-dental · adaptador de leads (T6, S4)", () => {
  it("la constante de la hoja está vacía a propósito: el ID lo debe el dueño", () => {
    // Guardarraíl de la spec: mientras el dueño no entregue el ID, nadie puede
    // rellenar esta constante con un valor supuesto.
    expect(LAHERA_DENTAL_SHEET_ID).toBe("");
    expect(laheraDentalSheetId).toBeTypeOf("function");
  });

  it("se niega a escribir con la hoja sin configurar y nombra lo que falta", async () => {
    const fake = fakeSheets({});
    await expect(
      laheraDentalAdapter.persistLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }),
    ).rejects.toThrow(/LAHERA_DENTAL_SHEET_ID/);
    await expect(
      laheraDentalAdapter.persistLead(LEAD, { GOOGLE_SA_JSON: await makeSaJson() }),
    ).rejects.toThrow(/hoja/i);
    // Ni una llamada: no se escribe a medias ni se descarta el lead en silencio.
    expect(fake.calls).toEqual([]);
  });

  it("la negativa gana al stub SHEETS_MOCK: un lead que no se guarda no es un éxito", async () => {
    const fake = fakeSheets({});
    await expect(
      laheraDentalAdapter.persistLead(LEAD, { SHEETS_MOCK: "1", GOOGLE_SA_JSON: await makeSaJson() }),
    ).rejects.toThrow(/LAHERA_DENTAL_SHEET_ID/);
    expect(fake.calls).toEqual([]);
  });

  it("escribe la pestaña de campaña y la fila canónica de LEADS (12 columnas con CAMPAÑA)", async () => {
    vi.useFakeTimers({ now: new Date(FECHA) });
    // Hoja recién creada por el dueño: la campaña sin fila 1 y `LEADS` con la
    // cabecera canónica de la casa.
    const fake = fakeSheets({
      [SHEET_TAB_LAHERA_DENTAL]: { header: [], rows: [] },
      [INGESTA_TAB]: { header: [...requiredIngestaHeader()], rows: [] },
    });
    const env: Env = { GOOGLE_SA_JSON: await makeSaJson() };

    await persistLaheraDentalLead(LEAD, env, TEST_SHEET_ID);

    // 1 · Pestaña de campaña: cabecera canónica de cola y la fila del lead.
    const campaignTab = fake.tabs[SHEET_TAB_LAHERA_DENTAL];
    expect(campaignTab.header).toEqual(requiredQueueHeader());
    expect(campaignTab.rows).toHaveLength(1);
    expect(campaignTab.rows[0]).toEqual([FECHA, "Ana Pérez", "+34619181532", "ana@example.com"]);

    // 2 · Consolidada `LEADS`: 12 columnas, la última el nombre legible.
    const ingestaTab = fake.tabs[INGESTA_TAB];
    expect(ingestaTab.header).toEqual(requiredIngestaHeader());
    expect(ingestaTab.header).toHaveLength(12);
    expect(ingestaTab.header.at(-1)).toBe("CAMPAÑA");
    expect(ingestaTab.rows).toHaveLength(1);
    const row = ingestaTab.rows[0];
    expect(row).toHaveLength(12);
    expect(row[0]).toMatch(/^ld-[0-9a-f]{16}$/);
    expect(row[1]).toBe(FECHA);
    expect(row[2]).toBe("Ana Pérez");
    expect(row[3]).toBe("+34619181532");
    expect(row[4]).toBe("ana@example.com");
    expect(row[5]).toBe("impl");
    expect(row[6]).toBe("meta");
    expect(row[7]).toBe("cpc");
    expect(row[8]).toBe(KNOWN_CAMPAIGN_ID);
    expect(row[9]).toBe("creatividad-1");
    expect(row[10]).toBe("implantes-carlet");
    expect(row[11]).toBe(KNOWN_CAMPAIGN_LABEL);
    expect(row[11]).not.toBe(row[8]);

    // 3 · Las dos escrituras van a la MISMA hoja, la del ID entregado.
    const appends = fake.calls.filter((call) => call.kind === "values-append");
    expect(appends.map((call) => call.tab)).toEqual([SHEET_TAB_LAHERA_DENTAL, INGESTA_TAB]);
    expect(appends.every((call) => call.sheetId === TEST_SHEET_ID)).toBe(true);
  });

  it("la fila de campaña no inventa horario: la columna no se declara sin dato", () => {
    // El formulario de `/impl` no pregunta horario ni motivo, así que la cola
    // canónica de esta landing son sólo las cuatro columnas de identidad.
    expect(LAHERA_DENTAL_SHEET_HEADER).toEqual(requiredQueueHeader());
    expect(LAHERA_DENTAL_SHEET_HEADER).not.toContain(
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
    );
    expect(leadRowToAppendValues(LEAD, FECHA)).toEqual([
      FECHA,
      "Ana Pérez",
      "+34619181532",
      "ana@example.com",
    ]);
  });

  it("está registrado: ADAPTERS resuelve su propio adaptador (paridad)", () => {
    expect(ADAPTERS[CLINIC]).toBe(laheraDentalAdapter);
    expect(SHEET_TAB_LAHERA_DENTAL).toMatch(/^[A-Z_]+$/);
    // La landing de `/impl` atribuye el lead a esta clínica y a este slug.
    expect(read(CLINIC_PAGE)).toContain(`const clinic = "${CLINIC}"`);
    expect(read(CLINIC_PAGE)).toContain('const slug = "impl"');
  });
});

/* -------------------------------------------------------------------------- *
 * T7 · Despliegue: matriz de CI, script de desarrollo y consola del VPS.
 * ------------------------------------------------------------------------ */

interface WorkflowDoc {
  jobs?: Record<string, { strategy?: { matrix?: { clinic?: string[] } } }>;
  on?: { workflow_dispatch?: { inputs?: { tarea?: { options?: string[] } } } };
}

describe("lahera-dental · despliegue cableado (T7, S4)", () => {
  it("la matriz de CI compila y publica su propio proyecto Pages", () => {
    const doc = parseYaml(read(".github/workflows/ci.yml")) as WorkflowDoc;
    const matrix = doc.jobs?.["deploy"]?.strategy?.matrix?.clinic ?? [];
    expect(matrix).toContain(CLINIC);
    // El resto de clínicas sigue exactamente igual.
    expect(matrix).toEqual([
      "goi",
      "dentalara",
      "sanchez-arranz",
      "fades",
      "doctor-touron",
      "barbara-lizaur",
      "trinidad-fonolla",
      "kp-dental",
      CLINIC,
    ]);
  });

  it("tiene script de desarrollo propio, como el resto de clínicas", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts[`dev:${CLINIC}`]).toBe(`cross-env CLINIC=${CLINIC} astro dev`);
  });

  it("la consola del VPS tiene su tarea de alta, cerrada e idempotente", () => {
    const doc = parseYaml(read(".github/workflows/ops.yml")) as WorkflowDoc;
    const options = doc.on?.workflow_dispatch?.inputs?.tarea?.options ?? [];
    expect(options).toContain("lahera-dental-service");

    const ops = read(".github/workflows/ops.yml");
    const start = ops.search(/^\s*lahera-dental-service\)$/m);
    expect(start, "falta la rama lahera-dental-service en ops.yml").toBeGreaterThanOrEqual(0);
    const branch = ops.slice(start, ops.indexOf(";;", start));
    // La rama es un despachador: el cuerpo del alta vive en el script que se
    // envía al VPS por stdin (ops.yml ya roza el límite de GitHub).
    expect(branch).toContain("scripts/ops/lahera-service.sh");
    expect(branch).toMatch(/\$SSH 'bash -s' < scripts\/ops\/lahera-service\.sh/);

    // El cuerpo real se comprueba en el script, no en una copia del workflow.
    const script = read("scripts/ops/lahera-service.sh");
    // Carpeta, entorno, unidad y bloque de Caddy: lo mismo que las demás.
    expect(script).toContain("/srv/clinicas/lahera-dental");
    expect(script).toContain("/etc/clinicas/lahera-dental.env");
    expect(script).toContain("/etc/systemd/system/clinica-lahera-dental.service");
    expect(script).toContain("agregar PORT 3009");
    expect(script).toContain("agregar CLINIC lahera-dental");
    expect(script).toContain("EnvironmentFile=$ENVFILE");
    expect(script).toContain("ExecStart=/usr/bin/node $D/dist/server/entry.mjs");
    expect(script).toContain("lahera-dental.publiparadentistas.com");
    expect(script).toContain("reverse_proxy 127.0.0.1:3009");
    // Idempotente: lo que ya existe no se reescribe.
    expect(script).toContain("ya estaba");
    expect(script).toContain("ya existe: no se reescribe");
    // Nunca imprime valores de secretos ni los recibe por argumento.
    expect(script).not.toMatch(/secrets\./);
    expect(script).not.toMatch(/echo[^\n]*\$(?:\{)?(?:GOOGLE_SA_JSON|BREVO)/);
  });
});
