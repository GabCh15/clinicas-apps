import type { Env, LeadAdapter, LeadRow } from "./base";
import { campaignLabel } from "../_lib/campanas";
import { formatKpCampaignDate } from "./kp-dental";
import { requiredIngestaHeader } from "../_lib/sheetContract";
import { clinicSheet } from "../_lib/sheetContract";
import {
  a1Tab,
  appendValuesRow,
  columnNameKey,
  createServiceAccountJwt,
  ensureHeaderAndAppend,
  findRowIndexById,
  getTabHeaderRow,
  requestAccessToken,
  resolveSheetsFetch,
  resetSheetsFetch,
  setSheetsFetch,
  toColLetters,
  updateRangeValues,
  type FetchLike,
} from "./sheets";

function sheetIdFor(clinic: string, env: Env): string | undefined {
  return env[`SHEET_ID_${clinic.toUpperCase()}`];
}

/** Max length for the UTM_CAMPAIGN column (utm_campaign, sanitized). */
export const GOI_CAMPAIGN_MAX_LENGTH = 120;

/**
 * Resolves the UTM_CAMPAIGN cell from a lead row. Pure: never throws, never
 * blocks the lead — absent/invalid utm_campaign resolves to "".
 */
export function resolveGoiCampaign(row: LeadRow): string {
  const raw = row.utms?.["utm_campaign"];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, GOI_CAMPAIGN_MAX_LENGTH);
}

const FNV_OFFSET_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

