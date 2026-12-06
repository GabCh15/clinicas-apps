import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSlugAllowed } from "../src/config/clinic";
import { validateLead } from "../functions/api/_lib/validate";
import { handleLeadRequest } from "../functions/api/lead";
import {
  KP_LEADS_COLUMN_WARN_KEY,
  KP_SHEET_TAB_LEADS,
  kpDentalAdapter,
  kpLeadDetail,
  resetKpDentalFetch,
  setKpDentalFetch,
} from "../functions/api/adapters/kp-dental";
import type { Env, LeadAdapter, LeadRow } from "../functions/api/adapters/base";
import type { FetchLike } from "../functions/api/adapters/sheets";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const PACIENTE = {
  clinic: "kp-dental",
  slug: "av-asturias",
  nombre: "Ana Pérez",
  telefono: "600111222",
  email: "ana@example.com",
  consent: true,
};

/** Las dos sedes comparten landing por copia: lo que cambia de una a otra va aquí. */
interface SedeKp {
  slug: string;
  pagina: string;
  etiqueta: string;
  historia: string;
  direccion: string;
  anclaResultados: string;
  anclaOpiniones: string;
  imagenClinica: string;
  altClinica: string;
  /** Rutas de otras landings que esta sede no debe alterar: [clínica, slug, permitido]. */
  rutasAjenas: [string, string, boolean][];
}

const SEDES: SedeKp[] = [
  {
    slug: "moratalaz",
    pagina: read("src/pages/moratalaz.astro"),
    etiqueta: "KP Dental · Moratalaz",
    historia: "40 años cuidando de los vecinos de Moratalaz",
    direccion: "Cl. de la Hacienda de Pavones, 89",
    anclaResultados: 'id="resultados-moratalaz"',
    anclaOpiniones: 'id="opiniones-moratalaz"',
    imagenClinica: "/images/kp-dental/moratalaz-clinica.png",
    altClinica: "Recepción de la clínica KP Dental en Moratalaz",
    rutasAjenas: [],
  },
  {
    slug: "av-asturias",
    pagina: read("src/pages/av-asturias.astro"),
    etiqueta: "KP Dental · Av. de Asturias",
    historia: "40 años cuidando de los vecinos de Tetuán",
    direccion: "Av. de Asturias, 57, Tetuán, 28029 Madrid",
    anclaResultados: 'id="resultados-av-asturias"',
    anclaOpiniones: 'id="opiniones-av-asturias"',
    imagenClinica: "/images/kp-dental/av-asturias-clinica.webp",
    altClinica: "Recepción de la clínica KP Dental en Av. de Asturias",
    rutasAjenas: [
      ["sanchez-arranz", "av-asturias", false],
      ["kp-dental", "moratalaz", true],
      ["goi", "moratalaz", false],
      ["kp-dental", "implantes", false],
      ["goi", "implantes", false],
    ],
  },
];

const MARQUEE =
  'const marqueeItems = ["Dientes desgastados", "Dientes delanteros ausentes", "Dientes que se mueven", "Dientes con la raíz visible"]';

