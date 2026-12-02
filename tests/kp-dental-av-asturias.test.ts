import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";
import { handleLeadRequest } from "../functions/api/lead";
import {
  KP_ENTERED_DATE_COLUMN_NAMES,
  tieneColumnaDeFecha,
  KP_SHEET_TAB_AVASTURIAS,
  kpCampaignCells,
  KP_SHEET_TAB_MORATALAZ,
  kpDentalAdapter,
  resetKpDentalFetch,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";
import type { FetchLike } from "../functions/api/adapters/sheets";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("KP Dental /av-asturias", () => {
  const page = read("src/pages/av-asturias.astro");

  it("enumera problemas dentales frecuentes en la marquesina inicial", () => {
    expect(page).toContain(
      'const marqueeItems = ["Dientes desgastados", "Dientes delanteros ausentes", "Dientes que se mueven", "Dientes con la raíz visible"]',
    );
  });

  it("tiene el mismo segundo paso de financiación que Moratalaz, con su propia sede", () => {
    expect(page).toContain("financingQuestions: true");
    expect(page).toContain('financingPath: "/av-asturias-financiacion"');
    // La clave de sesión es por sede: si no, Asturias leería el borrador de
    // Moratalaz y el segundo paso no encontraría al paciente.
    expect(page).toContain('financingStorageKey: "kp_av-asturias_contact"');
    const paso = read("src/pages/av-asturias-financiacion.astro");
    expect(paso).toContain('slug="av-asturias"');
    expect(paso).toContain('storageKey="kp_av-asturias_contact"');
    expect(paso).toContain('volverA="/av-asturias#contacto"');
    expect(paso).not.toContain("moratalaz");
  });

  it("publica el contacto de su propia sede, igual que la landing de Moratalaz", () => {
    expect(page).toContain('id="contacto-clinica-av-asturias"');
    expect(page).toContain("913 86 37 35");
    expect(page).toContain("Av. de Asturias, 57<br />Tetuán, 28029 Madrid");
    expect(page).toContain("wa.me/34609528059");
    expect(page).toContain("maps?cid=3385295227882844154");
    // La sede de Moratalaz no se ofrece desde acá.
    expect(page).not.toContain("Pavones");
    expect(page).not.toContain("914 39 77 91");
  });

  it("sólo existe en el despliegue de KP Dental", () => {
    expect(page).toContain('const slug = "av-asturias"');
    expect(page).toContain("if (!isSlugAllowed(clinic, slug))");
    expect(page).toContain('return new Response("Not found", { status: 404 })');
    expect(isSlugAllowed("kp-dental", "av-asturias")).toBe(true);
    expect(isSlugAllowed("goi", "av-asturias")).toBe(false);
    expect(isSlugAllowed("sanchez-arranz", "av-asturias")).toBe(false);
    // Sin cambios en el resto de rutas compartidas.
    expect(isSlugAllowed("kp-dental", "moratalaz")).toBe(true);
    expect(isSlugAllowed("goi", "moratalaz")).toBe(false);
    expect(isSlugAllowed("kp-dental", "implantes")).toBe(false);
    expect(isSlugAllowed("goi", "implantes")).toBe(false);
  });

  it("envía los formularios con el slug de la campaña", () => {
    expect(page).toContain("slug,");
    expect(page).toContain('submitLabel: "Enviar"');
    expect(page).toContain('submitIcon: "send" as const');
    expect(page).toContain('namePlaceholder: "TU NOMBRE"');
    expect(page).toContain('phonePlaceholder: "TELÉFONO"');
    expect(page).toContain('emailPlaceholder: "EMAIL (opcional)"');
    expect(page).toContain('instanceId="av-asturias-hero"');
    expect(page).toContain('instanceId="av-asturias-resultados"');
    expect(page).toContain('instanceId="av-asturias-opiniones"');
    expect(page).toContain('instanceId="av-asturias-sticky"');
  });

  it("usa la foto interior de su propia sede", () => {
    expect(page).toContain('src="/images/kp-dental/av-asturias-clinica.webp"');
    expect(page).toContain('width="407"');
    expect(page).toContain('height="543"');
    expect(page).not.toContain("moratalaz-clinica");
  });

  it("publica las historias con las fotos de casos del mismo modo que Moratalaz", () => {
    for (const name of ["Miguel", "Carmen", "José"]) expect(page).toContain(`name: "${name}"`);
    expect(page).toContain("Hoy ríe sin esconderse y ha vuelto a comer a gusto.");
    expect(page).toContain("/images/kp-dental/av-asturias-caso-1.png");
    expect(page).toContain("/images/kp-dental/av-asturias-caso-2.png");
    expect(page).toContain("/images/kp-dental/av-asturias-caso-3.png");
  });

  it("publica las reseñas resumidas con nombres abreviados y sin enlaces ni etiqueta de fuente", () => {
    for (const author of ["Nakalia", "Lourdes S.", "Mariana C.", "José Ramón V.", "Paloma R.", "Jorge A."]) {
      expect(page).toContain(`author: "${author}"`);
    }
    expect(page).toContain("★★★★★");
    expect(page).not.toContain("Reseña de Google");
    expect(page).not.toContain("review.href");
    expect(page).not.toContain("maps.app.goo.gl");
    expect(page).not.toContain("share.google");
    for (const surname of ["Sánchez Redondo", "Cuibus", "Vicente Dolera", "Rodríguez Panizo", "Ariznavarreta"]) {
      expect(page).not.toContain(surname);
    }
  });

  it("incluye privacidad, cookies y aviso legal en el footer", () => {
    expect(page).toContain('href="/privacidad"');
    expect(page).toContain('href="https://kpdental.es/politica-de-cookies/"');
    expect(page).toContain('href="https://kpdental.es/aviso-legal/"');
  });

  it("coloca el titular debajo del formulario y no repite su encabezado", () => {
    const formIndex = page.indexOf('instanceId="av-asturias-hero"');
    const clinicLabelIndex = page.indexOf("KP Dental", formIndex);
    const titleIndex = page.indexOf("No queremos que sigas sufriendo por tu boca");
    expect(formIndex).toBeGreaterThan(-1);
    expect(clinicLabelIndex).toBeGreaterThan(formIndex);
    expect(titleIndex).toBeGreaterThan(formIndex);
    expect(page).not.toContain('sm:text-3xl">Ven a conocernos</h2>');
  });

  it("convierte el formulario superior en una sección oscura a ancho completo", () => {
    expect(page).toContain('id="contacto" class="kp-form-card kp-hero-form-card min-w-0 border-y border-[#404090]');
    expect(page).not.toContain('kp-hero-form-card mx-auto min-w-0 max-w-[760px] rounded-[30px]');
  });

  it("separa el contenido de presentación y deja la marquesina a ancho completo", () => {
    expect(page).toContain('<main class="relative bg-white">');
    expect(page).toContain('max-w-[860px] px-5 pb-8 pt-8');
    expect(page).toContain('class="kp-marquee w-full overflow-hidden');
  });

  it("muestra la cita de la doctora y la dirección bajo el titular", () => {
    const titleIndex = page.indexOf("No queremos que sigas sufriendo por tu boca");
    const quoteIndex = page.indexOf("La pérdida dental puede condicionar tu día a día");
    const addressIndex = page.indexOf("Av. de Asturias, 57, Tetuán, 28029 Madrid");
    expect(quoteIndex).toBeGreaterThan(titleIndex);
    expect(addressIndex).toBeGreaterThan(quoteIndex);
    expect(page).toContain("Dra. Clara Fernández");
  });

  it("coloca la historia de los 40 años antes de los casos", () => {
    const historyIndex = page.indexOf("40 años cuidando de los vecinos de Tetuán");
    const casesIndex = page.indexOf('id="resultados-av-asturias"');
    expect(historyIndex).toBeGreaterThan(-1);
    expect(casesIndex).toBeGreaterThan(historyIndex);
  });

  it("quita el padding del main y lo conserva dentro del contenedor", () => {
    expect(page).toContain('<main class="relative bg-white">');
    expect(page).toContain('max-w-[860px] px-5 pb-8 pt-8');
    expect(page).toContain('mb-[30px] mt-5');
    expect(page).toContain('sm:mb-0');
  });

  it("presenta los resultados con el mismo mensaje que la landing de Moratalaz", () => {
    expect(page).not.toContain("Espacio para resultados");
    expect(page).not.toContain("Casos de la clínica");
    expect(page).toContain("Nos sentimos orgullosos de los resultados");
    expect(page).toContain("Pero nos gusta mucho más lo que significan para quienes los viven");
    expect(page).toContain("Todos ellos hoy pueden comer a gusto");
    expect(page).toContain("Y todo empezó con una visita");
    expect(page).toContain('text-2xl font-bold leading-tight text-[#063c3b]');
  });

  it("muestra un CTA fijo tras hacer scroll y abre el formulario desde abajo", () => {
    expect(page).toContain('id="kp-sticky-cta-button"');
    expect(page).toContain("Quiero visitaros");
    expect(page).toContain('id="kp-lead-drawer"');
    expect(page).toContain("window.scrollY > 12");
    expect(page).toContain("drawer.showModal()");
    expect(page).toContain("drawer.close()");
    expect(page).toContain("@keyframes kp-drawer-up");
    expect(page).toContain("width: min(300px, calc(100% - 2rem))");
    expect(page).toContain("height: 59px");
    expect(page).toContain("padding: 0.9rem 10px");
    expect(page).toContain(".kp-sticky-cta button::after");
    expect(page).toContain("animation: kp-pulse 1.9s ease-in-out infinite");
    expect(page).toContain("animation: kp-shine 2.6s ease-in-out infinite");
    expect(page).toContain('id="kp-site-footer"');
    expect(page).toContain("siteFooter.getBoundingClientRect().top");
    expect(page).toContain('--kp-footer-overlap');
  });

  it("explica en cuatro pasos qué sucede después de dejar los datos", () => {
    const processIndex = page.indexOf("¿Y qué pasa después de dejar tus datos?");
    const reviewsIndex = page.indexOf('id="opiniones-av-asturias"');
    expect(processIndex).toBeGreaterThan(-1);
    expect(reviewsIndex).toBeGreaterThan(processIndex);
    for (const text of [
      "Pues que nos vamos a conocer. Pero primero, te llamamos.",
      "Cuando vengas a la clínica, te estaremos esperando.",
      "Ella revisará los resultados y te escuchará.",
      "Y después, ¿qué?",
      "Nosotros te orientamos. Tú decides.",
    ]) expect(page).toContain(text);
    expect(page.match(/<svg viewBox="0 0 24 24"/g)).toHaveLength(4);
    expect(page).toContain('divide-y divide-[#cfddda] border-y border-[#cfddda]');
    expect(page).not.toContain('rounded-[26px] border border-[#cfddda]');
  });

  it("no promete gratuidad, igual que la landing de Moratalaz", () => {
    const moratalaz = read("src/pages/moratalaz.astro");
    expect(moratalaz.toLowerCase()).not.toContain("gratuit");
    expect(page.toLowerCase()).not.toContain("gratuit");
  });

  it("no cubre la landing de Moratalaz", () => {
    const moratalaz = read("src/pages/moratalaz.astro");
    expect(moratalaz).toContain('const slug = "moratalaz"');
    expect(moratalaz).not.toContain("av-asturias");
  });
});

/* -------------------------------------------------------------------------- *
 * Formulario de UN paso de /av-asturias (S20): el contacto se guarda y se avisa
 * en la MISMA petición, sin horario ni situación y sin segunda pantalla.
 * ------------------------------------------------------------------------ */

const PACIENTE = {
  clinic: "kp-dental",
  slug: "av-asturias",
  nombre: "Ana Pérez",
  telefono: "600111222",
  email: "ana@example.com",
  consent: true,
};

describe("KP Dental /av-asturias · formulario de un paso", () => {
  it("acepta el alta sin horario ni situación", () => {
    const alta = validateLead({ ...PACIENTE });
    expect(alta.ok).toBe(true);
    if (!alta.ok) return;
    expect(alta.row.horario).toBeUndefined();
    expect(alta.row.situacion).toBeUndefined();
    expect(alta.row.step).toBeUndefined();
  });

  it("una sola petición: guarda el contacto, redirige y avisa", async () => {
    const rows: LeadRow[] = [];
    const adapter: LeadAdapter = {
      async persistLead(row) {
        rows.push(row);
        return undefined;
      },
    };
    const brevo: string[] = [];
    const fetchFn = (async (url: string) => {
      if (String(url).includes("api.brevo.com")) brevo.push(String(url));
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const res = await handleLeadRequest(
      { ...PACIENTE },
      { BREVO_API_KEY: "brevo-test" } as never,
      adapter,
      { fetchFn },
    );

    expect(res).toEqual({ status: 200, json: { ok: true, redirect: "/gracias?lead_ok=1" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clinic: "kp-dental", slug: "av-asturias", nombre: "Ana Pérez" });
    expect(rows[0].horario).toBeUndefined();
    expect(rows[0].situacion).toBeUndefined();
    expect(brevo).toHaveLength(1);
  });

  it("un slug de KP sin landing de sede sigue exigiendo horario", () => {
    expect(validateLead({ ...PACIENTE, slug: "impl" })).toEqual({
      ok: false,
      error: "invalid_horario",
    });
    expect(validateLead({ ...PACIENTE, slug: "impl", horario: "tarde" }).ok).toBe(true);
  });

  it("otra clínica con el mismo slug no hereda la exención", () => {
    expect(validateLead({ ...PACIENTE, clinic: "goi" })).toEqual({
      ok: false,
      error: "invalid_horario",
    });
    // sanchez-arranz mantiene su propia regla (horario opcional).
    expect(validateLead({ ...PACIENTE, clinic: "sanchez-arranz" }).ok).toBe(true);
  });

  it("la otra sede de KP se comporta igual", () => {
    expect(validateLead({ ...PACIENTE, slug: "moratalaz" }).ok).toBe(true);
  });
});

/* -------------------------------------------------------------------------- *
 * Adaptador: el alta de la sede escribe su fila en una sola pasada y deja
 * VACÍA la columna del dueño (`HORARIO PARA LLAMAR / MOTIVO DE CONSULTA`).
 * ------------------------------------------------------------------------ */

const SHEET_ID = "sheet-kp-test";
const HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
];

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
  return JSON.stringify({ client_email: "test@proj.iam.gserviceaccount.com", private_key: pem });
}

interface SheetCall {
  method: string;
  url: string;
  body?: unknown;
}

function columnIndex(letters: string): number {
  let index = 0;
  for (const ch of letters.toUpperCase()) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

/** Hoja en memoria con una única pestaña (la de la sede bajo prueba). */
function fakeSheet(tab: string, rows: string[][]) {
  const calls: SheetCall[] = [];
  /** Reproduce la escritura de una fila, para poder comprobar que no se duplica. */
  const writeRow = (range: string, values: string[]) => {
    const match = /^'(.+)'!([A-Z]+)(\d+)/.exec(range);
    if (!match) return;
    const sheetRow = Number(match[3]);
    if (sheetRow === 1) return;
    const start = columnIndex(match[2]);
    while (rows.length < sheetRow - 1) rows.push([]);
    const row = rows[sheetRow - 2];
    while (row.length < start + values.length) row.push("");
    values.forEach((value, index) => {
      row[start + index] = value;
    });
  };
  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    const decoded = decodeURIComponent(url);
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "tok-test", expires_in: 3600 });
    }
    if (method === "GET" && decoded.includes("includeGridData=true")) {
      const requested = /ranges=([^!]+)!/.exec(decoded)?.[1]?.replace(/^'|'$/g, "") ?? "";
      calls.push({ method, url: decoded, body: undefined });
      // Cualquier otra pestaña (la ingesta consolidada) no existe aquí.
      if (requested !== tab) return new Response("not found", { status: 404 });
      const toCells = (row: string[]) =>
        row.map((value) => (value ? { userEnteredValue: { stringValue: value } } : {}));
      const rowData = [{ values: toCells(HEADER) }, ...rows.map((row) => ({ values: toCells(row) }))];
      return Response.json({
        sheets: [{ properties: { title: tab, sheetId: 1674674262 }, data: [{ rowData }] }],
      });
    }
    const body = init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as unknown);
    calls.push({ method, url: decoded, body });
    if (decoded.includes("/values:batchUpdate")) {
      const payload = body as { data: Array<{ range: string; values: string[][] }> };
      for (const entry of payload.data ?? []) writeRow(entry.range, entry.values[0]);
      return Response.json({ spreadsheetId: SHEET_ID, responses: [] });
    }
    if (method === "PUT") {
      const range = /\/values\/(.+)\?/.exec(decoded)?.[1] ?? "";
      const payload = body as { values: string[][] };
      writeRow(range, payload.values[0]);
      return Response.json({ spreadsheetId: SHEET_ID, updatedCells: 1 });
    }
    if (decoded.includes(":batchUpdate")) return Response.json({ spreadsheetId: SHEET_ID, responses: [] });
    return Response.json({ spreadsheetId: SHEET_ID });
  };
  return { calls, fetchFn, rows };
}

