import { beforeEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DENTALARA_IMPLANTES_HEADER,
  DENTALARA_RAW_HEADER,
  DENTALARA_TAB_COMERCIAL,
  DENTALARA_TAB_IMPLANTES,
  DENTALARA_TAB_TCAE,
  clearDentalaraMock,
  dentalaraAdapter,
  dentalaraHeaderForTab,
  getDentalaraMock,
  leadRowToDentalaraImplantesValues,
  resolveDentalaraTab,
} from "../functions/api/adapters/dentalara";
import {
  clearDentalaraSheetGidCache,
  resetSheetsFetch,
  setSheetsFetch,
  type FetchLike,
} from "../functions/api/adapters/sheets";
import { clearRateLimit, handleLeadRequest } from "../functions/api/lead";
import { DENTALARA_ONLY_SLUGS, DENTALARA_SHARED_SLUGS, getClinicConfig, isSlugAllowed } from "../src/config/clinic";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const FECHA = "2026-10-22T09:15:00.000Z";

function implantesBody(over: Record<string, unknown> = {}) {
  return {
    clinic: "dentalara",
    slug: "implantes",
    nombre: "Marta Varela",
    telefono: "612345678",
    email: "marta@example.com",
    consulta: "Me faltan tres piezas abajo y la prótesis se me mueve",
    consent: true as const,
    utms: { utm_source: "meta", utm_campaign: "implantes-coruna" },
    ...over,
  };
}

describe("slug de implantes: una sola declaración (allowlist ↔ destino en la hoja)", () => {
  it("todo slug compartido de dentalara sirve la landing y escribe en LEADS_IMPLANTES", () => {
    expect(DENTALARA_SHARED_SLUGS.length).toBeGreaterThan(0);
    for (const slug of DENTALARA_SHARED_SLUGS) {
      expect(isSlugAllowed("dentalara", slug)).toBe(true);
      expect(resolveDentalaraTab({ slug })).toBe(DENTALARA_TAB_IMPLANTES);
    }
  });

  it("los slugs de reclutamiento no caen en la cola de implantes", () => {
    for (const slug of DENTALARA_ONLY_SLUGS) {
      expect(resolveDentalaraTab({ slug })).not.toBe(DENTALARA_TAB_IMPLANTES);
    }
  });
});

function comercialBody(over: Record<string, unknown> = {}) {
  return {
    clinic: "dentalara",
    slug: "reclutamiento-comercial",
    step: 1,
    nombre: "Ana Pérez",
    telefono: "612345678",
    email: "ana@example.com",
    consent: true as const,
    ...over,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status });
}

/** SA JSON efímero con clave RSA real (firma JWT de verdad, red mockeada). */
async function ephemeralSaJson(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  let bin = "";
  for (const b of der) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: pem });
}

/**
 * Fila 1 VIVA de la pestaña de la clínica: 24 columnas, prefijo canónico de 5
 * + el bloque de trabajo copiado de `LEADS_CAMPAÑA XX`. Es la referencia del
 * "nunca extender el header": si el adapter intentara extenderla, el PUT
 * aparecería en las llamadas capturadas.
 */
const LIVE_IMPLANTES_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "ENLACE WHATSAPP",
  "ENVIO WHATSAPP",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 24H",
  "RECORDATORIO DE ASISTENCIA 3H",
  "¿ACUDIÓ?",
  "¿COMPRÓ?",
  "¿COMPRÓ MÁS?",
  "OBSERVACIONES",
  "PRESUPUESTO (€)",
  "ACEPTADO (€)",
  "FACTURACIÓN (€)",
  "ESTADO",
  "OBSERVACIONES POST PRESUPUESTO",
  "ACTUALIZACIÓN SEMANAL",
];

interface Call {
  url: string;
  method: string;
  body?: string;
}

function recordCalls(headerFor: (tab: string) => string[] | null): { calls: Call[]; fetchFn: FetchLike } {
  const calls: Call[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
    const decoded = decodeURIComponent(url);
    if (url === "https://oauth2.googleapis.com/token") {
      return jsonResponse({ access_token: "tok-test" });
    }
    if (method === "GET" && decoded.includes("!1:1")) {
      const tab = decoded.slice(decoded.indexOf("'") + 1, decoded.indexOf("'!")); // 'TAB'!1:1
      const live = headerFor(tab);
      return jsonResponse(live ? { values: [live] } : { values: [] });
    }
    return jsonResponse({});
  };
  return { calls, fetchFn };
}