describe("KP Dental · las dos sedes", () => {
  it.each(SEDES)("enumera problemas dentales frecuentes en la marquesina inicial ($slug)", ({ pagina }) => {
    expect(pagina).toContain(MARQUEE);
  });

  it.each(SEDES)("sólo existe en el despliegue de KP Dental ($slug)", ({ slug, pagina, rutasAjenas }) => {
    expect(pagina).toContain(`const slug = "${slug}"`);
    expect(pagina).toContain("if (!isSlugAllowed(clinic, slug))");
    expect(pagina).toContain('return new Response("Not found", { status: 404 })');
    expect(isSlugAllowed("kp-dental", slug)).toBe(true);
    expect(isSlugAllowed("goi", slug)).toBe(false);
    for (const [clinic, ruta, permitido] of rutasAjenas) expect(isSlugAllowed(clinic, ruta)).toBe(permitido);
  });

  it.each(SEDES)("envía los formularios con el slug de la campaña ($slug)", ({ slug, pagina }) => {
    expect(pagina).toContain("slug,");
    expect(pagina).toContain('submitLabel: "Enviar"');
    expect(pagina).toContain('submitIcon: "send" as const');
    expect(pagina).toContain('namePlaceholder: "TU NOMBRE"');
    expect(pagina).toContain('phonePlaceholder: "TELÉFONO"');
    expect(pagina).toContain('emailPlaceholder: "EMAIL (opcional)"');
    expect(pagina).toContain("financingQuestions: true");
    for (const bloque of ["hero", "resultados", "opiniones", "sticky"]) {
      expect(pagina).toContain(`instanceId="${slug}-${bloque}"`);
    }
  });

  it.each(SEDES)(
    "publica las reseñas resumidas con nombres abreviados y sin enlaces ni etiqueta de fuente ($slug)",
    ({ pagina }) => {
      for (const author of ["Nakalia", "Lourdes S.", "Mariana C.", "José Ramón V.", "Paloma R.", "Jorge A."]) {
        expect(pagina).toContain(`author: "${author}"`);
      }
      expect(pagina).toContain("★★★★★");
      expect(pagina).not.toContain("Reseña de Google");
      expect(pagina).not.toContain("review.href");
      expect(pagina).not.toContain("maps.app.goo.gl");
      expect(pagina).not.toContain("share.google");
      for (const surname of ["Sánchez Redondo", "Cuibus", "Vicente Dolera", "Rodríguez Panizo", "Ariznavarreta"]) {
        expect(pagina).not.toContain(surname);
      }
    },
  );

  it.each(SEDES)("incluye privacidad, cookies y aviso legal en el footer ($slug)", ({ pagina }) => {
    expect(pagina).toContain('href="/privacidad"');
    expect(pagina).toContain('href="https://kpdental.es/politica-de-cookies/"');
    expect(pagina).toContain('href="https://kpdental.es/aviso-legal/"');
  });

  it.each(SEDES)("coloca el titular debajo del formulario y no repite su encabezado ($slug)", ({ slug, pagina, etiqueta }) => {
    const formIndex = pagina.indexOf(`instanceId="${slug}-hero"`);
    const clinicLabelIndex = pagina.indexOf(etiqueta);
    const titleIndex = pagina.indexOf("No queremos que sigas sufriendo por tu boca");
    expect(formIndex).toBeGreaterThan(-1);
    expect(clinicLabelIndex).toBeGreaterThan(formIndex);
    expect(titleIndex).toBeGreaterThan(formIndex);
    expect(pagina).not.toContain('sm:text-3xl">Ven a conocernos</h2>');
  });

  it.each(SEDES)("convierte el formulario superior en una sección oscura a ancho completo ($slug)", ({ pagina }) => {
    expect(pagina).toContain('id="contacto" class="kp-form-card kp-hero-form-card min-w-0 border-y border-[#404090]');
    expect(pagina).not.toContain('kp-hero-form-card mx-auto min-w-0 max-w-[760px] rounded-[30px]');
  });

  it.each(SEDES)("separa el contenido de presentación y deja la marquesina a ancho completo ($slug)", ({ pagina }) => {
    expect(pagina).toContain('<main class="relative bg-white">');
    expect(pagina).toContain('max-w-[860px] px-5 pb-8 pt-8');
    expect(pagina).toContain('class="kp-marquee w-full overflow-hidden');
  });

  it.each(SEDES)("muestra la cita de la doctora y la dirección bajo el titular ($slug)", ({ pagina, direccion }) => {
    const titleIndex = pagina.indexOf("No queremos que sigas sufriendo por tu boca");
    const quoteIndex = pagina.indexOf("La pérdida dental puede condicionar tu día a día");
    const addressIndex = pagina.indexOf(direccion);
    expect(quoteIndex).toBeGreaterThan(titleIndex);
    expect(addressIndex).toBeGreaterThan(quoteIndex);
    expect(pagina).toContain("Dra. Clara Fernández");
  });

  it.each(SEDES)(
    "coloca la historia de los 40 años antes de los casos ($slug)",
    ({ pagina, historia, anclaResultados, imagenClinica, altClinica }) => {
      const historyIndex = pagina.indexOf(historia);
      const casesIndex = pagina.indexOf(anclaResultados);
      expect(historyIndex).toBeGreaterThan(-1);
      expect(casesIndex).toBeGreaterThan(historyIndex);
      expect(pagina).toContain("Tres generaciones de una misma familia confiando en nosotros");
      expect(pagina).toContain("lo que significan estos 40 años");
      expect(pagina).toContain(imagenClinica);
      expect(pagina).toContain(`alt="${altClinica}"`);
    },
  );

  it.each(SEDES)("quita el padding del main y lo conserva dentro del contenedor ($slug)", ({ pagina }) => {
    expect(pagina).toContain('<main class="relative bg-white">');
    expect(pagina).toContain('max-w-[860px] px-5 pb-8 pt-8');
    expect(pagina).toContain('mb-[30px] mt-5');
    expect(pagina).toContain('sm:mb-0');
  });

  it.each(SEDES)("presenta los resultados con el mismo mensaje en las dos sedes ($slug)", ({ pagina }) => {
    expect(pagina).not.toContain("Espacio para resultados");
    expect(pagina).not.toContain("Casos de la clínica");
    expect(pagina).toContain("Nos sentimos orgullosos de los resultados");
    expect(pagina).toContain("Pero nos gusta mucho más lo que significan para quienes los viven");
    expect(pagina).toContain("Todos ellos hoy pueden comer a gusto");
    expect(pagina).toContain("Y todo empezó con una visita");
    expect(pagina).toContain('text-2xl font-bold leading-tight text-[#063c3b]');
  });

  it.each(SEDES)("muestra un CTA fijo tras hacer scroll y abre el formulario desde abajo ($slug)", ({ pagina }) => {
    expect(pagina).toContain('id="kp-sticky-cta-button"');
    expect(pagina).toContain("Quiero visitaros");
    expect(pagina).toContain('id="kp-lead-drawer"');
    expect(pagina).toContain("window.scrollY > 12");
    expect(pagina).toContain("drawer.showModal()");
    expect(pagina).toContain("drawer.close()");
    expect(pagina).toContain("@keyframes kp-drawer-up");
    expect(pagina).toContain("width: min(300px, calc(100% - 2rem))");
    expect(pagina).toContain("height: 59px");
    expect(pagina).toContain("padding: 0.9rem 10px");
    expect(pagina).toContain(".kp-sticky-cta button::after");
    expect(pagina).toContain("animation: kp-pulse 1.9s ease-in-out infinite");
    expect(pagina).toContain("animation: kp-shine 2.6s ease-in-out infinite");
    expect(pagina).toContain('id="kp-site-footer"');
    expect(pagina).toContain("siteFooter.getBoundingClientRect().top");
    expect(pagina).toContain('--kp-footer-overlap');
  });

  it.each(SEDES)("explica en cuatro pasos qué sucede después de dejar los datos ($slug)", ({ pagina, anclaOpiniones }) => {
    const processIndex = pagina.indexOf("¿Y qué pasa después de dejar tus datos?");
    const reviewsIndex = pagina.indexOf(anclaOpiniones);
    expect(processIndex).toBeGreaterThan(-1);
    expect(reviewsIndex).toBeGreaterThan(processIndex);
    for (const text of [
      "Pues que nos vamos a conocer. Pero primero, te llamamos.",
      "Cuando vengas a la clínica, te estaremos esperando.",
      "Ella revisará los resultados y te escuchará.",
      "Y después, ¿qué?",
      "Nosotros te orientamos. Tú decides.",
    ]) expect(pagina).toContain(text);
    expect(pagina.match(/<svg viewBox="0 0 24 24"/g)).toHaveLength(4);
    expect(pagina).toContain('divide-y divide-[#cfddda] border-y border-[#cfddda]');
    expect(pagina).not.toContain('rounded-[26px] border border-[#cfddda]');
  });

  it.each(SEDES)("acepta el alta sin horario ni situación ($slug)", ({ slug }) => {
    const alta = validateLead({ ...PACIENTE, slug });
    expect(alta.ok).toBe(true);
    if (!alta.ok) return;
    expect(alta.row.horario).toBeUndefined();
    expect(alta.row.situacion).toBeUndefined();
    expect(alta.row.step).toBeUndefined();
  });

  it.each(SEDES)("una sola petición: guarda el contacto, redirige y avisa ($slug)", async ({ slug }) => {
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
      { ...PACIENTE, slug },
      { BREVO_API_KEY: "brevo-test" } as never,
      adapter,
      { fetchFn },
    );

    expect(res).toEqual({ status: 200, json: { ok: true, redirect: "/gracias?lead_ok=1" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clinic: "kp-dental", slug, nombre: "Ana Pérez" });
    expect(rows[0].horario).toBeUndefined();
    expect(rows[0].situacion).toBeUndefined();
    expect(brevo).toHaveLength(1);
  });
});

