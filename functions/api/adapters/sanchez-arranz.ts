import type { Env, LeadAdapter, LeadRow, PersistResult } from "./base";
import {
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  type FetchLike,
} from "./sheets";

/** Exact column order of the LEADS_JORNADA sheet tab (sanchez-arranz). */
export const SANCHEZ_SHEET_HEADER = ["FECHA", "NOMBRE", "MÓVIL", "EMAIL", "HIJO", "EDAD"];

export const SANCHEZ_SHEET_TAB_DEFAULT = "LEADS_JORNADA";

/** Tab por familia: implantes (lote) vs infantil (jornada). */
export const SANCHEZ_TAB_IMPLANTES = "LEADS_IMPLANTES";
export const SANCHEZ_TAB_INFANTIL = "LEADS_JORNADA";

/** Pestaña propia vuelta-cole: header real del Sheet (5 columnas, sin HIJO ni EDAD). */
export const SANCHEZ_TAB_VUELTA_COLE = "LEADS_VUELTA AL COLE";

/** Exact column order of the LEADS_VUELTA AL COLE sheet tab (real Sheet header). */
export const SANCHEZ_VUELTA_COLE_HEADER = ["FECHA ENTRADA", "años", "NOMBRE", "MÓVIL", "EMAIL"];

// Slugs cortos (compat) + completos WP (lote PR2: las LP viven en sus paths WP).
const IMPLANTES_SLUGS = [
  "implantes",
  "lp-a1",
  "lp-a2",
  "lp-a3",
  "lp-a4",
  "lp-a1-no-esperes-a-que-empeore",
  "lp-a2-vuelve-a-sonreir",
  "lp-a3-solucion-rapida",
  "lp-a4-especialista-que-acompana",
] as const;

/** Familia implantes → LEADS_IMPLANTES; vuelta-cole → LEADS_VUELTA AL COLE; resto (infantil/sin slug) → LEADS_JORNADA. */
export function resolveSanchezTab(row: { slug?: string }): string {
  if (row.slug === "vuelta-cole") {
    return SANCHEZ_TAB_VUELTA_COLE;
  }
  if (row.slug && (IMPLANTES_SLUGS as readonly string[]).includes(row.slug)) {
    return SANCHEZ_TAB_IMPLANTES;
  }
  return SANCHEZ_TAB_INFANTIL;
}

/** Pestaña edad temprana: leads de 6-o-menos (todos los slugs sanchez). */
export const SANCHEZ_TAB_EDAD_TEMPRANA = "LEADS_EDAD_TEMPRANA";

/** Exact column order of the LEADS_EDAD_TEMPRANA sheet tab (12 columnas fijas). */
export const SANCHEZ_EDAD_TEMPRANA_HEADER = [
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "SLUG",
  "CONSULTA",
  "FECHA NACIMIENTO",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/** Row values in SANCHEZ_EDAD_TEMPRANA_HEADER order (FECHA NACIMIENTO "" al crear). */
export function leadRowToEdadTempranaValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  const utms = row.utms ?? {};
  return [
    fechaISO,
    row.nombre,
    row.telefono,
    row.email ?? "",
    row.slug ?? "",
    row.consulta ?? "",
    "",
    utms["utm_source"] ?? "",
    utms["utm_medium"] ?? "",
    utms["utm_campaign"] ?? "",
    utms["utm_content"] ?? "",
    utms["utm_term"] ?? "",
  ];
}

/** Pestaña bruta: todas las familias duplican aquí la fila sin transformar. Siempre literal "LEADS". */
export const SANCHEZ_RAW_TAB = "LEADS";