describe("KP Dental /av-asturias · adaptador", () => {
  afterEach(() => {
    resetKpDentalFetch();
  });

  it("el alta de la sede escribe su fila en una pasada y devuelve el ID de esa fila", async () => {
    const env = { GOOGLE_SA_JSON: await makeSaJson(), SHEET_ID_KP_DENTAL: SHEET_ID } as unknown as Env;
    const sheet = fakeSheet(KP_SHEET_TAB_AVASTURIAS, []);
    setKpDentalFetch(sheet.fetchFn);

    const alta = { ...PACIENTE } as unknown as LeadRow;
    // Devuelve el ID de la fila: Moratalaz lo usa para completarla en el paso 2.
    const alta2 = await kpDentalAdapter.persistLead(alta, env);
    expect(typeof (alta2 as { id?: string } | undefined)?.id).toBe("string");
    expect(sheet.rows).toHaveLength(1);
    expect(sheet.rows[0]).toContain("Ana Pérez");
  });

  it("deja VACÍA la columna del dueño: no pregunta horario ni situación", async () => {
    const env = { GOOGLE_SA_JSON: await makeSaJson(), SHEET_ID_KP_DENTAL: SHEET_ID } as unknown as Env;
    const sheet = fakeSheet(KP_SHEET_TAB_AVASTURIAS, []);
    setKpDentalFetch(sheet.fetchFn);

    await kpDentalAdapter.persistLead({ ...PACIENTE } as unknown as LeadRow, env);

    const detailColumn = HEADER.indexOf("HORARIO PARA LLAMAR / MOTIVO DE CONSULTA");
    expect(sheet.rows[0][detailColumn] ?? "").toBe("");
    // Ninguna escritura toca esa columna (B en la cabecera viva de la sede).
    expect(
      sheet.calls.some(
        (call) => call.body !== undefined && JSON.stringify(call.body).includes("!B"),
      ),
    ).toBe(false);
    // Un único alta: no hay un segundo envío que complete la fila.
    expect(sheet.rows).toHaveLength(1);
  });

  it("/moratalaz sigue escribiendo en SU propia pestaña", async () => {
    const env = { GOOGLE_SA_JSON: await makeSaJson(), SHEET_ID_KP_DENTAL: SHEET_ID } as unknown as Env;
    const sheet = fakeSheet(KP_SHEET_TAB_MORATALAZ, []);
    setKpDentalFetch(sheet.fetchFn);

    await kpDentalAdapter.persistLead(
      { ...PACIENTE, slug: "moratalaz" } as unknown as LeadRow,
      env,
    );

    expect(sheet.rows).toHaveLength(1);
    expect(sheet.rows[0]).toContain("Ana Pérez");
    // La escritura de valores apunta a la pestaña de la sede, por nombre exacto.
    expect(
      sheet.calls.some(
        (call) =>
          call.url.includes("/values:batchUpdate") &&
          JSON.stringify(call.body ?? "").includes(KP_SHEET_TAB_MORATALAZ),
      ),
    ).toBe(true);
  });
});