describe("KP Dental /av-asturias", () => {
  const page = read("src/pages/av-asturias.astro");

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

describe("KP Dental /av-asturias · formulario de un paso", () => {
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
 * Adaptador: la sede escribe en la ÚNICA `LEADS` del estándar y deja intactas
 * las columnas de la clínica. La sede viaja en `DETALLE`.
 * ------------------------------------------------------------------------ */

const SHEET_ID = "sheet-kp-test";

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

const COL = { fecha: 0, nombre: 1, telefono: 2, detalle: 6, motivo: 8, formaPago: 19, estado: 24, id: 27 };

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

/** Hoja en memoria con una única pestaña: la `LEADS` del estándar. */
function fakeSheet(header: string[] = LEADS_HEADER, rows: string[][] = []) {
  const calls: SheetCall[] = [];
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
      if (requested !== KP_SHEET_TAB_LEADS) return new Response("not found", { status: 404 });
      const toCells = (row: string[]) =>
        row.map((value) => (value ? { userEnteredValue: { stringValue: value } } : {}));
      const rowData = [{ values: toCells(header) }, ...rows.map((row) => ({ values: toCells(row) }))];
      return Response.json({
        sheets: [{ properties: { title: requested, sheetId: 1684738129 }, data: [{ rowData }] }],
      });
    }
    const body = init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as unknown);
    calls.push({ method, url: decoded, body });
    if (method === "PUT") {
      const range = decodeURIComponent(/\/values\/(.+)\?/.exec(decoded)?.[1] ?? "");
      writeRow(range, (body as { values: string[][] }).values[0]);
      return Response.json({ spreadsheetId: SHEET_ID, updatedCells: 1 });
    }
    return Response.json({ spreadsheetId: SHEET_ID });
  };
  return { calls, fetchFn, rows };
}

/** Los nombres de columna que el aviso de columnas ausentes enumera. */
function avisoDeColumnas(warn: { mock: { calls: unknown[][] } }): string[] {
  const call = warn.mock.calls.find((args) => args[0] === KP_LEADS_COLUMN_WARN_KEY);
  return (call?.[1] as string[]) ?? [];
}

describe("KP Dental /av-asturias · adaptador", () => {
  afterEach(() => {
    resetKpDentalFetch();
  });

  const enviar = async (slug: string, hoja = fakeSheet()) => {
    const env = { GOOGLE_SA_JSON: await makeSaJson(), SHEET_ID_KP_DENTAL: SHEET_ID } as unknown as Env;
    setKpDentalFetch(hoja.fetchFn);
    const resultado = await kpDentalAdapter.persistLead({ ...PACIENTE, slug } as unknown as LeadRow, env);
    return { hoja, resultado };
  };

  it("el alta de la sede escribe su fila en LEADS y devuelve el ID de esa fila", async () => {
    const { hoja, resultado } = await enviar("av-asturias");

    expect(typeof (resultado as { id?: string } | undefined)?.id).toBe("string");
    expect(hoja.rows).toHaveLength(1);
    expect(hoja.rows[0][COL.nombre]).toBe("Ana Pérez");
    // El id que devuelve es el que quedó en la columna: el paso 2 la encontrará.
    expect(hoja.rows[0][COL.id]).toBe((resultado as { id?: string }).id);
  });

  it("la sede va en DETALLE, la fecha es real y el teléfono va como texto", async () => {
    const { hoja } = await enviar("av-asturias");

    expect(hoja.rows[0][COL.detalle]).toBe("Sede: Av. Asturias");
    expect(hoja.rows[0][COL.fecha]).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(hoja.rows[0][COL.telefono]).toBe("'600111222");
  });

  it("deja VACÍAS las columnas de la clínica", async () => {
    const { hoja } = await enviar("av-asturias");

    expect(hoja.rows[0][COL.motivo] ?? "").toBe("");
    expect(hoja.rows[0][COL.formaPago] ?? "").toBe("");
    expect(hoja.rows[0][COL.estado] ?? "").toBe("");
    expect(hoja.rows[0][7] ?? "").toBe("");
    // Un único alta: no hay un segundo envío que complete la fila.
    expect(hoja.rows).toHaveLength(1);
  });

  it("las dos sedes escriben en la MISMA pestaña", async () => {
    const asturias = await enviar("av-asturias");
    const moratalaz = await enviar("moratalaz");

    for (const { hoja } of [asturias, moratalaz]) {
      const lecturas = hoja.calls.filter((call) => call.url.includes("includeGridData=true"));
      expect(lecturas).not.toHaveLength(0);
      for (const lectura of lecturas) {
        expect(/ranges=([^!&]+)!/.exec(lectura.url)?.[1]?.replace(/^'|'$/g, "")).toBe(KP_SHEET_TAB_LEADS);
      }
      const escrituras = hoja.calls.filter((call) => call.method === "PUT");
      expect(escrituras).toHaveLength(1);
      for (const escritura of escrituras) {
        expect(escritura.url).toContain(`'${KP_SHEET_TAB_LEADS}'!`);
      }
    }
    expect(moratalaz.hoja.rows[0][COL.detalle]).toBe("Sede: Moratalaz");
  });
});

describe("S21 · la fecha se reconoce por NOMBRE en la LEADS del estándar", () => {
  it("si la cabecera viva no declara FECHA, se escribe el resto y se avisa", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const hoja = fakeSheet(LEADS_HEADER.filter((nombre) => nombre !== "FECHA"));
    const env = { GOOGLE_SA_JSON: await makeSaJson(), SHEET_ID_KP_DENTAL: SHEET_ID } as unknown as Env;
    setKpDentalFetch(hoja.fetchFn);

    await kpDentalAdapter.persistLead({ ...PACIENTE } as unknown as LeadRow, env);

    expect(hoja.rows).toHaveLength(1);
    // La fila se alinea por NOMBRE contra la cabecera viva, que aquí no tiene FECHA.
    const sinFecha = LEADS_HEADER.filter((nombre) => nombre !== "FECHA");
    expect(hoja.rows[0][sinFecha.indexOf("NOMBRE")]).toBe("Ana Pérez");
    expect(avisoDeColumnas(warn)).toContain("FECHA");
    warn.mockRestore();
  });
});