describe("dentalara implantes · pestaña y header declarado (S2)", () => {
  it("declara LEADS_IMPLANTES con el prefijo canónico de 5 columnas", () => {
    expect(DENTALARA_TAB_IMPLANTES).toBe("LEADS_IMPLANTES");
    expect([...DENTALARA_IMPLANTES_HEADER]).toEqual([
      "FECHA ENTRADA",
      "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
      "NOMBRE",
      "MÓVIL",
      "EMAIL",
    ]);
    expect(dentalaraHeaderForTab(DENTALARA_TAB_IMPLANTES)).toEqual([...DENTALARA_IMPLANTES_HEADER]);
  });

  it("enruta el slug de implantes a LEADS_IMPLANTES y deja intacto el reclutamiento", () => {
    expect(resolveDentalaraTab({ slug: "implantes" })).toBe(DENTALARA_TAB_IMPLANTES);
    expect(resolveDentalaraTab({ slug: "reclutamiento-comercial" })).toBe(DENTALARA_TAB_COMERCIAL);
    expect(resolveDentalaraTab({ slug: "reclutamiento-tcae" })).toBe(DENTALARA_TAB_TCAE);
    // Sin slug y con slugs desconocidos: comportamiento previo (cola comercial).
    expect(resolveDentalaraTab({})).toBe(DENTALARA_TAB_COMERCIAL);
    expect(resolveDentalaraTab({ slug: "otro-slug" })).toBe(DENTALARA_TAB_COMERCIAL);
  });

  it("serializa la fila por nombre contra el header de la pestaña (sin ID: su prefijo no lo tiene)", () => {
    const values = leadRowToDentalaraImplantesValues(
      {
        nombre: "Marta Varela",
        telefono: "612345678",
        email: "marta@example.com",
        consulta: "Me faltan tres piezas",
        consent: true,
        clinic: "dentalara",
        utms: {},
        slug: "implantes",
      },
      FECHA,
    );
    expect(values).toEqual([FECHA, "Me faltan tres piezas", "Marta Varela", "612345678", "marta@example.com"]);
    const sinConsulta = leadRowToDentalaraImplantesValues(
      { nombre: "Marta Varela", telefono: "612345678", consent: true, clinic: "dentalara", utms: {} },
      FECHA,
    );
    expect(sinConsulta).toEqual([FECHA, "", "Marta Varela", "612345678", ""]);
  });
});

describe("dentalara implantes · flujo de un solo paso (S2)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
  });

  it("POST /api/lead de la landing persiste y redirige a /gracias?lead_ok=1", async () => {
    const r = await handleLeadRequest(implantesBody(), { SHEETS_MOCK: "1" }, dentalaraAdapter);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });
    // Ni paso 1 a medias (lead_id sin redirect) ni gracias de reclutamiento.
    expect((r.json as { lead_id?: unknown }).lead_id).toBeUndefined();
  });

  it("la fila aterriza en LEADS_IMPLANTES y NO en la cola de reclutamiento", async () => {
    await handleLeadRequest(implantesBody(), { SHEETS_MOCK: "1" }, dentalaraAdapter);
    const implantes = getDentalaraMock(DENTALARA_TAB_IMPLANTES);
    expect(implantes).toHaveLength(1);
    expect(implantes[0]).toMatchObject({
      nombre: "Marta Varela",
      telefono: "612345678",
      email: "marta@example.com",
      consulta: "Me faltan tres piezas abajo y la prótesis se me mueve",
      slug: "implantes",
    });
    expect(typeof implantes[0].lead_id).toBe("string");
    expect(getDentalaraMock(DENTALARA_TAB_COMERCIAL)).toHaveLength(0);
    expect(getDentalaraMock(DENTALARA_TAB_TCAE)).toHaveLength(0);
  });

  it("conserva el dual-write a la ingesta LEADS con slug + UTM (atribución)", async () => {
    await handleLeadRequest(implantesBody(), { SHEETS_MOCK: "1" }, dentalaraAdapter);
    const raw = getDentalaraMock("LEADS");
    expect(raw).toHaveLength(1);
    const implantes = getDentalaraMock(DENTALARA_TAB_IMPLANTES);
    expect(raw[0].lead_id).toBe(implantes[0].lead_id);
    expect(raw[0].slug).toBe("implantes");
    expect(raw[0].utms).toEqual({ utm_source: "meta", utm_campaign: "implantes-coruna" });
  });

  it("un motivo de consulta por encima del máximo del contrato no persiste nada", async () => {
    const r = await handleLeadRequest(
      implantesBody({ consulta: "x".repeat(121) }),
      { SHEETS_MOCK: "1" },
      dentalaraAdapter,
    );
    expect(r).toEqual({ status: 400, json: { ok: false, error: "invalid_consulta" } });
    expect(getDentalaraMock(DENTALARA_TAB_IMPLANTES)).toHaveLength(0);
    expect(getDentalaraMock("LEADS")).toHaveLength(0);
  });
});

