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

export const SANCHEZ_ARRANZ_SHEET_ID_DEFAULT = "1ed8OE99TxnyLEQvlZCS_2f344UvcYBUgJkrS01vVLxU";

/** Exact column order of the LEADS_JORNADA sheet tab (sanchez-arranz). */
export const SANCHEZ_SHEET_HEADER = ["FECHA", "NOMBRE", "MÓVIL", "EMAIL", "HIJO", "EDAD"];

export const SANCHEZ_SHEET_TAB_DEFAULT = "LEADS_JORNADA";

/**
 * Marcador estable de columnas ausentes: la fila 1 viva manda y lo que no
 * declara no se escribe, pero el alta sigue y queda la lista en el log. Nunca
 * se aborta un lead por una columna renombrada.
 */
export const SANCHEZ_ARRANZ_LEADS_COLUMN_WARN_KEY = "sanchez_arranz_leads_columnas_faltantes";

/** Tab por familia: implantes (lote) vs infantil (jornada). Nombre REAL del Sheet (espacio, sin guion bajo). */
export const SANCHEZ_TAB_IMPLANTES = "LEADS IMPLANTES";
export const SANCHEZ_TAB_INFANTIL = "LEADS_JORNADA";

/** Pestaña propia vuelta-cole: header real del Sheet (5 columnas, sin HIJO ni EDAD). */
export const SANCHEZ_TAB_VUELTA_COLE = "LEADS_VUELTA AL COLE";

/** Pestaña propia estetica: separa el lead de la LP /estetica de vuelta-cole. */
export const SANCHEZ_TAB_ESTETICA = "LEADS_ESTETICA";

/**
 * Columnas de identidad que la app escribe en `LEADS_ESTETICA`: SIEMPRE A..F.
 *
 * Ojo: la fila 1 viva del tab tiene 24 columnas (A..F de identidad y de G a X
 * el bloque de trabajo de la clínica: intentos, cita, agendado/acudió/compró,
 * observaciones, presupuesto/aceptado/facturación, estado, actualización
 * semanal y motivo). Esta constante declara solo el prefijo que la app posee,
 * igual que implantes: el bloque de la clínica no se lee, no se escribe y no
 * se reordena. Como la fila 1 puede tener otro tecleo (o perder las celdas de
 * identidad), el tab estetica se escribe con `missingColumnPolicy:
 * "declared-position"`: los 6 valores caen en A..F por posición declarada y la
 * fila 1 del cliente nunca se reescribe con un PUT.
 */
export const SANCHEZ_ESTETICA_HEADER = [
  "FECHA ENTRADA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
  "CONSULTA",
  "SLUG",
];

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

/**
 * Familia implantes → LEADS IMPLANTES; vuelta-cole → LEADS_VUELTA AL COLE;
 * estetica → LEADS_ESTETICA; resto (infantil/sin slug) → LEADS_JORNADA.
 */
export function resolveSanchezTab(row: { slug?: string }): string {
  if (row.slug === "vuelta-cole") {
    return SANCHEZ_TAB_VUELTA_COLE;
  }
  if (row.slug === "estetica") {
    return SANCHEZ_TAB_ESTETICA;
  }
  if (row.slug && (IMPLANTES_SLUGS as readonly string[]).includes(row.slug)) {
    return SANCHEZ_TAB_IMPLANTES;
  }
  return SANCHEZ_TAB_INFANTIL;
}

/** Pestaña edad temprana: leads de 6-o-menos (todos los slugs sanchez). */
export const SANCHEZ_TAB_EDAD_TEMPRANA = "DATA - LEADS_EDAD_TEMPRANA";