describe("KP · la financiación se guarda en DETALLE, en las dos sedes", () => {
  const financiacion = {
    forma_pago: "mensualidades",
    nomina: "si",
    cuota_mensual: "150-400",
  };

  it("la sede de Asturias guarda forma de pago, nómina y cuota", () => {
    const detalle = kpLeadDetail({
      nombre: "Prueba",
      telefono: "+34600111222",
      consent: true,
      clinic: "kp-dental",
      slug: "av-asturias",
      utms: {},
      ...financiacion,
    });
    expect(detalle).toContain("Sede: Av. Asturias");
    expect(detalle).toContain("Forma de pago: Mensualidades");
    expect(detalle).toContain("Nómina: Sí");
    expect(detalle).toContain("Cuota: Entre 150 y 400 €/mes");
  });

  it("Moratalaz sigue guardándolas igual", () => {
    const detalle = kpLeadDetail({
      nombre: "Prueba",
      telefono: "+34600111222",
      consent: true,
      clinic: "kp-dental",
      slug: "moratalaz",
      utms: {},
      ...financiacion,
    });
    expect(detalle).toContain("Sede: Moratalaz");
    expect(detalle).toContain("Forma de pago: Mensualidades");
  });

  it("una landing sin sede no inventa una sede", () => {
    const detalle = kpLeadDetail({
      nombre: "Prueba",
      telefono: "+34600111222",
      consent: true,
      clinic: "kp-dental",
      slug: "impl",
      utms: {},
      ...financiacion,
    });
    expect(detalle).not.toContain("Sede:");
    expect(detalle).toContain("Forma de pago: Mensualidades");
  });
});