describe("dentalara implantes · escritura alineada por nombre contra la fila 1 viva", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
    resetSheetsFetch();
    clearDentalaraSheetGidCache();
  });

  it("appendea en LEADS_IMPLANTES alineado al header VIVO de 24 columnas, sin reescribir la fila 1", async () => {
    const saJson = await ephemeralSaJson();
    const { calls, fetchFn } = recordCalls((tab) => {
      if (tab === DENTALARA_TAB_IMPLANTES) return LIVE_IMPLANTES_HEADER;
      if (tab === "LEADS") return DENTALARA_RAW_HEADER;
      return null;
    });
    setSheetsFetch(fetchFn);

    const r = await handleLeadRequest(implantesBody(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, redirect: "/gracias?lead_ok=1" });

    const decoded = calls.map((c) => ({ ...c, decoded: decodeURIComponent(c.url) }));
    // Nunca se reescribe el header de una pestaña que la clínica trabaja a mano.
    expect(decoded.some((c) => c.method === "PUT")).toBe(false);

    const append = decoded.find((c) => c.method === "POST" && c.decoded.includes(`'${DENTALARA_TAB_IMPLANTES}':append`));
    expect(append, "append a LEADS_IMPLANTES").toBeDefined();
    const row = (JSON.parse(String(append!.body)) as { values: string[][] }).values[0];
    expect(row).toHaveLength(LIVE_IMPLANTES_HEADER.length);
    expect(row[0]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(row[1]).toBe("Me faltan tres piezas abajo y la prótesis se me mueve");
    expect(row[2]).toBe("Marta Varela");
    expect(row[3]).toBe("612345678");
    expect(row[4]).toBe("marta@example.com");
    // El bloque de trabajo de la clínica nace vacío (lo llena ella al llamar).
    expect(row.slice(5)).toEqual(Array(LIVE_IMPLANTES_HEADER.length - 5).fill(""));

    // Dual-write intacto: la ingesta LEADS recibe su fila de 11 columnas.
    const rawAppend = decoded.find((c) => c.method === "POST" && c.decoded.includes("'LEADS':append"));
    expect(rawAppend, "dual-write a LEADS").toBeDefined();
    const rawRow = (JSON.parse(String(rawAppend!.body)) as { values: string[][] }).values[0];
    expect(rawRow).toHaveLength(DENTALARA_RAW_HEADER.length);
    expect(rawRow[5]).toBe("implantes");
    expect(rawRow[6]).toBe("meta");
    resetSheetsFetch();
  });

  it("con la fila 1 viva con otro tecleo, el valor cae en su columna declarada y la fila 1 no se toca", async () => {
    const saJson = await ephemeralSaJson();
    // Typo real de la clínica: la columna B no lleva el sufijo completo.
    const live = [...LIVE_IMPLANTES_HEADER];
    live[1] = "HORARIO PARA LLAMAR";
    const { calls, fetchFn } = recordCalls((tab) => {
      if (tab === DENTALARA_TAB_IMPLANTES) return live;
      if (tab === "LEADS") return DENTALARA_RAW_HEADER;
      return null;
    });
    setSheetsFetch(fetchFn);

    await handleLeadRequest(implantesBody(), { GOOGLE_SA_JSON: saJson }, dentalaraAdapter);
    const decoded = calls.map((c) => ({ ...c, decoded: decodeURIComponent(c.url) }));
    expect(decoded.some((c) => c.method === "PUT")).toBe(false);
    const append = decoded.find((c) => c.method === "POST" && c.decoded.includes(`'${DENTALARA_TAB_IMPLANTES}':append`));
    const row = (JSON.parse(String(append!.body)) as { values: string[][] }).values[0];
    expect(row[1]).toBe("Me faltan tres piezas abajo y la prótesis se me mueve");
    expect(row).toHaveLength(live.length);
    resetSheetsFetch();
  });
});

