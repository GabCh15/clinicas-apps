import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";
import { handleLeadRequest } from "../functions/api/lead";
import {
  KP_SHEET_TAB_AVASTURIAS,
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

  it("muestra los datos de contacto de Avenida de Asturias antes del pie", () => {
    expect(page).toContain('id="contacto-clinica-av-asturias"');
    expect(page).toContain('href="tel:+34913863735"');
    expect(page).toContain("913 86 37 35");
    expect(page).toContain('href="mailto:info@kpdental.es"');
    // WhatsApp publicado por la clínica para esta sede.
    expect(page).toContain('href="https://wa.me/34609528059?text=');
    expect(page).toContain('href="https://www.google.com/maps?cid=3385295227882844154"');
    expect(page).toContain("Avenida de Asturias, 57<br />Tetuán, 28029 Madrid");
    expect(page).toContain("Lunes a jueves de 10:00 a 20:00 · Viernes de 9:30 a 15:00");
    expect(page.indexOf('id="contacto-clinica-av-asturias"')).toBeLessThan(page.indexOf('id="kp-site-footer"'));
  });

  it("no arrastra ningún dato de la sede de Moratalaz", () => {
    for (const dato of ["914397791", "914 39 77 91", "Hacienda de Pavones", "28030", "moratalaz-caso", "moratalaz-clinica"]) {
      expect(page).not.toContain(dato);
    }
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
    expect(isSlugAllowed("goi", "implantes")).toBe(true);
  });

  it("envía los formularios con el slug de la campaña", () => {
    expect(page).toContain("slug,");
    expect(page).toContain('consentMode: "notice" as const');
    expect(page).toContain("progressive: true");
    expect(page).toContain('submitLabel: "Quiero que me llaméis"');
    expect(page).toContain('instanceId="av-asturias-hero"');
    expect(page).toContain('instanceId="av-asturias-resultados"');
    expect(page).toContain('instanceId="av-asturias-opiniones"');
    expect(page).toContain('instanceId="av-asturias-sticky"');
  });

  it("usa la foto propia de la sede y no reutiliza las de Moratalaz", () => {
    expect(page).toContain('src="/images/kp-dental/av-asturias-clinica.webp"');
    expect(page).toContain('alt="Fachada de la clínica KP Dental en Avenida de Asturias, 57"');
    expect(page).toContain('width="1600"');
    expect(page).toContain('height="1067"');
    expect(page.match(/<img\b/g)).toHaveLength(1);
    expect(page).not.toContain("moratalaz-caso");
    expect(page).not.toContain("moratalaz-clinica");
    expect(page).not.toContain("Texto del caso pendiente");
  });

  it("publica las historias de pacientes sin foto, porque esta sede no tiene casos propios", () => {
    for (const name of ["Miguel", "Carmen", "José"]) expect(page).toContain(`name: "${name}"`);
    expect(page).toContain("Hoy ríe sin esconderse y ha vuelto a comer a gusto.");
    expect(page).toContain("Hoy vuelve a sentirse tranquila con su salud dental");
    expect(page).toContain("Hoy puede hablar, reírse y relacionarse");
    expect(page).toContain('strong class="font-bold text-[#294744]"');
    expect(page).not.toContain("kp-case-crop-bottom-25");
    expect(page).not.toContain("aspect-ratio: 1456 / 815");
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
    const titleIndex = page.indexOf("No queremos que sigas sufriendo por tu boca");
    expect(formIndex).toBeGreaterThan(-1);
    expect(titleIndex).toBeGreaterThan(formIndex);
    expect(page).not.toContain('sm:text-3xl">Ven a conocernos</h2>');
  });

  it("muestra la cita de la doctora y la dirección bajo el titular", () => {
    const titleIndex = page.indexOf("No queremos que sigas sufriendo por tu boca");
    const quoteIndex = page.indexOf("La pérdida dental puede condicionar tu día a día");
    const addressIndex = page.indexOf("Avenida de Asturias, 57, Tetuán, 28029 Madrid");
    expect(quoteIndex).toBeGreaterThan(titleIndex);
    expect(addressIndex).toBeGreaterThan(quoteIndex);
    expect(page).toContain("Dra. Clara Fernández");
  });

  it("coloca la historia de los 38 años antes de los casos", () => {
    const historyIndex = page.indexOf("38 años cuidando sonrisas en Madrid");
    const casesIndex = page.indexOf('id="resultados-av-asturias"');
    expect(historyIndex).toBeGreaterThan(-1);
    expect(casesIndex).toBeGreaterThan(historyIndex);
    expect(page).toContain("Llevamos 38 años cuidando la salud bucodental de nuestros pacientes");
  });

  it("reduce el padding móvil del bloque principal", () => {
    expect(page).toContain('px-5 py-[11px] sm:px-8 sm:py-12');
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
 * Formulario en dos pasos de /av-asturias (S2/S5): contacto primero, horario y
 * motivo después, sobre la misma fila de la pestaña de su sede.
 * ------------------------------------------------------------------------ */

const PACIENTE = {
  clinic: "kp-dental",
  slug: "av-asturias",
  nombre: "Ana Pérez",
  telefono: "600111222",
  email: "ana@example.com",
  consent: true,
};

describe("KP Dental /av-asturias · formulario en dos pasos", () => {
  it("guarda el primer paso sin horario y exige detalles en el segundo", () => {
    expect(validateLead({ ...PACIENTE, step: 1 }).ok).toBe(true);

    expect(validateLead({ ...PACIENTE, step: 2, lead_id: "kp-test" })).toEqual({
      ok: false,
      error: "invalid_horario",
    });
    expect(validateLead({ ...PACIENTE, step: 2, lead_id: "kp-test", horario: "tarde" })).toEqual({
      ok: false,
      error: "invalid_situacion",
    });
    expect(
      validateLead({ ...PACIENTE, step: 2, horario: "tarde", situacion: "Dolor al masticar" }),
    ).toEqual({ ok: false, error: "missing_lead_id" });
    expect(
      validateLead({
        ...PACIENTE,
        step: 2,
        lead_id: "kp-test",
        horario: "tarde",
        situacion: "Dolor al masticar",
      }).ok,
    ).toBe(true);
  });

  it("el paso 1 responde con lead_id y el paso 2 completa con el redirect de gracias", async () => {
    const rows: LeadRow[] = [];
    const adapter: LeadAdapter = {
      async persistLead(row) {
        rows.push(row);
        return { id: "kp-av-test" };
      },
    };

    const first = await handleLeadRequest({ ...PACIENTE, step: 1 }, {}, adapter);
    expect(first).toEqual({ status: 200, json: { ok: true, lead_id: "kp-av-test" } });

    const second = await handleLeadRequest(
      { ...PACIENTE, step: 2, lead_id: "kp-av-test", horario: "tarde", situacion: "Dolor al masticar" },
      {},
      adapter,
    );
    expect(second).toEqual({ status: 200, json: { ok: true, redirect: "/gracias?lead_ok=1" } });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ slug: "av-asturias", step: 1 });
    expect(rows[1]).toMatchObject({ slug: "av-asturias", step: 2, lead_id: "kp-av-test" });
  });

  it("un slug de KP sin flujo de dos pasos sigue exigiendo horario en el paso 1", () => {
    expect(validateLead({ ...PACIENTE, slug: "impl", step: 1 })).toEqual({
      ok: false,
      error: "invalid_horario",
    });
    // Y su formulario de un paso no gana reglas de segundo paso.
    expect(
      validateLead({ ...PACIENTE, slug: "impl", step: 2, lead_id: "kp-test", horario: "tarde" }).ok,
    ).toBe(true);
  });

  it("otra clínica con el mismo slug no hereda el flujo de dos pasos", () => {
    expect(validateLead({ ...PACIENTE, clinic: "goi", step: 1 })).toEqual({
      ok: false,
      error: "invalid_horario",
    });
    // sanchez-arranz mantiene su propia regla (horario opcional) y NO gana las
    // exigencias del segundo paso de KP.
    expect(validateLead({ ...PACIENTE, clinic: "sanchez-arranz", step: 1 }).ok).toBe(true);
    expect(validateLead({ ...PACIENTE, clinic: "sanchez-arranz", step: 2 }).ok).toBe(true);
  });

  it("el flujo de /moratalaz no cambia", () => {
    expect(validateLead({ ...PACIENTE, slug: "moratalaz", step: 1 }).ok).toBe(true);
    expect(
      validateLead({
        ...PACIENTE,
        slug: "moratalaz",
        step: 2,
        lead_id: "kp-test",
        horario: "tarde",
        situacion: "Dolor al masticar",
      }).ok,
    ).toBe(true);
    expect(validateLead({ ...PACIENTE, slug: "moratalaz", step: 2, lead_id: "kp-test" })).toEqual({
      ok: false,
      error: "invalid_horario",
    });
  });
});

/* -------------------------------------------------------------------------- *
 * Adaptador: la pestaña de la sede recepciona el paso 1 y el paso 2 completa
 * ESA fila en lugar de crear una segunda.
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

  it("el paso 1 de la sede devuelve el lead_id estable", async () => {
    const env = { GOOGLE_SA_JSON: await makeSaJson(), SHEET_ID_KP_DENTAL: SHEET_ID } as unknown as Env;
    const sheet = fakeSheet(KP_SHEET_TAB_AVASTURIAS, []);
    setKpDentalFetch(sheet.fetchFn);

    const step1 = { ...PACIENTE, horario: "tarde", step: 1 } as unknown as LeadRow;
    const result = await kpDentalAdapter.persistLead(step1, env);
    expect(result).toEqual({ id: expect.stringMatching(/^kp-[0-9a-f]{16}$/) });
    // La fila de la sede se crea en el paso 1.
    expect(sheet.calls.filter((call) => call.url.includes("/values:batchUpdate"))).toHaveLength(1);
    expect(sheet.rows).toHaveLength(1);
    expect(sheet.rows[0]).toContain("Ana Pérez");
  });

  it("el paso 2 completa la fila de la sede sin duplicarla", async () => {
    const env = { GOOGLE_SA_JSON: await makeSaJson(), SHEET_ID_KP_DENTAL: SHEET_ID } as unknown as Env;
    const sheet = fakeSheet(KP_SHEET_TAB_AVASTURIAS, [["06/11/2026 11:20", "", "Ana Pérez", "600111222", "ana@example.com"]]);
    setKpDentalFetch(sheet.fetchFn);

    const step2 = {
      ...PACIENTE,
      lead_id: "kp-av-test",
      horario: "tarde",
      situacion: "Dolor al masticar",
      step: 2,
    } as unknown as LeadRow;
    expect(await kpDentalAdapter.persistLead(step2, env)).toBeUndefined();

    const puts = sheet.calls.filter(
      (call) => call.method === "PUT" && call.url.includes(KP_SHEET_TAB_AVASTURIAS),
    );
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toContain("!B2:B2");
    expect(puts[0].body).toEqual({ values: [["Tarde · Dolor al masticar"]] });
    // Sin alta nueva: no se escribe una segunda fila de campaña.
    expect(
      sheet.calls.some(
        (call) => call.url.includes("/values:batchUpdate") && call.url.includes(KP_SHEET_TAB_AVASTURIAS),
      ),
    ).toBe(false);
    expect(sheet.rows).toHaveLength(1);
  });

  it("el paso 2 de /moratalaz sigue completando su propia fila", async () => {
    const env = { GOOGLE_SA_JSON: await makeSaJson(), SHEET_ID_KP_DENTAL: SHEET_ID } as unknown as Env;
    const sheet = fakeSheet(KP_SHEET_TAB_MORATALAZ, [["06/11/2026 11:20", "", "Ana Pérez", "600111222", "ana@example.com"]]);
    setKpDentalFetch(sheet.fetchFn);

    const step2 = {
      ...PACIENTE,
      slug: "moratalaz",
      lead_id: "kp-mor-test",
      horario: "manana",
      situacion: "Revisión",
      step: 2,
    } as unknown as LeadRow;
    expect(await kpDentalAdapter.persistLead(step2, env)).toBeUndefined();

    const puts = sheet.calls.filter(
      (call) => call.method === "PUT" && call.url.includes(KP_SHEET_TAB_MORATALAZ),
    );
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toContain("!B2:B2");
    expect(puts[0].body).toEqual({ values: [["Mañana · Revisión"]] });
    expect(sheet.rows).toHaveLength(1);
  });
});
