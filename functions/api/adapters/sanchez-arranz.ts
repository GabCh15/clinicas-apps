import type { Env, LeadAdapter, LeadRow } from "./base";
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

/** Pestaña propia vuelta-cole (familia infantil: mismo header/valores que LEADS_JORNADA). */
export const SANCHEZ_TAB_VUELTA_COLE = "LEADS_VUELTA AL COLE";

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

export function getSanchezMock(tab: string): LeadRow[] {
  return sanchezMockStore.get(tab) ?? [];
}

export function clearSanchezMock(): void {
  sanchezMockStore.clear();
}

/** Row values in SANCHEZ_SHEET_HEADER order. */
export function leadRowToSanchezValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  // EDAD es lógica interna de routing: 7-o-mas no se persiste (ensuciaría
  // la columna EDAD); solo 6-o-menos se guarda (caso que filtra). El payload
  // y row.edad siguen intactos para redirect/validación.
  const edadCell = row.edad === "7-o-mas" ? "" : (row.edad ?? "");
  return [fechaISO, row.nombre, row.telefono, row.email ?? "", row.hijo ?? "", edadCell];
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

function serviceAccountFrom(env: Env): { clientEmail: string; privateKey: string } {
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
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 registra en el mock por tab,
    // nunca toca Google. Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") {
      const tab = env.SHEET_TAB_SANCHEZ_ARRANZ || resolveSanchezTab(row);
      const store = sanchezMockStore.get(tab) ?? [];
      store.push(structuredClone(row));
      sanchezMockStore.set(tab, store);
      return undefined;
    }
    const sheetId = env.SHEET_ID_SANCHEZ_ARRANZ;
    if (!sheetId) throw new Error("missing SHEET_ID_SANCHEZ_ARRANZ");
    const sa = serviceAccountFrom(env);
    const tab = env.SHEET_TAB_SANCHEZ_ARRANZ || resolveSanchezTab(row);
    const useImplantes = tab === SANCHEZ_TAB_IMPLANTES;
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: useImplantes ? [...SANCHEZ_IMPLANTES_HEADER] : [...SANCHEZ_SHEET_HEADER],
      row: useImplantes ? leadRowToImplantesValues(row) : leadRowToSanchezValues(row),
    });
    return undefined;
  },
};