describe("dentalara reclutamiento · PRESERVE del flujo de 2 pasos (S5)", () => {
  beforeEach(() => {
    clearDentalaraMock();
    clearRateLimit();
    resetSheetsFetch();
  });

  it("el paso 1 sigue devolviendo lead_id sin redirect y el paso 2 sigue yendo a /gracias-reclutamiento", async () => {
    const r1 = await handleLeadRequest(comercialBody(), { SHEETS_MOCK: "1" }, dentalaraAdapter);
    expect(r1.status).toBe(200);
    const leadId = (r1.json as { lead_id?: string }).lead_id;
    expect(typeof leadId).toBe("string");
    expect((r1.json as { redirect?: unknown }).redirect).toBeUndefined();
    expect((r1.json as { mock?: unknown }).mock).toBe(true);
    expect(getDentalaraMock(DENTALARA_TAB_COMERCIAL)).toHaveLength(1);
    expect(getDentalaraMock(DENTALARA_TAB_IMPLANTES)).toHaveLength(0);

    const r2 = await handleLeadRequest(
      {
        ...comercialBody(),
        step: 2,
        lead_id: leadId,
        autonomo: "Sí, estoy de alta",
        exp_venta: "1 a 3 años",
        cierre_3k: "Alguna vez",
        exp_dental: "Sí",
        exp_cierres: "No",
      },
      { SHEETS_MOCK: "1" },
      dentalaraAdapter,
    );
    expect(r2).toEqual({ status: 200, json: { ok: true, redirect: "/gracias-reclutamiento?lead_ok=1" } });
    expect(getDentalaraMock(DENTALARA_TAB_COMERCIAL)).toHaveLength(1);
  });

  it("el paso 1 de TCAE tampoco toca la cola de implantes", async () => {
    const r = await handleLeadRequest(
      { ...comercialBody(), slug: "reclutamiento-tcae" },
      { SHEETS_MOCK: "1" },
      dentalaraAdapter,
    );
    expect(r.status).toBe(200);
    expect(getDentalaraMock(DENTALARA_TAB_TCAE)).toHaveLength(1);
    expect(getDentalaraMock(DENTALARA_TAB_IMPLANTES)).toHaveLength(0);
  });
});

describe("dentalara implantes · allowlist y copy (S1, S4)", () => {
  it("sirve /implantes para dentalara sin abrir slugs de otras clínicas", () => {
    expect(isSlugAllowed("dentalara", "implantes")).toBe(true);
    expect((DENTALARA_SHARED_SLUGS as readonly string[]).includes("implantes")).toBe(true);
    // `implantes` NO es dentalara-only: el resto de clínicas conserva el suyo.
    expect((DENTALARA_ONLY_SLUGS as readonly string[]).includes("implantes")).toBe(false);
    // Sigue cerrado: estética es sanchez-only y cualquier otro slug no existe en dentalara.
    expect(isSlugAllowed("dentalara", "estetica")).toBe(false);
    expect(isSlugAllowed("dentalara", "slug-inventado")).toBe(false);
    // implantes sigue siendo genérico para el resto de clínicas.
    expect(isSlugAllowed("goi", "implantes")).toBe(true);
    expect(isSlugAllowed("sanchez-arranz", "implantes")).toBe(true);
  });

  it("expone el copy de implantes de dentalara en A Coruña, sin marcas de Sánchez Arranz", () => {
    const copy = getClinicConfig("dentalara").copy.implantes;
    expect(copy).toBeDefined();
    expect(copy!.heroEyebrow).toMatch(/Dentalara/);
    expect(copy!.heroEyebrow).toMatch(/A Coruña/);
    expect(copy!.heroTitle.length).toBeGreaterThan(10);
    expect(copy!.heroSubtitle.length).toBeGreaterThan(10);
    expect(copy!.offerBody.length).toBeGreaterThan(10);
    const flat = JSON.stringify(copy).toLowerCase();
    expect(flat).not.toMatch(/sánchez|sanchez|burgos|947 270 088|34683265008|progreso/);
    expect(flat).toMatch(/implante/);
    // WhatsApp propio de la clínica (+34 613 72 20 37), nunca el de otra clínica.
    expect(getClinicConfig("dentalara").whatsapp ?? "").toBe("34613722037");
  });
});

