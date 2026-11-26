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
  it("los slugs compartidos retirados ya no son ruta y siguen escribiendo en LEADS_IMPLANTES", () => {
    expect(DENTALARA_SHARED_SLUGS.length).toBeGreaterThan(0);
    for (const slug of DENTALARA_SHARED_SLUGS) {
      // `/implantes` se retiró (404 en todas las clínicas): el slug sigue
      // resolviendo a la cola de implantes para los leads históricos, pero ya
      // no es una ruta publicada.
      expect(DENTALARA_SHARED_SLUGS as readonly string[]).toContain(slug);
      expect(isSlugAllowed("dentalara", slug)).toBe(false);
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

  it("el motivo del catálogo cerrado se acepta y cae en la columna B", async () => {
    const r = await handleLeadRequest(
      implantesBody({ consulta: undefined, motivo: "Otro" }),
      { SHEETS_MOCK: "1" },
      dentalaraAdapter,
    );
    expect(r.status).toBe(200);
    const implantes = getDentalaraMock(DENTALARA_TAB_IMPLANTES);
    expect(implantes).toHaveLength(1);
    expect(implantes[0]).toMatchObject({ consulta: "Otro", slug: "implantes" });
  });

  it("un motivo fuera del catálogo se rechaza sin persistir nada", async () => {
    const r = await handleLeadRequest(
      implantesBody({ consulta: undefined, motivo: "Me duele mucho al masticar" }),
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

  it("appendea en LEADS_IMPLANTES posicionado en A-E, sin reescribir la fila 1", async () => {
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

    const append = decoded.find((c) => c.method === "POST" && c.decoded.includes(`'${DENTALARA_TAB_IMPLANTES}'!A:E:append`));
    expect(append, "append a LEADS_IMPLANTES acotado a A:E").toBeDefined();
    const row = (JSON.parse(String(append!.body)) as { values: string[][] }).values[0];
    expect(row).toHaveLength(5);
    expect(row[0]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(row[1]).toBe("Me faltan tres piezas abajo y la prótesis se me mueve");
    expect(row[2]).toBe("Marta Varela");
    expect(row[3]).toBe("612345678");
    expect(row[4]).toBe("marta@example.com");

    // Dual-write intacto: la ingesta LEADS recibe su fila de 11 columnas.
    const rawAppend = decoded.find((c) => c.method === "POST" && c.decoded.includes("'LEADS':append"));
    expect(rawAppend, "dual-write a LEADS").toBeDefined();
    const rawRow = (JSON.parse(String(rawAppend!.body)) as { values: string[][] }).values[0];
    expect(rawRow).toHaveLength(DENTALARA_RAW_HEADER.length);
    expect(rawRow[5]).toBe("implantes");
    expect(rawRow[6]).toBe("meta");
    resetSheetsFetch();
  });

  it("con la fila 1 viva con otro tecleo, el valor cae en A-E y la fila 1 no se toca", async () => {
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
    const append = decoded.find((c) => c.method === "POST" && c.decoded.includes(`'${DENTALARA_TAB_IMPLANTES}'!A:E:append`));
    expect(append, "append a LEADS_IMPLANTES acotado a A:E").toBeDefined();
    const row = (JSON.parse(String(append!.body)) as { values: string[][] }).values[0];
    expect(row[1]).toBe("Me faltan tres piezas abajo y la prótesis se me mueve");
    expect(row).toHaveLength(5);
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
  it("sirve la landing de implantes sin abrir slugs de otras clínicas", () => {
    // La landing vive en `/impl`, no en `/implantes` (404 en todas las
    // clínicas), así que el slug ya no está en la allowlist de nadie.
    expect(isSlugAllowed("dentalara", "implantes")).toBe(false);
    expect((DENTALARA_SHARED_SLUGS as readonly string[]).includes("implantes")).toBe(true);
    // `implantes` nunca fue dentalara-only.
    expect((DENTALARA_ONLY_SLUGS as readonly string[]).includes("implantes")).toBe(false);
    // Sus rutas de reclutamiento sí son suyas.
    for (const slug of DENTALARA_ONLY_SLUGS) {
      expect(isSlugAllowed("dentalara", slug)).toBe(true);
    }
    // Sigue cerrado: estética es sanchez-only y cualquier otro slug no existe en dentalara.
    expect(isSlugAllowed("dentalara", "estetica")).toBe(false);
    expect(isSlugAllowed("dentalara", "slug-inventado")).toBe(false);
    // Y tampoco existe para el resto de clínicas.
    expect(isSlugAllowed("goi", "implantes")).toBe(false);
    expect(isSlugAllowed("sanchez-arranz", "implantes")).toBe(false);
  });

  it("expone el copy de implantes de dentalara en A Coruña, sin marcas de Sánchez Arranz", () => {
    const copy = getClinicConfig("dentalara").copy.implantes;
    expect(copy).toBeDefined();
    // Sin etiqueta ni entradilla: el hero es solo el titular y el formulario.
    expect(copy!.heroEyebrow).toBeUndefined();
    expect(copy!.heroSubtitle).toBeUndefined();
    expect(copy!.heroTitle.length).toBeGreaterThan(10);
    expect(copy!.offerBody.length).toBeGreaterThan(10);
    const flat = JSON.stringify(copy).toLowerCase();
    expect(flat).not.toMatch(/sánchez|sanchez|burgos|947 270 088|34683265008|progreso/);
    expect(flat).toMatch(/implante/);
    // WhatsApp propio de la clínica (+34 613 72 20 37), nunca el de otra clínica.
    expect(getClinicConfig("dentalara").whatsapp ?? "").toBe("34613722037");
  });
});

describe("dentalara implantes · landing /impl (S1, S4, S6)", () => {
  const partial = "src/clinics/dentalara/implantes.astro";
  const router = "src/pages/impl.astro";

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
    expect(src).toMatch(/consentMode: "notice"/);
    expect(src).toMatch(/customConsentNotice: true/);
    expect(src).toMatch(/fields:\s*\{\s*hijo:\s*false,\s*motivo:\s*true\s*\}/);
    expect(src).not.toMatch(/lead_id/);
    expect(src).not.toMatch(/step/);
    // El copy sale de la config de la clínica, no está duplicado en la página.
    expect(src).toMatch(/getClinicConfig\(clinic\)/);
    expect(src).toMatch(/copy\.implantes/);
    // Copy de implantes, en A Coruña.
    expect(src).toMatch(/A Coruña/);
    expect(src).toMatch(/implantes/i);
  });

  it("calca las secciones y el orden del diseño (estructura 1:1)", () => {
    const src = read(partial);
    // Orden del diseño (sin barra informativa ni cabecera: la página abre
    // directo en el hero para que el formulario sea el primer impacto):
    // hero → tarjeta del formulario → valoración en cuatro pasos → historia →
    // qué incluye → manifiesto → tratamientos → ubicación → CTA final → pie.
    expect(src).not.toContain("NAVEGACIÓN PRINCIPAL");
    const anclas = [
      'id="inicio"',
      'id="solicitar"',
      'id="como-funciona"',
      'id="historia-dentalara-title"',
      'id="que-incluye"',
      "Nuestra filosofía médica",
      'id="tratamientos"',
      'id="contacto"',
      "¿Hablamos de tu caso sin compromiso?",
      "Clínica Dental · A Coruña",
    ];
    const posiciones = anclas.map((ancla) => src.indexOf(ancla));
    expect(
      posiciones.filter((p) => p === -1),
      `anclas ausentes: ${anclas.filter((_, i) => posiciones[i] === -1).join(", ")}`,
    ).toEqual([]);
    expect(posiciones).toEqual([...posiciones].sort((a, b) => a - b));

    // Hitos de experiencia y volumen solicitados para Dentalara.
    expect(src).toContain("Más de <strong>10.000 implantes</strong> realizados en A Coruña.");
    expect(src).toContain("40 años atendiendo a las familias de Coruña");
    expect(src).toContain('/images/dentalara/historia-dentalara.png?v=20261025');

    // Los titulares del diseño, tal cual.
    for (const titular of [
      "Claridad desde el primer contacto",
      "Cómo es la valoración: cuatro pasos",
      "¿Qué incluye exactamente tu primera valoración?",
      "Tratamientos con implantes dentales",
      "Estamos en A Coruña · Calle Posse 32 Bajo",
      "¿Hablamos de tu caso sin compromiso?",
    ]) {
      expect(src, titular).toContain(titular);
    }

    expect(src).not.toContain("cuatro pasos, sin sorpresas");
    expect(src).toContain('title: "Plan y presupuesto"');
    expect(src).not.toContain('title: "Plan y presupuesto claro"');
    expect(src).toContain('title: "Explicación de tus alternativas"');
    expect(src).not.toContain('title: "Explicación visual de tus alternativas"');
    expect(src).toContain('class="mb-3 flex items-baseline gap-3"');
    expect(src).toContain('class="text-brand-slate text-sm leading-relaxed"');
    expect(src).not.toMatch(/<blockquote[^>]*\bitalic\b/);
    expect(src).not.toContain("Pide tu valoración de implantes</h2>");
    expect(src).toContain("animation: dentalara-cta-pulse");
    expect(src).toContain("animation: dentalara-cta-shine");
    expect(src).toContain("@media (prefers-reduced-motion: reduce)");
    expect(src).not.toMatch(/hover:-translate|transition-(?:all|colors|transform)/);
    expect(src).not.toContain("transition: background-color 0.2s ease, transform 0.2s ease");
    expect(src).toMatch(/\.whatsapp-float\s*\{[^}]*background:\s*#128c7e/s);
    expect(src).toMatch(/\.whatsapp-float\s*\{[^}]*left:\s*22px/s);
    expect(src).not.toMatch(/\.whatsapp-float\s*\{[^}]*right:\s*22px/s);

    // Sin cabecera no hay navegación por secciones: los únicos enlaces
    // internos apuntan al formulario (#solicitar).
    for (const href of ["#como-funciona", "#que-incluye", "#tratamientos", "#contacto"]) {
      expect(src, href).not.toContain(`href="${href}"`);
    }
    expect(src.match(/href="#solicitar"/g) ?? [], "CTAs al formulario").not.toHaveLength(0);

    // Los bloques repetidos son datos + `.map` (cuatro pasos, cuatro checks de
    // la valoración, tres compromisos, cuatro tratamientos).
    for (const lista of ["pasos", "incluye", "compromisos", "tratamientos"]) {
      expect(src, lista).toContain(`const ${lista} = [`);
      expect(src.match(new RegExp(`\\{${lista}\\.map\\(`, "g")) ?? [], lista).toHaveLength(1);
    }
    const datosPasos = src.slice(src.indexOf("const pasos = ["), src.indexOf("];", src.indexOf("const pasos = [")));
    expect([...datosPasos.matchAll(/title: "/g)], "cuatro pasos").toHaveLength(4);
    const datosTratamientos = src.slice(
      src.indexOf("const tratamientos = ["),
      src.indexOf("];", src.indexOf("const tratamientos = [")),
    );
    expect([...datosTratamientos.matchAll(/title: "/g)], "cuatro tratamientos").toHaveLength(4);
  });

  it("solo lleva las imágenes locales aprobadas y ningún asset externo (S6)", () => {
    const src = read(partial);
    const lower = src.toLowerCase();
    for (const prohibido of [
      // bloques de imagen de la landing de estética
      "photo-slot",
      "wide-photo",
      "gallery",
      "review-images",
      "map-photo",
      // cualquier otra forma de pintar imágenes
      "<picture",
      "<image",
      "srcset",
      'role="img"',
      "background-image",
      "url(",
      // ni CDN de Tailwind: el repo compila Tailwind v3 local
      "cdn.tailwindcss.com",
    ]) {
      expect(lower, prohibido).not.toContain(prohibido);
    }
    // Las dos fotografías del comparador y la creatividad de implantes son locales.
    expect(src.match(/<img\b/g) ?? [], "tres imágenes locales").toHaveLength(3);
    expect(src).toContain('src="/images/dentalara/historia-dentalara.png?v=20261025"');
    expect(src).toContain('src="/images/dentalara/historia-dentalara-2026.png?v=20261025"');
    expect(src).toContain('src="/images/dentalara/ads-implantes-leticia.png?v=20261025"');
    expect(src.match(/\.(png|jpe?g|webp|avif|gif|svg|ico)\b/gi) ?? [], "tres assets raster").toHaveLength(3);
    expect(src).toContain(">1982</figcaption>");
    expect(src).toContain(">2026</figcaption>");
    expect(src).toContain('type="range"');
    expect(src).toContain('value="70"');
    expect(src).not.toContain("/img/");
    // Ni un TODO pidiendo fotos de la clínica, ni los rótulos grises de antes.
    expect(src).not.toMatch(/todo\(codex\)[^\n]*foto/i);
    for (const rotulo of ["Foto de la clínica", "Foto del equipo", "Foto del tratamiento", "Mapa de la clínica"]) {
      expect(lower, rotulo).not.toContain(rotulo.toLowerCase());
    }
    // El único `position:fixed` es el botón flotante de WhatsApp.
    expect(src.match(/position:\s*fixed/g) ?? [], "solo el flotante es fixed").toHaveLength(1);
    expect(src).toMatch(/\.whatsapp-float\s*\{[^}]*position:\s*fixed/);

    // Los únicos recursos absolutos son la hoja de Google Fonts, el namespace
    // SVG de los iconos inline, el CTA de WhatsApp de la clínica y el embed
    // de Google Maps de la ubicación.
    const urls = [...src.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
    expect(urls.length, "la página pide fuentes").toBeGreaterThan(0);
    for (const url of urls) {
      expect(url, url).toMatch(
        /^(https:\/\/fonts\.gstatic\.com\/|https:\/\/fonts\.googleapis\.com\/|http:\/\/www\.w3\.org\/2000\/svg$|https:\/\/wa\.me\/\$\{config\.whatsapp\}\?text=\$\{whatsappMessage\}$|https:\/\/www\.google\.com\/maps)/,
      );
    }
  });

  it("la tarjeta de ubicación lleva el mapa real de la clínica (S7)", () => {
    const src = read(partial);
    expect(src).toContain("<iframe");
    expect(src).toMatch(/google\.com\/maps\?q=Dentalara\+Calle\+Posse\+32\+A\+Coru/);
    expect(src).toContain('title="Mapa: Clínica Dental Dentalara');
    expect(src).toContain('loading="lazy"');
    expect(src).toMatch(/Fácil aparcamiento en la zona/);
  });

  it("pide las fuentes del diseño en UNA sola petición (Plus Jakarta Sans + Playfair Display)", () => {
    const src = read(partial);
    expect(src.match(/fontsHref=/g) ?? [], "una sola hoja de fuentes").toHaveLength(1);
    expect(src.match(/fonts\.googleapis\.com/g) ?? [], "una sola petición a Google Fonts").toHaveLength(1);
    expect(src).toContain("family=Plus+Jakarta+Sans");
    expect(src).toContain("family=Playfair+Display");
    // El diseño usa la serif itálica en el titular del hero.
    expect(src).toMatch(/font-serif/);
    expect(src).toContain('"Plus Jakarta Sans"');
  });

  it("declara los tokens del diseño en tailwind.config.mjs", () => {
    const cfg = read("tailwind.config.mjs");
    const tokens: Record<string, string> = {
      terracotta: "#a8432b",
      "terracotta-dark": "#8f3621",
      "terracotta-light": "#fbf1ee",
      charcoal: "#1e2224",
      slate: "#4b5358",
      lino: "#fdfcf9",
      arena: "#f4f1eb",
      "arena-dark": "#e9e4d9",
      salvia: "#4e6b5d",
      "salvia-light": "#edf3f0",
    };
    for (const [nombre, hex] of Object.entries(tokens)) {
      expect(cfg.toLowerCase(), nombre).toMatch(new RegExp(`["']?${nombre}["']?:\\s*["']${hex}["']`));
    }
    // Las dos familias del diseño.
    expect(cfg).toContain("Plus Jakarta Sans");
    expect(cfg).toContain("Playfair Display");

    // La página usa esos tokens de Tailwind (no hex sueltos por las secciones).
    const src = read(partial);
    for (const clase of [
      "bg-brand-terracotta",
      "hover:bg-brand-terracotta-dark",
      "bg-brand-terracotta-light",
      "text-brand-charcoal",
      "text-brand-slate",
      "bg-brand-lino",
      "bg-brand-arena",
      "border-brand-arena-dark",
      "text-brand-salvia",
      "bg-brand-salvia-light",
      "font-serif",
    ]) {
      expect(src, clase).toContain(clase);
    }
  });

  it("los teléfonos de relleno del diseño son CTAs de WhatsApp de la clínica, nunca `tel:`", () => {
    const src = read(partial);
    for (const prohibido of ["981 00 00 00", "600 00 00 00", 'href="tel:', "Tel:", "api.whatsapp.com"]) {
      expect(src, prohibido).not.toContain(prohibido);
    }
    // El número vive en un solo sitio (getClinicConfig) y cada CTA lo interpola.
    expect(src).toContain("wa.me/${config.whatsapp}");
    expect(src).toContain("Hola, os he visto por instagram y me gustaria agendar una cita");
    expect(src).toContain("?text=${whatsappMessage}");
    expect(src.match(/wa\.me/g) ?? [], "una sola definición del CTA").toHaveLength(1);
    expect(src.match(/href=\{whatsappHref\}/g) ?? [], "contacto + flotante").toHaveLength(2);
    expect(getClinicConfig("dentalara").whatsapp).toBe("34613722037");
    // Sin etiqueta ni entradilla en el hero: el parcial ya no lee esos campos.
    expect(src).not.toContain("copy.heroEyebrow");
    expect(src).not.toContain("copy.heroSubtitle");
  });

  it("muestra un botón flotante de WhatsApp solo al hacer scroll", () => {
    const src = read(partial);
    // Reutiliza la única fuente del número (sin duplicar el literal wa.me).
    expect(src.match(/href=\{whatsappHref\}/g) ?? [], "contacto + flotante").toHaveLength(2);
    expect(src).toContain("whatsapp-float");
    expect(src).toContain('aria-label="Hablar por WhatsApp"');
    expect(src).toContain("<span>WhatsApp</span>");
    // Oculto por defecto (Tailwind) y visible con `.is-visible`.
    expect(src).toMatch(/class="whatsapp-float[^"]*opacity-0/);
    expect(src).toContain("is-visible");
    // Toggle por scroll más allá de 300px, con listener pasivo y sin librerías.
    expect(src).toMatch(/scrollY\s*>\s*300/);
    expect(src).toMatch(/classList\.toggle\(\s*"is-visible"/);
    expect(src).toMatch(/addEventListener\(\s*"scroll"/);
    expect(src).toMatch(/\{\s*passive:\s*true\s*\}/);
    // Estilos propios con los colores del diseño y respeto a reduced-motion.
    expect(src).toMatch(/\.whatsapp-float\.is-visible/);
    expect(src).toContain("whatsapp-float-pulse");
    expect(src).toMatch(/prefers-reduced-motion:\s*reduce/);
  });

  it("usa el NAP real de la clínica donde el diseño lo espera (sin email)", () => {
    const src = read(partial);
    expect(src).toContain("Calle Posse 32 Bajo");
    expect(src).toContain("15009 A Coruña");
    // La clínica no tiene email publicado: el contacto es por WhatsApp.
    expect(src).not.toContain("info@dentalara");
    expect(src).not.toContain("mailto:");
    // El número visible enlaza al WhatsApp de la clínica (una sola fuente).
    expect(src).toMatch(/\+34 613 72 20 37/);
    expect(src).toContain("WhatsApp:");
    // Fuera el registro sanitario de relleno del diseño y sus enlaces muertos.
    expect(src).not.toContain("C-15-XXXXXX");
    expect(src).not.toContain('href="#"');
  });

  it("conserva layout, píxel, prerender y consentimiento RGPD (PRESERVE)", () => {
    const src = read(partial);
    expect(src).toContain("export const prerender = false;");
    expect(src).toMatch(/<LandingLayout/);
    expect(src).toMatch(/pixelId=\{config\.pixelId\}/);
    expect(src).toMatch(/clinic=\{clinic\}/);
    expect(src).toContain('const clinic = import.meta.env.CLINIC ?? process.env.CLINIC ?? "goi";');
    expect(src).toMatch(/bleed/);
    // El consentimiento viaja implícito, sin checkbox, con texto RGPD propio.
    expect(src).toMatch(/consentMode: "notice"/);
    expect(src).toMatch(/customConsentNotice: true/);
    expect(src).toMatch(/consentText:/);
    expect(src).toMatch(/Enviando este formulario acepto la política de privacidad/);
    expect(src).toMatch(/RGPD/);
    expect(src).toMatch(/<FormLeadSanchez \{\.\.\.formProps\} instanceId="implantes-hero"/);
    expect(src).toMatch(/<FormLeadSanchez \{\.\.\.formProps\} instanceId="implantes-historia"/);
    expect(src).toMatch(/<FormLeadSanchez \{\.\.\.formProps\} instanceId="implantes-filosofia"/);
    expect(src.match(/<FormLeadSanchez \{\.\.\.formProps\}/g) ?? [], "tres formularios de implantes").toHaveLength(3);
  });

  it("no hereda la paleta ni las marcas de otras clínicas (S6)", () => {
    const src = read(partial);
    const lower = src.toLowerCase();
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
    // El copy visible (markup + estilos, sin el fallback de CLINIC del
    // frontmatter) no arrastra marcas ni ciudades de otras clínicas. Ojo:
    // `FormLeadSanchez` / `.sanchez-form` son el motor compartido, no una marca.
    const cuerpo = src.split(/^---$/m).slice(2).join("---");
    for (const marca of ["sánchez", "arranz", "burgos", "ciudad real", "clínica dental goi", "sanchezarranz"]) {
      expect(cuerpo.toLowerCase(), marca).not.toContain(marca);
    }
    // Y ningún dato de contacto ajeno.
    for (const dato of ["947 270 088", "34683265008", "34687559836", "Calle del Progreso", "/img/sanchez-arranz/"]) {
      expect(src, dato).not.toContain(dato);
    }
  });
});

describe("dentalara implantes · gracias (S3)", () => {
  const src = read("src/pages/gracias.astro");

  it("tiene rama propia con el diseño de la clínica y testid propio", () => {
    expect(src).toMatch(/isDentalara/);
    expect(src).toContain('data-testid="thanks-dentalara"');
    expect(src).not.toContain('data-testid="tkp-card-dentalara"');
    const start = src.indexOf('data-testid="thanks-dentalara"');
    // Corte exacto al final de la rama (antes de que empiece la de Sánchez):
    // cortar por testid incluiría la apertura de la sección de Sánchez.
    const end = src.indexOf(') : isSanchez ? (', start);
    expect(end).toBeGreaterThan(start);
    const branch = src.slice(start, end);
    // Copy del diseño de la clínica, no de la tarjeta vieja.
    expect(branch).toMatch(/Solo nos queda confirmar/);
    expect(branch).toMatch(/tu día y hora/);
    expect(branch).toMatch(/Solicitud recibida/);
    expect(branch).toMatch(/hasta 3 intentos/);
    expect(branch).toMatch(/A Coruña/);
    expect(branch).toMatch(/data-testid="thanks-dentalara"/);
    // La rama vieja (fondo navy / Fraunces / título de Sánchez) desapareció de dentalara.
    expect(branch).not.toMatch(/Tu valoración aún no ha sido reservada/);
    expect(branch).not.toMatch(/1f516f/);
    expect(branch).not.toMatch(/Fraunces/);
  });

  it("la rama de dentalara lleva su propio WhatsApp y ningún dato ajeno", () => {
    const start = src.indexOf('data-testid="thanks-dentalara"');
    expect(start).toBeGreaterThan(-1);
    // Corte exacto al final de la rama: no incluir la sección de Sánchez.
    const end = src.indexOf(') : isSanchez ? (', start);
    expect(end).toBeGreaterThan(start);
    const branch = src.slice(start, end);
    // CTA de WhatsApp propio declarado como constante (una sola fuente del número).
    expect(branch).toContain("WA_LINK_DENTALARA");
    expect(branch).toMatch(/Confirmar ahora por WhatsApp/);
    expect(src).toContain("He dejado mis datos y quiero asegurar mi cita");
    // Nunca números ni teléfonos de otra clínica.
    for (const forbidden of ["947 270 088", "34683265008", "34687559836", 'href="tel:']) {
      expect(branch.toLowerCase(), forbidden).not.toContain(forbidden.toLowerCase());
    }
    // Sin email: la clínica no lo tiene publicado; el contacto es por WhatsApp.
    expect(branch).not.toContain("info@dentalara");
    expect(branch).not.toContain("mailto:");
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