describe("S21 · la fecha no se pierde por el rótulo de la pestaña", () => {
  it("acepta FECHA ENTRADA y FECHA DE ENTRADA, que es como la rotuló Av. de Asturias", () => {
    expect(KP_ENTERED_DATE_COLUMN_NAMES).toContain("FECHA ENTRADA");
    expect(KP_ENTERED_DATE_COLUMN_NAMES).toContain("FECHA DE ENTRADA");
    const celdas = kpCampaignCells(
      { nombre: "Ana", telefono: "+34600111222", email: "", consent: true, clinic: "kp-dental", utms: {}, slug: "av-asturias" },
      "2026-11-11T08:30:00.000Z",
    );
    expect(celdas["FECHA ENTRADA"]).toBeTruthy();
    expect(celdas["FECHA DE ENTRADA"]).toBe(celdas["FECHA ENTRADA"]);
  });
});

describe("S21 · la columna de la fecha se reconoce por nombre, sin adivinar", () => {
  it("acepta las dos rotulaciones que han existido y avisa si no hay ninguna", () => {
    expect(tieneColumnaDeFecha(["FECHA ENTRADA", "NOMBRE"])).toBe(true);
    expect(tieneColumnaDeFecha(["FECHA DE ENTRADA", "NOMBRE"])).toBe(true);
    expect(tieneColumnaDeFecha([" Fecha  Entrada ", "NOMBRE"])).toBe(true);
    // Si un día la renombran a otra cosa, la fecha se perdería: el aviso lo dice.
    expect(tieneColumnaDeFecha(["DÍA", "NOMBRE"])).toBe(false);
  });
});