describe("dentalara implantes · landing /implantes (S1, S4, S6)", () => {
  const partial = "src/clinics/dentalara/implantes.astro";
  const router = "src/pages/implantes.astro";

  it("existe el parcial de dentalara y el router lo cablea por CLINIC", () => {
    expect(existsSync(join(root, partial))).toBe(true);
    const routerSrc = read(router);
    expect(routerSrc).toMatch(/import DentalaraImplantes from "\.\.\/clinics\/dentalara\/implantes\.astro";/);
    expect(routerSrc).toMatch(/clinic === "dentalara" \? <DentalaraImplantes \/>/);
  });

  it("conserva el formulario de UN solo paso y el copy de implantes (PRESERVE)", () => {
    const src = read(partial);
    // Un solo paso: FormLeadSanchez postea a /api/lead y sigue el redirect del
    // backend (sin hidden lead_id ni paso 2).
    expect(src).toMatch(/import FormLeadSanchez from "\.\.\/\.\.\/components\/FormLeadSanchez\.astro";/);
    expect(src).toMatch(/slug: "implantes"/);
    expect(src).toMatch(/consentMode: "checkbox"/);
    expect(src).toMatch(/fields:\s*\{\s*hijo:\s*false,\s*consulta:\s*true\s*\}/);
    expect(src).not.toMatch(/lead_id/);
    expect(src).not.toMatch(/step/);
    // El copy sale de la config de la clínica, no está duplicado en la página.
    expect(src).toMatch(/getClinicConfig\(clinic\)/);
    expect(src).toMatch(/copy\.implantes/);
    // Copy de implantes, en A Coruña.
    expect(src).toMatch(/A Coruña/);
    expect(src).toMatch(/implantes/i);
  });

  it("no tiene ni un bloque de imagen, ni placeholders grises, ni botón flotante (S6)", () => {
    const src = read(partial);
    const lower = src.toLowerCase();
    for (const forbidden of [
      // bloques de imagen de la landing de estética
      "photo-slot",
      "wide-photo",
      "gallery",
      "review-images",
      "map-photo",
      // cualquier otra forma de pintar una imagen
      "<img",
      "<picture",
      "<svg",
      "srcset",
      'role="img"',
      "background-image",
      "url(",
    ]) {
      expect(lower, forbidden).not.toContain(forbidden);
    }
    // Ni un TODO pidiendo fotos de la clínica.
    expect(src).not.toMatch(/todo\(codex\)[^\n]*foto/i);
    // Ni los rótulos de los placeholders que se mostraban en gris.
    for (const rotulo of ["Foto de la clínica", "Foto del equipo", "Foto del tratamiento", "Mapa de la clínica"]) {
      expect(lower, rotulo).not.toContain(rotulo.toLowerCase());
    }
    // Sin botón flotante de WhatsApp (dentalara no tiene número publicado).
    expect(lower).not.toContain("position:fixed");
  });

  it("no depende de ningún asset gráfico (S6)", () => {
    const src = read(partial);
    // Ni ruta de asset con extensión de imagen, ni carpeta de assets de la landing hermana.
    expect(src).not.toMatch(/\.(png|jpe?g|webp|avif|gif|svg|ico)\b/i);
    expect(src).not.toContain("/img/");
    // La tipografía es la misma que la de la landing de estética hermana
    // (DM Sans + Manrope), pedida explícitamente: una sola petición de fuente.
    expect(src).toContain("fonts.googleapis.com/css2?family=DM+Sans");
    expect(src).toContain("Manrope");
    expect(src.match(/fontsHref=/g) ?? []).toHaveLength(1);
  });

  it("se reestructura en secciones que se sostienen sin fotos (S6)", () => {
    const src = read(partial);
    // Orden del documento: hero partido → pasos → checklist → compromiso →
    // tratamientos → NAP/cierre → footer.
    const ids = [
      'id="inicio"',
      'id="valoracion"',
      'id="pasos"',
      'id="incluye"',
      'id="compromiso"',
      'id="tratamientos"',
      'id="contacto"',
      'id="valoracion-final"',
    ];
    const posiciones = ids.map((id) => src.indexOf(id));
    expect(posiciones.filter((p) => p === -1), `ids ausentes: ${ids.filter((_, i) => posiciones[i] === -1).join(", ")}`).toEqual([]);
    expect(posiciones).toEqual([...posiciones].sort((a, b) => a - b));

    // Hero partido: copy + formulario, con layout de dos columnas y apilado en móvil.
    expect(src).toContain("hero-copy");
    expect(src).toContain("hero-form");
    expect(src).toMatch(/grid-template-columns:\s*minmax\(0,\s*[\d.]+fr\)\s+minmax\(0,\s*[\d.]+fr\)/);
    expect(src).toMatch(/@media\s*\(max-width:\s*900px\)/);

    // Pasos numerados 01..04 dentro de su sección: lista ordenada con cuatro
    // pasos y contador CSS (el número no es una imagen ni un icono).
    const pasos = src.slice(src.indexOf('id="pasos"'), src.indexOf('id="incluye"'));
    expect(pasos).toContain('<ol class="paso-lista">');
    expect(pasos).toMatch(/\{pasos\.map\(/);
    const datosPasos = src.slice(src.indexOf("const pasos = ["), src.indexOf("];", src.indexOf("const pasos = [")));
    expect([...datosPasos.matchAll(/title: "/g)]).toHaveLength(4);
    expect(src).toContain("counter-reset: paso");
    expect(src).toMatch(/counter\(paso,\s*decimal-leading-zero\)/);

    // Checklist de "qué incluye la valoración".
    const incluye = src.slice(src.indexOf('id="incluye"'), src.indexOf('id="compromiso"'));
    expect(incluye).toContain('class="incluye-item"');
    expect(incluye).toMatch(/\{incluye\.map\(/);
    const datosIncluye = src.slice(src.indexOf("const incluye = ["), src.indexOf("];", src.indexOf("const incluye = [")));
    const itemsIncluye = datosIncluye.split("\n").filter((linea) => linea.trim().startsWith('"'));
    expect(itemsIncluye.length, "ítems del checklist").toBeGreaterThanOrEqual(4);

    // Tratamientos como lista numerada (datos de la clínica + CTA al formulario de cierre).
    const tratamientos = src.slice(src.indexOf('id="tratamientos"'), src.indexOf('id="contacto"'));
    expect(tratamientos).toContain('<ol class="tratamiento-lista">');
    expect(tratamientos).toMatch(/\{treatments\.map\(/);
    expect(tratamientos).toMatch(/<a href="#valoracion-final">\{treatment\}<\/a>/);
    const datosTratamientos = src.slice(src.indexOf("const treatments = ["), src.indexOf("];", src.indexOf("const treatments = [")));
    for (const tratamiento of [
      "Implantes dentales",
      "Prótesis fija sobre implantes",
      "Regeneración ósea",
      "Coronas sobre implantes",
    ]) {
      expect(datosTratamientos, tratamiento).toContain(tratamiento);
    }
  });

  it("no hereda la paleta de Sánchez Arranz (S6)", () => {
    const lower = read(partial).toLowerCase();
    for (const token of [
      "#0d5c55",
      "#073e3a",
      "#f7f5ef",
      "#04211f",
      "#17776d",
      "#062f2c",
      "#e6efec",
      "#d9e8e3",
      "#9dc9bf",
    ]) {
      expect(lower, token).not.toContain(token);
    }
  });

  it("usa la tipografía de la landing hermana y una paleta neutra propia (S6)", () => {
    const src = read(partial);
    const familias = new Set([...src.matchAll(/font-family:\s*([^;}\n]+)/g)].map((m) => m[1].trim()));
    // Dos declaraciones, las mismas que la landing de estética hermana:
    // DM Sans para el texto y Manrope para los títulos. Una sola petición.
    expect([...familias], "dos familias: texto y títulos").toHaveLength(2);
    const [texto, titulos] = [...familias];
    expect(texto.toLowerCase()).toContain("dm sans");
    expect(titulos.toLowerCase()).toContain("manrope");
    // Paleta propia declarada como tokens: oscuro sobrio + un acento.
    expect(src).toMatch(/--ink:\s*#[0-9a-f]{6}/i);
    expect(src).toMatch(/--accent:\s*#[0-9a-f]{6}/i);
  });

  it("no reutiliza datos ni marcas de Sánchez Arranz, y no inventa teléfono ni WhatsApp", () => {
    const src = read("src/clinics/dentalara/implantes.astro");
    for (const forbidden of [
      "Sánchez Arranz",
      "Sanchez Arranz",
      "947 270 088",
      "Calle del Progreso",
      "34683265008",
      "/img/sanchez-arranz/",
      "wa.me",
      "api.whatsapp.com",
      'href="tel:',
      "Burgos",
    ]) {
      expect(src, forbidden).not.toContain(forbidden);
    }
    // NAP real de la clínica + contacto por email.
    expect(src).toContain("Calle Posse 32 Bajo");
    expect(src).toContain("info@dentalara.com");
  });
});

describe("dentalara implantes · gracias (S3)", () => {
  const src = read("src/pages/gracias.astro");

  it("tiene rama propia con la estructura de la tarjeta de Sánchez Arranz y testid propio", () => {
    expect(src).toMatch(/isDentalara/);
    expect(src).toContain('data-testid="thanks-dentalara"');
    expect(src).not.toContain('data-testid="tkp-card-dentalara"');
    expect(src).toMatch(/Tu valoración aún no ha sido reservada/);
    expect(src).toMatch(/tres intentos de llamada/);
    expect(src).toMatch(/A Coruña/);
  });

  it("la rama de dentalara lleva su propio WhatsApp y ningún dato ajeno", () => {
    const start = src.indexOf('data-testid="thanks-dentalara"');
    expect(start).toBeGreaterThan(-1);
    // La tarjeta de Sánchez Arranz (tkp-card) viene después en el archivo.
    const end = src.indexOf('data-testid="tkp-card"', start);
    expect(end).toBeGreaterThan(start);
    const branch = src.slice(start, end);
    // CTA de WhatsApp propio declarado como constante (una sola fuente del número).
    expect(branch).toContain("WA_LINK_DENTALARA");
    expect(branch).toMatch(/Escribir por WhatsApp/);
    // Nunca números ni teléfonos de otra clínica.
    for (const forbidden of ["947 270 088", "34683265008", "34687559836", 'href="tel:']) {
      expect(branch.toLowerCase(), forbidden).not.toContain(forbidden.toLowerCase());
    }
    expect(branch).toMatch(/info@dentalara\.com/);
  });

  it("el número de WhatsApp es el de dentalara en las dos gracias (implantes y rrhh)", () => {
    expect(src).toMatch(/wa\.me\/34613722037/);
    expect(read("src/pages/gracias-reclutamiento.astro")).toMatch(/wa\.me\/34613722037/);
  });

  it("las ramas de las otras clínicas siguen intactas (PRESERVE)", () => {
    expect(src).toContain('data-testid="tkp-card"');
    expect(src).toContain('data-testid="thanks-card"');
    expect(src).toContain('data-testid="thanks-generic"');
    expect(src).toMatch(/wa\.me\/34683265008/);
    expect(src).toMatch(/wa\.me\/34687559836/);
    expect(src).toMatch(/HEMOS/);
  });
});