/** FNV-1a 64-bit → 16 lowercase hex chars. Sync, dependency-free, deterministic. */
function fnv1a64Hex(input: string): string {
  let hash = FNV_OFFSET_64;
  for (const ch of input) {
    hash ^= BigInt(ch.codePointAt(0) ?? 0);
    hash = (hash * FNV_PRIME_64) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * ID de la fila GOI (columna ID = AA).
 *
 * Regla: no hay un generador genérico de lead-id en el repo (dentalara y
 * sanchez usan `crypto.randomUUID`, acoplado a su flujo de 2 pasos), así que
 * en vez de dejar la columna vacía se deriva una huella **estable y
 * determinista** de la fila: `goi-` + 16 hex de FNV-1a 64 sobre el NUL-join de
 * (telefono, email, nombre, horario, slug, hijo) con la etiqueta de versión
 * `goi-lead-v1`. Mismo contenido ⇒ mismo ID (dedup de reintentos); contactos
 * distintos ⇒ IDs distintos. No depende de la fecha ni del aleatorio. El ID es
 * opaco: el hash nunca expone la PII en claro, pero SÍ es un hash sin sal de
 * datos de contacto (no usar como identificador de seguridad).
 *
 * Si la fila ya trae un `lead_id` explícito (mecanismo existente del repo) se
 * respeta tal cual (trim).
 */
export function resolveGoiLeadId(row: LeadRow): string {
  const explicit = (row.lead_id ?? "").trim();
  if (explicit) return explicit;
  const canonical = [
    "goi-lead-v1",
    row.telefono ?? "",
    row.email ?? "",
    row.nombre ?? "",
    row.horario ?? "",
    row.slug ?? "",
    row.hijo ?? "",
  ].join("\u0000");
  return `goi-${fnv1a64Hex(canonical)}`;
}

/**
 * Cabecera EXACTA de LEADS_IMPLANTES (fila 1 viva medida 2026-10-15,
 * columnas A..AC, 29 columnas) + `UTM_CAMPAIGN` declarada al final (AD).
 *
 * Texto y orden literales del Sheet: NO renombrar ni reordenar columnas vivas
 * y NO eliminar el 4º `INTENTO DE CONTACTO #4`. `ensureHeaderAndAppend` alinea
 * por NOMBRE contra la fila 1 real, así que declarar el vocabulario completo
 * hace que ID (AA), UTM_SOURCE (AB), UTM_MEDIUM (AC) y UTM_CAMPAIGN (AD) caigan
 * en su columna sin resolver posiciones por el valor.
 *
 * Nota: `NOMBRE Y EDAD DEL NIÑO` NO está en el header vivo de IMPLANTES (solo
 * en LEADS NIÑOS); las filas históricas que la traen quedan con `""` al no
 * existir el nombre en el vocabulario declarado.
 */
export const GOI_SHEET_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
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
  "MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE",
  "ID",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
];

export const GOI_SHEET_ID_DEFAULT = "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q";

export const GOI_SHEET_TAB_DEFAULT = "LEADS_IMPLANTES";

/**
 * Fórmula de la columna ENLACE WHATSAPP. Vive en el código y no en la hoja
 * porque el append escribe las 30 celdas con USER_ENTERED: una fórmula
 * prefijada a mano se borra con el lead siguiente. El mensaje sale de
 * CONFIGURACION!B1 para que la clínica lo edite sin tocar código, e
 * INDIRECT("D" & ROW()) resuelve el teléfono de la fila destino, que no se
 * conoce antes del append. `D` es TELEFONO en todas las pestañas que escribe
 * la app.
 */
export const WHATSAPP_LINK_FORMULA =
  '=HYPERLINK("https://api.whatsapp.com/send?phone=" & INDIRECT("D" & ROW()) & "&text=" & ENCODEURL(CONFIGURACION!$B$1) & "&app_absent=1"; "ENLACE WHATSAPP")';

/**
 * Campaign tabs of the landings that own their queue. The clinic works ONE TAB
 * PER CAMPAIGN TYPE (`LEADS_IMPLANTES`, `LEADS NIÑOS`, `LEADS_VUELTA AL COLE`),
 * so these two are created with the exact same 30-column header.
 */
export const GOI_SHEET_TAB_ESTETICA = "LEADS_ESTETICA";
export const GOI_SHEET_TAB_ALINEADORES = "LEADS_ALINEADORES";

/**
 * Campaign tab of a lead, by landing slug.
 *
 * Only the slugs declared here move; every other slug (`implantes`, `peques`,
 * a future landing, a missing slug, a prototype key such as `constructor`)
 * keeps today's behaviour, `SHEET_TAB_GOI` then `LEADS_IMPLANTES`, so an
 * unexpected slug NEVER drops a lead. The tab comes from the code constants:
 * no environment variable can redirect it.
 */
export function resolveGoiTab(slug: string | undefined): string {
  switch ((slug ?? "").trim().toLowerCase()) {
    // Alineadores es una campaña más de estética para la clínica, así que sus
    // leads comparten el tab con /estetica: una sola cola de trabajo. Comparte
    // el tab destino, no los overrides: cada slug conserva el suyo.
    case "estetica":
      return GOI_SHEET_TAB_ESTETICA;
    case "alineadores":
    case "navidad":
      return GOI_SHEET_TAB_ESTETICA;
    default:
      return GOI_SHEET_TAB_DEFAULT;
  }
}

/**
 * Row values en orden GOI_SHEET_HEADER (30 celdas A..AD).
 *
 * Solo rellenamos las columnas que la app posee: contacto/horario, `ID` y la
 * atribución (`UTM_SOURCE`/`UTM_MEDIUM`/`UTM_CAMPAIGN`). El resto (intentos,
 * recordatorios, ACUDIÓ/COMPRÓ, OBSERVACIONES, PRESUPUESTO/ACEPTADO/
 * FACTURACIÓN, ESTADO y notas) son de la clínica y van en `""` para que
 * `ensureHeaderAndAppend` las deje vacías. La campaña nunca bloquea: `""` si
 * falta. El ID nunca queda vacío: ver `resolveGoiLeadId`.
 */
export function leadRowToAppendValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {  // /peques sustituye el selector de horario por "nombre y edad del peque".
  // La hoja viva de GOI comparte la columna B para horario/motivo, así que
  // guardamos ahí el dato infantil sin alterar la cabecera ni las columnas
  // operativas propiedad de la clínica.
  const horarioOMotivo = row.slug === "peques" ? row.hijo ?? "" : row.horario ?? "";
  return [
    fechaISO,
    horarioOMotivo,
    row.nombre,
    row.telefono,
    row.email ?? "",
    "", // INTENTO DE CONTACTO #1
    "", // INTENTO DE CONTACTO #2
    "", // INTENTO DE CONTACTO #3
    "", // INTENTO DE CONTACTO #4
    // El enlace de WhatsApp lo escribe la app, no la clínica: el append usa
    // USER_ENTERED y escribe las 30 celdas, así que una fórmula prefijada a
    // mano se borraría con el lead siguiente. INDIRECT + ROW evita depender
    // del número de fila, que no se conoce antes del append. D es TELEFONO en
    // todas las pestañas que escribe la app, y el mensaje vive en
    // CONFIGURACION!B1 para que la clínica lo edite sin tocar código.
    WHATSAPP_LINK_FORMULA, // ENLACE WHATSAPP
    "", // ENVIO WHATSAPP
    "", // FECHA CITA
    "", // ¿AGENDADO?
    "", // RECORDATORIO DE ASISTENCIA 24H
    "", // RECORDATORIO DE ASISTENCIA 3H
    "", // ¿ACUDIÓ?
    "", // ¿COMPRÓ?
    "", // ¿COMPRÓ MÁS?
    "", // OBSERVACIONES
    "", // PRESUPUESTO (€)
    "", // ACEPTADO (€)
    "", // FACTURACIÓN (€)
    "", // ESTADO
    "", // OBSERVACIONES POST PRESUPUESTO
    "", // ACTUALIZACIÓN SEMANAL
    "", // MOTIVO DE ACTUALIZACIÓN - ESTADO DEL CLIENTE
    resolveGoiLeadId(row), // ID (AA)
    row.utms?.["utm_source"] ?? "", // UTM_SOURCE (AB)
    row.utms?.["utm_medium"] ?? "", // UTM_MEDIUM (AC)
    resolveGoiCampaign(row), // UTM_CAMPAIGN (AD)
  ];
}

/* --------------------------------------------------------------------------
 * Ingesta consolidada `LEADS` (dual-write).
 *
 * La pestaña la declara el contrato (`CLINIC_SHEETS` → `ingestaTab`) y la
 * materializa `sheetAdmin` (`declaredTabs` → `buildCreateTabRequest`). Aquí
 * solo se escribe, con la misma forma que el raw de dentalara: ID primera,
 * append acotado y dedup por ID (reintentos).
 * ------------------------------------------------------------------------ */

/** Nombre de la ingesta: SIEMPRE el declarado en el contrato, nunca un literal local. */
export function goiIngestaTab(): string {
  const declared = clinicSheet("goi")?.ingestaTab;
  if (!declared) throw new Error("goi_ingesta_tab_not_declared");
  return declared;
}

/**
 * Cabecera de la ingesta: la base canónica, 11 columnas (ID primero).
 *
 * Sin campos de landing: `LEADS` es la cola técnica compartida por las ocho
 * clínicas, y el motivo o el niño son la vista de trabajo de la clínica, que vive
 * en su pestaña de campaña. Meterlos aquí rompía la escritura en cuanto la
 * pestaña real no los tenía (`sheets_header_mismatch`).
 */
export function goiIngestaHeader(): string[] {
  if (!clinicSheet("goi")) throw new Error("goi_contract_missing");
  return requiredIngestaHeader();
}

/**
 * Forma CRUDA de la fila de ingesta, derivada de la cabecera del contrato con
 * el ID en primera posición (misma forma que `DENTALARA_RAW_HEADER`). Las
 * columnas físicas las decide la fila 1 viva: la fila se alinea por NOMBRE.
 */
export function goiIngestaRawHeader(): string[] {
  const header = goiIngestaHeader();
  return ["ID", ...header.filter((name) => name !== "ID")];
}

/**
 * Valores en orden `goiIngestaRawHeader()` (ID primero).
 *
 * Es la fila que hace distinguibles las landings: `SLUG` + los cinco UTMs y el
 * motivo/niño de la landing, en vez de una fila indistinguible de implantes.
 * `CATEGORIA` queda vacía: ninguna landing GOI declara categoría, así que la
 * app no se inventa una taxonomía para esa columna. `CAMPAÑA` (última) lleva el
 * nombre legible del id de `UTM_CAMPAIGN`, resuelto por `_lib/campanas.ts`.
 */
export function leadRowToGoiIngestaValues(row: LeadRow, fechaISO = new Date().toISOString()): string[] {
  const utms = row.utms ?? {};
  const campaign = resolveGoiCampaign(row);
  const cell: Record<string, string> = {
    ID: resolveGoiLeadId(row),
    "FECHA ENTRADA": fechaISO,
    NOMBRE: row.nombre,
    "MÓVIL": row.telefono,
    EMAIL: row.email ?? "",
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: campaign,
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
    "CAMPAÑA": campaignLabel(campaign),
  };
  return goiIngestaRawHeader().map((name) => cell[name] ?? "");
}

/**
 * Marcador estable de columnas ausentes en las pestañas de GOI.
 *
 * Regla de la casa: perder el dato de una columna es malo, perder el alta es
 * peor. La pestaña de campaña se escribe igual con lo que la hoja declare; las
 * dos pestañas secundarias (la ingesta `LEADS` y la legible `LEADS_PRUEBA`) no
 * se escriben a medias, porque el alta ya está guardada en las anteriores. En
 * los tres casos queda este aviso con la lista de nombres que la fila 1 viva no
 * declara.
 */
export const GOI_LEADS_COLUMN_WARN_KEY = "goi_leads_columnas_faltantes";

interface GoiWriteCtx {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
}

/**
 * Deja la ingesta lista para escribir y devuelve la fila 1 viva con la que
 * alinear la fila nueva:
 * - Pestaña vacía → PUT de la cabecera del contrato (nunca se fuerza encima
 *   de datos existentes).
 * - Pestaña viva → debe llevar todo el vocabulario del contrato. Si le falta
 *   algo, se avisa con `goi_leads_columnas_faltantes` y NO se escribe a medias:
 *   la fila de campaña y `LEADS` ya tienen el lead, así que perder una fila de
 *   esta pestaña es preferible a desparramarla por columnas ajenas.
 */
async function ensureGoiIngestaReady(ctx: GoiWriteCtx): Promise<string[]> {
  const tab = goiIngestaTab();
  const contract = goiIngestaHeader();
  const live = await getTabHeaderRow({ ...ctx, tab });
  if (live.length === 0) {
    await updateRangeValues({
      ...ctx,
      range: `${a1Tab(tab)}!A1:${toColLetters(contract.length)}1`,
      values: [[...contract]],
    });
    return [...contract];
  }
  const present = new Set(live.map(columnNameKey));
  const missing = contract.filter((name) => !present.has(columnNameKey(name)));
  if (missing.length > 0) {
    // Marcador estable + lista: el alta NO depende de esta pestaña.
    console.warn(GOI_LEADS_COLUMN_WARN_KEY, missing);
    throw new Error(`sheets_header_mismatch:${tab} missing (${missing.join(", ")})`);
  }
  return live;
}

/** Coloca la fila cruda (ID primera) bajo el nombre de su columna en la fila 1 viva. */
function alignGoiIngestaRow(live: string[], rawHeader: string[], rawRow: string[]): string[] {
  const byName = new Map(rawHeader.map((name, i) => [columnNameKey(name), rawRow[i] ?? ""]));
  return live.map((col) => byName.get(columnNameKey(col)) ?? "");
}

/**
 * Dual-write a la ingesta `LEADS`.
 *
 * Sin duplicados en reintentos: el ID es determinista (`resolveGoiLeadId`), así
 * que si la fila ya está en la columna ID no se vuelve a escribir (misma regla
 * de upsert por ID que el raw de dentalara). El append va acotado a
 * `'TAB'!A:<ancho vivo>` para que Sheets no arranque la escritura fuera de A.
 */
async function appendGoiIngesta(ctx: GoiWriteCtx, row: LeadRow, fechaISO: string): Promise<void> {
  const tab = goiIngestaTab();
  const live = await ensureGoiIngestaReady(ctx);
  const leadId = resolveGoiLeadId(row);
  const idIndex = live.findIndex((col) => columnNameKey(col) === "ID");
  if (idIndex >= 0) {
    const existing = await findRowIndexById({
      ...ctx,
      tab,
      leadId,
      idColumn: toColLetters(idIndex + 1),
    });
    if (existing !== null) return;
  }
  const outRow = alignGoiIngestaRow(live, goiIngestaRawHeader(), leadRowToGoiIngestaValues(row, fechaISO));
  await appendValuesRow({
    ...ctx,
    tab,
    row: outRow,
    range: `${a1Tab(tab)}!A:${toColLetters(live.length)}`,
  });
}

/* --------------------------------------------------------------------------
 * Pestaña de trabajo legible `LEADS_PRUEBA`.
 *
 * Existe en la hoja viva con 35 columnas (A..AI) y es la pestaña que la
 * clínica lee a diario. La app la escribe ADEMÁS de la cola de campaña y de la
 * consolidada `LEADS`, que sigue siendo la red de seguridad: si esta escritura
 * falla, `LEADS` ya tiene su fila y el fallo se registra.
 *
 * Regla de la casa: NADA por posición. Se lee la fila 1 viva (una sola lectura,
 * una fila) y cada valor se coloca bajo su NOMBRE. Si el nombre no está, la
 * escritura NO se hace a medias: falla con `sheets_header_mismatch` y el fallo
 * queda en el log, porque una fila sin su `DETALLE` es un dato perdido en
 * silencio.
 * ------------------------------------------------------------------------ */

/** Pestaña de trabajo legible de la clínica (medida en vivo). */
export const GOI_SHEET_TAB_PRUEBA = "LEADS_PRUEBA";

/** Estado con el que entra un lead nuevo, el que la clínica ve en su cola. */
export const GOI_PRUEBA_INITIAL_STATUS = "NUEVO";

/** Separador del texto legible de `DETALLE`: el de las pestañas de la clínica. */
const GOI_DETAIL_SEPARATOR = " · ";

/**
 * Cabecera EXACTA de LEADS_PRUEBA (fila 1 viva, 35 columnas, A..AI).
 *
 * Se declara para documentar la pestaña y para que los tests la fijen contra la
 * hoja medida; la escritura NO usa estas posiciones. Ojo a las diferencias con
 * la cola de campaña: los recordatorios son `RECORDATORIO DE ASISTENCIA 1`/`2`
 * (no `24H`/`3H`) y aquí no existe `MOTIVO DE ACTUALIZACIÓN - ESTADO DEL
 * CLIENTE`. Por eso todo se resuelve por nombre.
 */
export const GOI_PRUEBA_HEADER = [
  "FECHA",
  "HORARIO PARA LLAMAR / MOTIVO DE CONSULTA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "QUÉ PIDE",
  "CAMPAÑA",
  "DETALLE",
  "INTENTO DE CONTACTO #1",
  "INTENTO DE CONTACTO #2",
  "INTENTO DE CONTACTO #3",
  "INTENTO DE CONTACTO #4",
  "ENLACE WHATSAPP",
  "FECHA CITA",
  "¿AGENDADO?",
  "RECORDATORIO DE ASISTENCIA 1",
  "RECORDATORIO DE ASISTENCIA 2",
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
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/**
 * Columnas que la app escribe por nombre. Las demás son de la clínica (intentos,
 * envío de WhatsApp, cita, recordatorios, resultados, presupuestos, notas) y se
 * dejan vacías.
 *
 * Es la lista que se exige en la fila 1 viva: son los valores que esta escritura
 * aporta, así que si falta uno la fila no se escribe. Renombrar una columna de
 * la clínica no rompe el alta.
 */
export const GOI_PRUEBA_OWNED_COLUMNS = [
  "FECHA",
  "NOMBRE",
  "TELEFONO",
  "EMAIL",
  "QUÉ PIDE",
  "CAMPAÑA",
  "DETALLE",
  "ENLACE WHATSAPP",
  "ESTADO",
  "ID",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
];

/**
 * Servicio legible de cada landing de GOI (`QUÉ PIDE`).
 *
 * Un slug que no está aquí no se inventa ni se oculta: se escribe el slug tal
 * cual, igual que `campaignLabel` deja el id crudo de una campaña desconocida.
 */
export const GOI_SERVICE_LABELS: Record<string, string> = {
  peques: "Peques",
  estetica: "Estética dental",
  alineadores: "Alineadores",
  navidad: "Navidad",
  implantes: "Implantes",
};

/** Etiqueta legible del servicio; el slug crudo si no está en el catálogo. */
export function goiServiceLabel(slug: string | undefined): string {
  const raw = (slug ?? "").trim();
  if (!raw) return "";
  return GOI_SERVICE_LABELS[raw.toLowerCase()] ?? raw;
}

/** Etiquetas legibles de las respuestas cerradas de los formularios. */
const GOI_HORARIO_LABELS: Record<string, string> = {
  manana: "Mañana",
  mediodia: "Mediodía",
  tarde: "Tarde",
};
const GOI_EDAD_LABELS: Record<string, string> = {
  "6-o-menos": "6 o menos",
  "7-o-mas": "7 o más",
};
const GOI_CUOTA_LABELS: Record<string, string> = {
  "menos-150": "menos de 150 €/mes",
  "150-400": "150-400 €/mes",
  "mas-400": "más de 400 €/mes",
};
const GOI_NOMINA_LABELS: Record<string, string> = { si: "sí", no: "no" };
const GOI_FORMA_PAGO_LABELS: Record<string, string> = {
  "pago-unico": "Pago único",
  mensualidades: "Mensualidades",
  "ahora-no": "Ahora no",
};

/**
 * `DETALLE` en texto legible: los campos extra que envió la landing, nunca JSON.
 *
 * El valor cerrado se traduce a su etiqueta; un valor desconocido se escribe tal
 * cual (nunca se descarta en silencio). Sin campos extra la celda queda vacía:
 * es la columna donde la clínica lee el motivo de la llamada.
 */
export function goiLeadDetail(row: LeadRow): string {
  const parts: string[] = [];
  const add = (label: string, value: string | undefined, labels?: Record<string, string>): void => {
    const raw = (value ?? "").trim();
    if (!raw) return;
    parts.push(`${label}: ${labels?.[raw.toLowerCase()] ?? raw}`);
  };
  add("Motivo", row.consulta);
  add("Situación", row.situacion);
  add("Peque", row.hijo);
  add("Edad", row.edad, GOI_EDAD_LABELS);
  add("Horario", row.horario, GOI_HORARIO_LABELS);
  add("Cuota", row.cuota_mensual, GOI_CUOTA_LABELS);
  add("Nómina", row.nomina, GOI_NOMINA_LABELS);
  add("Forma de pago", row.forma_pago, GOI_FORMA_PAGO_LABELS);
  add("Documento", row.documento);
  return parts.join(GOI_DETAIL_SEPARATOR);
}

/** Solo los dígitos del teléfono (separadores visuales y `+` fuera). */
function phoneDigits(raw: string | undefined): string {
  return String(raw ?? "").replace(/\D/g, "");
}

/**
 * Teléfono en la forma que lee la clínica: `+34 6XX XXX XXX` cuando el número
 * es español (9 dígitos, con o sin el 34 delante). Un número de otro país se
 * escribe tal cual llegó: la app no inventa una lada que no conoce.
 */
export function goiPhoneDisplay(raw: string | undefined): string {
  const original = String(raw ?? "").trim();
  const digits = phoneDigits(original);
  const national = digits.length === 11 && digits.startsWith("34") ? digits.slice(2) : digits;
  if (!/^[6789]\d{8}$/.test(national)) return original;
  return `+34 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
}

/**
 * `ENLACE WHATSAPP` como URL directa: `https://wa.me/<dígitos>`, con el 34
 * delante cuando el número tiene los 9 dígitos nacionales. Vacío si no hay
 * teléfono: nunca un enlace a medias.
 */
export function goiWhatsappLink(raw: string | undefined): string {
  const digits = phoneDigits(raw);
  if (!digits) return "";
  const full = digits.length === 9 ? `34${digits}` : digits;
  return `https://wa.me/${full}`;
}

/**
 * Celda de `ENLACE WHATSAPP`: fórmula con la frase visible y la URL detrás.
 * Se escribe con USER_ENTERED para que la hoja la evalúe; el teléfono, en
 * cambio, viaja con un apóstrofo delante para que no se lea como fórmula.
 */
export function goiWhatsappCell(raw: string | undefined): string {
  const url = goiWhatsappLink(raw);
  if (!url) return "";
  return `=HYPERLINK("${url}";"ENLACE WHATSAPP")`;
}

/** Teléfono como texto: el apóstrofo inicial lo salva de parecer una fórmula. */
export function goiPhoneCell(raw: string | undefined): string {
  const display = goiPhoneDisplay(raw);
  return display ? `'${display}` : "";
}

/**
 * Valores de LEADS_PRUEBA indexados por NOMBRE de columna (nunca por posición).
 *
 * `FECHA` es el instante de entrada en hora de Madrid con la forma
 * `dd/mm/yyyy hh:mm` (el mismo formateador que las colas de campaña), y
 * `CAMPAÑA` lleva el nombre legible de `campaignLabel` mientras `UTM_CAMPAIGN`
 * conserva el id crudo. Las columnas de la clínica no aparecen aquí: se quedan
 * vacías para que las rellene el equipo.
 */
export function goiPruebaCells(row: LeadRow, fechaISO = new Date().toISOString()): Record<string, string> {
  const utms = row.utms ?? {};
  const campaign = resolveGoiCampaign(row);
  return {
    // La hora con dos dígitos: en una hoja que lee la clínica, «1:49» parece
    // una errata al lado de «13:49».
    FECHA: formatKpCampaignDate(fechaISO).replace(/ (\d):/, " 0$1:"),
    NOMBRE: row.nombre ?? "",
    TELEFONO: goiPhoneCell(row.telefono),
    EMAIL: row.email ?? "",
    "QUÉ PIDE": goiServiceLabel(row.slug),
    CAMPAÑA: campaignLabel(campaign),
    DETALLE: goiLeadDetail(row),
    // La celda muestra la frase y lleva la URL detrás: la clínica lee «Enlace
    // WhatsApp», no un enlace crudo de treinta caracteres.
    "ENLACE WHATSAPP": goiWhatsappCell(row.telefono),
    ESTADO: GOI_PRUEBA_INITIAL_STATUS,
    ID: resolveGoiLeadId(row),
    SLUG: row.slug ?? "",
    UTM_SOURCE: utms["utm_source"] ?? "",
    UTM_MEDIUM: utms["utm_medium"] ?? "",
    UTM_CAMPAIGN: campaign,
    UTM_CONTENT: utms["utm_content"] ?? "",
    UTM_TERM: utms["utm_term"] ?? "",
  };
}

/** Índice de la fila 1 viva: nombre normalizado → primera columna (izquierda). */
function goiPruebaColumnIndex(live: string[]): Map<string, number> {
  const index = new Map<string, number>();
  live.forEach((name, i) => {
    const key = columnNameKey(name);
    // Manda la primera aparición del nombre: un bloque de cabecera duplicado a la
    // derecha no puede escribir la fila dos veces.
    if (key.length > 0 && !index.has(key)) index.set(key, i);
  });
  return index;
}

/** Columnas que la app aporta y que la fila 1 viva no declara. */
function missingGoiPruebaColumns(live: string[]): string[] {
  const index = goiPruebaColumnIndex(live);
  return GOI_PRUEBA_OWNED_COLUMNS.filter((name) => !index.has(columnNameKey(name)));
}

/** Fila del ancho vivo, con cada valor bajo el nombre de su columna. */
function alignGoiPruebaRow(live: string[], cells: Record<string, string>): string[] {
  const index = goiPruebaColumnIndex(live);
  const outRow = live.map(() => "");
  for (const [name, value] of Object.entries(cells)) {
    const column = index.get(columnNameKey(name));
    if (column !== undefined) outRow[column] = value;
  }
  return outRow;
}

/**
 * Escritura best-effort en la pestaña legible: UNA lectura de la fila 1 (no se
 * leen datos: nada de barridos de 2.000 filas) y UN append acotado a
 * `'LEADS_PRUEBA'!A:<ancho vivo>`.
 *
 * Sin dedup por ID a propósito: el presupuesto es una lectura + una escritura, y
 * el reintento seguro (ID determinista) ya lo sostiene `LEADS`. Si la fila 1 no
 * declara alguna columna que la app aporta, se avisa con
 * `goi_leads_columnas_faltantes` y NO se escribe a medias: la pestaña de campaña
 * y `LEADS` ya tienen la fila.
 */
async function appendGoiPrueba(ctx: GoiWriteCtx, row: LeadRow, fechaISO: string): Promise<void> {
  const tab = GOI_SHEET_TAB_PRUEBA;
  const live = await getTabHeaderRow({ ...ctx, tab });
  const missing = missingGoiPruebaColumns(live);
  if (missing.length > 0) {
    console.warn(GOI_LEADS_COLUMN_WARN_KEY, missing);
    throw new Error(`sheets_header_mismatch:${tab} missing (${missing.join(", ")})`);
  }
  const outRow = alignGoiPruebaRow(live, goiPruebaCells(row, fechaISO));
  // RAW, no USER_ENTERED: el teléfono va como «+34 600 111 222» y la hoja lo
  // interpretaría como fórmula (la celda salía con #ERROR!). En RAW se guarda
  // el texto tal cual, que es lo que la clínica lee.
  const rango = `${a1Tab(tab)}!A:${toColLetters(live.length)}`;
  const res = await ctx.fetchFn(
    `https://sheets.googleapis.com/v4/spreadsheets/${ctx.sheetId}/values/${encodeURIComponent(rango)}:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${ctx.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [outRow] }),
    },
  );
  if (!res.ok) throw new Error(`sheets_append_failed:${res.status}`);
}

// Fetch seam for tests: inject a mock so unit tests never hit real network.
export type GoFetch = FetchLike;

export function setGoiFetch(fn: FetchLike | undefined): void {
  setSheetsFetch(fn);
}
export function resetGoiFetch(): void {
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

export const goiAdapter: LeadAdapter = {
  async persistLead(row: LeadRow, env: Env): Promise<void> {
    // Explicit local/dev stub: SHEETS_MOCK=1 never touches Google.
    // Production Pages projects MUST NOT set this variable.
    if (env.SHEETS_MOCK === "1") return undefined;
    const sheetId = GOI_SHEET_ID_DEFAULT;
    const sa = serviceAccountFrom(env);
    const tab = resolveGoiTab(row.slug);
    const fetchFn = resolveSheetsFetch();
    const jwt = await createServiceAccountJwt(sa.clientEmail, sa.privateKey);
    const accessToken = await requestAccessToken(fetchFn, jwt);
    // MISMA fecha en la cola y en la ingesta (un lead = un instante).
    const fechaISO = new Date().toISOString();
    await ensureHeaderAndAppend({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      header: [...GOI_SHEET_HEADER],
      row: leadRowToAppendValues(row, fechaISO),
      // Explicit `'TAB'!A:AD` scope: with the bare tab name Sheets detected the
      // table over the whole sheet and could start the row outside column A.
      scopeAppendToDeclaredWidth: true,
      // Una columna renombrada no aborta el alta: se escribe el resto y se avisa.
      missingColumnsLogKey: GOI_LEADS_COLUMN_WARN_KEY,
    });
    // Dual-write best-effort a la ingesta `LEADS`: la cola de campaña es la
    // fuente de verdad y YA está escrita, así que un fallo de la ingesta se
    // registra y NUNCA pierde el lead ni hace fallar la petición.
    try {
      await appendGoiIngesta({ fetchFn, accessToken, sheetId }, row, fechaISO);
    } catch (err) {
      console.warn("goi_leads_ingesta_error", err);
    }
    // Y, después de `LEADS`, la pestaña legible de la clínica: si esta falla,
    // la red de seguridad ya tiene la fila y el fallo se ve en el log.
    try {
      await appendGoiPrueba({ fetchFn, accessToken, sheetId }, row, fechaISO);
    } catch (err) {
      console.warn("goi_leads_prueba_error", err);
    }
    return undefined;
  },
};