/** Exact column order of the LEADS raw tab (12 columnas del Sheet real). */
export const SANCHEZ_RAW_HEADER = [
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "SLUG",
  "CONSULTA",
  "DOCUMENTO",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/** Row values in SANCHEZ_RAW_HEADER order. */
export function leadRowToRawValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  const utms = row.utms ?? {};
  return [
    fechaISO,
    row.nombre,
    row.telefono,
    row.email ?? "",
    row.slug ?? "",
    row.consulta ?? "",
    row.documento ?? "",
    utms["utm_source"] ?? "",
    utms["utm_medium"] ?? "",
    utms["utm_campaign"] ?? "",
    utms["utm_content"] ?? "",
    utms["utm_term"] ?? "",
  ];
}

/** Exact column order of the LEADS_IMPLANTES sheet tab (sanchez-arranz lote). */
export const SANCHEZ_IMPLANTES_HEADER = [
  "FECHA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CONSULTA",
  "SITUACION",
  "DOCUMENTO",
  "SLUG",
];

/** Row values in SANCHEZ_IMPLANTES_HEADER order. */
export function leadRowToImplantesValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [
    fechaISO,
    row.nombre,
    row.telefono,
    row.email ?? "",
    row.consulta ?? "",
    row.situacion ?? "",
    row.documento ?? "",
    row.slug ?? "",
  ];
}

/**
 * Mock en memoria keyed por tab (dev/test con SHEETS_MOCK=1).
 * Replica la separación por familias sin tocar Google.
 */
const sanchezMockStore = new Map<string, LeadRow[]>();

/**
 * Mock de FECHA NACIMIENTO por rango (dev/test con SHEETS_MOCK=1):
 * el endpoint de cumple guarda aquí la fecha contra el rango del append.
 */
const sanchezMockNacimiento = new Map<string, string>();

export function getSanchezMock(tab: string): LeadRow[] {
  return sanchezMockStore.get(tab) ?? [];
}

export function getSanchezMockNacimiento(range: string): string | undefined {
  return sanchezMockNacimiento.get(range);
}

export function setSanchezMockNacimiento(range: string, fecha: string): void {
  sanchezMockNacimiento.set(range, fecha);
}

export function clearSanchezMock(): void {
  sanchezMockStore.clear();
  sanchezMockNacimiento.clear();
}

/** Row values in SANCHEZ_SHEET_HEADER order. */
export function leadRowToSanchezValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  // EDAD es lógica interna de routing: NUNCA se persiste en LEADS_JORNADA
  // (ni 7-o-mas ni 6-o-menos). Los leads de 6-o-menos van a su propio tab
  // LEADS_EDAD_TEMPRANA (persistLead, rama edad temprana). El payload y
  // row.edad siguen intactos para redirect/validación.
  return [fechaISO, row.nombre, row.telefono, row.email ?? "", row.hijo ?? "", ""];
}

/** Row values in SANCHEZ_VUELTA_COLE_HEADER order (columna "años" siempre ""). */
export function leadRowToVueltaColeValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [fechaISO, "", row.nombre, row.telefono, row.email ?? ""];
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export function setSanchezFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetSanchezFetch(): void {
  resetSheetsFetch();
}

interface ServiceAccount {
  client_email?: unknown;
  private_key?: unknown;
}