describe("KP · la financiación se guarda en las dos sedes", () => {
  // kpCampaignCells filtraba por slug "moratalaz": la pestaña de Asturias ya
  // tenía las columnas, pero el paso 2 escribía el resto de la fila y dejaba
  // FORMA DE PAGO, NÓMINA y CUOTA MENSUAL en blanco.
  const fila = {
    nombre: "Prueba",
    telefono: "+34600111222",
    email: "a@b.es",
    consent: true as const,
    slug: "av-asturias",
    forma_pago: "mensualidades",
    nomina: "si",
    cuota_mensual: "150-400",
  };

  it("la sede de Asturias guarda forma de pago, nómina y cuota", () => {
    const celdas = kpCampaignCells(fila as never, "2026-12-02T10:00:00.000Z");
    expect(celdas["FORMA DE PAGO"]).toBe("Mensualidades");
    expect(celdas["NÓMINA"]).toBe("Sí");
    expect(celdas["CUOTA MENSUAL"]).toContain("150");
  });

  it("Moratalaz sigue guardándolas igual", () => {
    const celdas = kpCampaignCells({ ...fila, slug: "moratalaz" } as never, "2026-12-02T10:00:00.000Z");
    expect(celdas["FORMA DE PAGO"]).toBe("Mensualidades");
    expect(celdas["NÓMINA"]).toBe("Sí");
  });

  it("una sede sin segundo paso no las inventa", () => {
    const celdas = kpCampaignCells({ ...fila, slug: "impl" } as never, "2026-12-02T10:00:00.000Z");
    expect(celdas["FORMA DE PAGO"]).toBeUndefined();
  });
});