/** Exact column order of the LEADS_EDAD_TEMPRANA sheet tab (13 columnas: ID primera). */
export const SANCHEZ_EDAD_TEMPRANA_HEADER = [
  "ID",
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

/**
 * ID estable de fila temprana: UUID pelado (col A). Patrón calcado de
 * Dentalara reclutamiento (lead_id opaco paso 1 → paso 2): el redirect de
 * peques lo lleva en ?id= y el endpoint de cumple lo busca exacto en col A.
 */
export function newEdadTempranaId(): string {
  return crypto.randomUUID();
}

/** Row values in SANCHEZ_EDAD_TEMPRANA_HEADER order (FECHA NACIMIENTO "" al crear). */
export function leadRowToEdadTempranaValues(
  row: LeadRow,
  fechaISO = new Date().toISOString(),
  id = newEdadTempranaId(),
): string[] {
  const utms = row.utms ?? {};
  return [
    id,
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

/**
 * App-owned identity PREFIX of the real `LEADS IMPLANTES` tab (live row 1,
 * 2026-10-18), verbatim and in live order. The app writes only this prefix
 * and never adds columns: from F (the clinic's working block) onward it does
 * not read, write or reorder anything. `documento` and `slug` stay only in
 * the raw `LEADS` row, never here.
 */
export const SANCHEZ_IMPLANTES_HEADER = [
  "FECHA ENTRADA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "MÓVIL",
  "EMAIL",
];

/**
 * Row values in SANCHEZ_IMPLANTES_HEADER order (5 columns). Motivo de consulta
 * = `consulta` (lp-a1..a4) or, failing that, the older `situacion`; one column.
 */
export function leadRowToImplantesValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [fechaISO, row.consulta || row.situacion || "", row.nombre, row.telefono, row.email ?? ""];
}

/**
 * Mock en memoria keyed por tab (dev/test con SHEETS_MOCK=1).
 * Replica la separación por familias sin tocar Google.
 */
const sanchezMockStore = new Map<string, LeadRow[]>();

/**
 * Mock de FECHA NACIMIENTO por ID (dev/test con SHEETS_MOCK=1):
 * el endpoint de cumple guarda aquí la fecha contra el ID estable (col A).
 */
const sanchezMockNacimiento = new Map<string, string>();

export function getSanchezMock(tab: string): LeadRow[] {
  return sanchezMockStore.get(tab) ?? [];
}

export function getSanchezMockNacimiento(id: string): string | undefined {
  return sanchezMockNacimiento.get(id);
}

export function setSanchezMockNacimiento(id: string, fecha: string): void {
  sanchezMockNacimiento.set(id, fecha);
}

/** ¿Existe una fila mock con ese ID en el tab temprano? (endpoint de cumple). */
export function hasSanchezMockId(id: string): boolean {
  return (sanchezMockStore.get(SANCHEZ_TAB_EDAD_TEMPRANA) ?? []).some((r) => r.lead_id === id);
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

/** Row values in SANCHEZ_ESTETICA_HEADER order (consulta + slug para atribución). */
export function leadRowToEsteticaValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  return [fechaISO, row.nombre, row.telefono, row.email ?? "", row.consulta ?? "", row.slug ?? ""];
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
    // slugs sanchez (jornada y vuelta-cole). El ID se genera UNA sola vez
    // aquí y viaja en PersistResult.id: el redirect de peques lo lleva en
    // ?id= para que el mini-form de cumple actualice esa misma fila
    // (columna H, FECHA NACIMIENTO). El override SHEET_TAB_SANCHEZ_ARRANZ
    // no aplica aquí: siempre el tab temprano (igual que LEADS bruta
    // siempre es literal "LEADS").
    if (row.edad === "6-o-menos") {
      const fechaISO = new Date().toISOString();
      const id = newEdadTempranaId();
      if (env.SHEETS_MOCK === "1") {
        const store = sanchezMockStore.get(SANCHEZ_TAB_EDAD_TEMPRANA) ?? [];
        const stored = structuredClone(row);
        stored.lead_id = id;
        store.push(stored);
        sanchezMockStore.set(SANCHEZ_TAB_EDAD_TEMPRANA, store);
        return { mocked: true, id };
      }
      const sheetId = SANCHEZ_ARRANZ_SHEET_ID_DEFAULT;
      const sa = serviceAccountFrom(env);
      const fetchFn = resolveSheetsFetch();
      const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
      const accessToken = await requestAccessToken(fetchFn, jwt);
      await ensureHeaderAndAppend({
        fetchFn,
        accessToken,
        sheetId,
        tab: SANCHEZ_TAB_EDAD_TEMPRANA,
        header: [...SANCHEZ_EDAD_TEMPRANA_HEADER],
        row: leadRowToEdadTempranaValues(row, fechaISO, id),
        missingColumnsLogKey: SANCHEZ_ARRANZ_LEADS_COLUMN_WARN_KEY,
      });
      return { id };
    }
    // Explicit local/dev stub: SHEETS_MOCK=1 registra en el mock por tab,
    // nunca toca Google. Production Pages projects MUST NOT set this variable.
    // Dual-write también en mock: familia + bruta en LEADS.
    if (env.SHEETS_MOCK === "1") {
      const tab = resolveSanchezTab(row);
      const store = sanchezMockStore.get(tab) ?? [];
      store.push(structuredClone(row));
      sanchezMockStore.set(tab, store);
      const rawStore = sanchezMockStore.get(SANCHEZ_RAW_TAB) ?? [];
      rawStore.push(structuredClone(row));
      sanchezMockStore.set(SANCHEZ_RAW_TAB, rawStore);
      return undefined;
    }
    const sheetId = SANCHEZ_ARRANZ_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = resolveSanchezTab(row);
    const useImplantes = tab === SANCHEZ_TAB_IMPLANTES;
    const useVueltaCole = tab === SANCHEZ_TAB_VUELTA_COLE;
    const useEstetica = tab === SANCHEZ_TAB_ESTETICA;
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
          : useEstetica
            ? [...SANCHEZ_ESTETICA_HEADER]
            : [...SANCHEZ_SHEET_HEADER],
      row: useImplantes
        ? leadRowToImplantesValues(row, fechaISO)
        : useVueltaCole
          ? leadRowToVueltaColeValues(row, fechaISO)
          : useEstetica
            ? leadRowToEsteticaValues(row, fechaISO)
            : leadRowToSanchezValues(row, fechaISO),
      // Estética: la identidad (A..F) no puede depender del tecleo de la fila 1
      // ni provocar un PUT en la hoja del cliente. El resto de familias
      // conserva el default (append al final + extensión del header).
      missingColumnPolicy: useEstetica ? "declared-position" : "extend-header",
      // El formato del cliente (checkboxes/validaciones en muchas filas)
      // empuja el append de tab entero al fondo: acotar a A:F (ver sheets.ts).
      scopeAppendToDeclaredWidth: useEstetica,
      // Columna ausente = aviso, nunca alta perdida.
      missingColumnsLogKey: SANCHEZ_ARRANZ_LEADS_COLUMN_WARN_KEY,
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
      missingColumnsLogKey: SANCHEZ_ARRANZ_LEADS_COLUMN_WARN_KEY,
    });
    return undefined;
  },
};