export function serviceAccountFrom(env: Env): { clientEmail: string; privateKey: string } {
  const raw = env.GOOGLE_SA_JSON;
  if (!raw) throw new Error("missing GOOGLE_SA_JSON");
  let parsed: ServiceAccount;
  try {
    parsed = JSON.parse(raw) as ServiceAccount;
  } catch {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  // SA keys stored in env often carry literal "\n" sequences — normalize to PEM newlines.
  return { clientEmail: parsed.client_email, privateKey: parsed.private_key.replace(/\\n/g, "\n") };
}

export const sanchezArranzAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void | PersistResult> {
    // Regla de negocio: los peques (6-o-menos) van SOLO al tab temprano
    // LEADS_EDAD_TEMPRANA (ni familia ni LEADS bruta). Aplica a todos los
    // slugs sanchez (jornada y vuelta-cole). Retorna el rango del append
    // como identidad de fila: el redirect de peques lo lleva en ?r= para
    // que el mini-form de cumple actualice esa misma fila (columna G).
    // El override SHEET_TAB_SANCHEZ_ARRANZ no aplica aquí: siempre el tab
    // temprano (igual que LEADS bruta siempre es literal "LEADS").
    if (row.edad === "6-o-menos") {
      const fechaISO = new Date().toISOString();
      if (env.SHEETS_MOCK === "1") {
        const store = sanchezMockStore.get(SANCHEZ_TAB_EDAD_TEMPRANA) ?? [];
        store.push(structuredClone(row));
        sanchezMockStore.set(SANCHEZ_TAB_EDAD_TEMPRANA, store);
        // Fila 1 = header: la primera fila de datos es la 2.
        const n = store.length + 1;
        return { mocked: true, range: `${SANCHEZ_TAB_EDAD_TEMPRANA}!A${n}:L${n}` };
      }
      const sheetId = env.SHEET_ID_SANCHEZ_ARRANZ;
      if (!sheetId) throw new Error("missing SHEET_ID_SANCHEZ_ARRANZ");
      const sa = serviceAccountFrom(env);
      const fetchFn = resolveSheetsFetch();
      const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
      const accessToken = await requestAccessToken(fetchFn, jwt);
      const updatedRange = await ensureHeaderAndAppend({
        fetchFn,
        accessToken,
        sheetId,
        tab: SANCHEZ_TAB_EDAD_TEMPRANA,
        header: [...SANCHEZ_EDAD_TEMPRANA_HEADER],
        row: leadRowToEdadTempranaValues(row, fechaISO),
      });
      return { range: updatedRange };
    }
    // Explicit local/dev stub: SHEETS_MOCK=1 registra en el mock por tab,
    // nunca toca Google. Production Pages projects MUST NOT set this variable.
    // Dual-write también en mock: familia + bruta en LEADS.
    if (env.SHEETS_MOCK === "1") {
      const tab = env.SHEET_TAB_SANCHEZ_ARRANZ || resolveSanchezTab(row);
      const store = sanchezMockStore.get(tab) ?? [];
      store.push(structuredClone(row));
      sanchezMockStore.set(tab, store);
      const rawStore = sanchezMockStore.get(SANCHEZ_RAW_TAB) ?? [];
      rawStore.push(structuredClone(row));
      sanchezMockStore.set(SANCHEZ_RAW_TAB, rawStore);
      return undefined;
    }
    const sheetId = env.SHEET_ID_SANCHEZ_ARRANZ;
    if (!sheetId) throw new Error("missing SHEET_ID_SANCHEZ_ARRANZ");
    const sa = serviceAccountFrom(env);
    const tab = env.SHEET_TAB_SANCHEZ_ARRANZ || resolveSanchezTab(row);
    const useImplantes = tab === SANCHEZ_TAB_IMPLANTES;
    const useVueltaCole = tab === SANCHEZ_TAB_VUELTA_COLE;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    // Misma fecha ISO en ambas filas (familia + bruta).
    const fechaISO = new Date().toISOString();
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: useImplantes
        ? [...SANCHEZ_IMPLANTES_HEADER]
        : useVueltaCole
          ? [...SANCHEZ_VUELTA_COLE_HEADER]
          : [...SANCHEZ_SHEET_HEADER],
      row: useImplantes
        ? leadRowToImplantesValues(row, fechaISO)
        : useVueltaCole
          ? leadRowToVueltaColeValues(row, fechaISO)
          : leadRowToSanchezValues(row, fechaISO),
    });
    // Fila bruta en LEADS (header ya existe en el Sheet: ensureHeaderAndAppend
    // solo lo escribe si el tab está vacío, nunca lo fuerza). El override
    // SHEET_TAB_SANCHEZ_ARRANZ no aplica aquí: siempre literal "LEADS".
    // Si falla, el error se propaga igual que la familia.
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab: SANCHEZ_RAW_TAB,
      header: [...SANCHEZ_RAW_HEADER],
      row: leadRowToRawValues(row, fechaISO),
    });
    return undefined;
  },
};
