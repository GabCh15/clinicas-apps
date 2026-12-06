/* ================================================================== *
 * ARCHIVADO — bloque de escritura y formato de Dentalara.
 *
 * QUÉ ES: el trozo de `functions/api/adapters/sheets.ts` que solo usaba el
 * adaptador de la clínica retirada Dentalara (hoy en
 * `old/dentalara/functions/api/adapters/dentalara.ts`). Se quitó de ese
 * fichero en la retirada de las dos clínicas y se guarda aquí tal cual.
 *
 * QUÉ INCLUYE, en el orden en que estaba:
 *   - la caché de gid del tab (`sheetGidCache`) y `clearDentalaraSheetGidCache`;
 *   - `resolveDentalaraSheetGid` (GET de solo metadatos, cacheado por isolate);
 *   - `appendDentalaraRowWithFormat` / `updateDentalaraRowWithFormat` y el
 *     formato embebido (`DENTALARA_CELL_FONT_SIZE`, `buildDentalaraCellFormat`,
 *     `DentalaraCellData`, `dentalaraValuesToCellData`);
 *   - el formato legible de fila (`DENTALARA_LEGIBLE_MIN_FONT_SIZE`,
 *     `DentalaraRowPattern`, `buildDentalaraRowFormatRequest`,
 *     `readDentalaraRowPattern` y `applyDentalaraRowFormat`).
 *
 * OJO: este fichero NO es un módulo válido y NO se importa desde aquí.
 * Es un fragmento: usa `FetchLike` y `googleErrorSuffix`, que viven en
 * `functions/api/adapters/sheets.ts` y NO se copiaron. Tampoco lleva los
 * imports de tipo que el fichero original tenía arriba. Revivir Dentalara es
 * PEGAR estos bloques de vuelta en `functions/api/adapters/sheets.ts` (mismo
 * sitio, antes de `getTabHeaderRow` para el primero y después de
 * `prependIdColumnAndWriteHeader` para el segundo), no importar este fichero.
 *
 * Revivir completo: ver `old/README.md`.
 * ================================================================== */

/* ------------------------------------------------------------------ *
 * Escritura dentalara en UN único batchUpdate (valores + formato).
 *
 * El batch anterior sacó el formateo del camino crítico vía tarea
 * diferida a waitUntil, pero en prod el formato NO se aplica nunca
 * (sin waitUntil disponible la tarea se omite en silencio). Solución:
 * cada escritura lleva sus 10 valores Y su cellFormat embebido en el
 * MISMO spreadsheets.batchUpdate — cero llamadas extra, formato "a la
 * primera", sin fetchings adicionales ni mecanismo diferido.
 *
 * - Paso 1: AppendCellsRequest (valores + userEnteredFormat embebido).
 * - Paso 2: UpdateCellsRequest sobre el rango exacto de la fila
 *   (valores mergeados + mismo formato embebido).
 * - Todo como stringValue: el teléfono/ID se preserva exacto (sin
 *   reinterpretación numérica) y la FECHA ENTRADA ISO ordena igual.
 * - Fallo del batchUpdate → lanza sheets_append_failed /
 *   sheets_update_failed con sufijo útil (no hay ok silencioso: el
 *   formato viaja DENTRO de la escritura, no es cosmética aparte).
 * - El gid del tab se resuelve UNA vez por isolate (caché en memoria
 *   keyed por spreadsheet+tab) vía spreadsheets.get de solo-metadatos;
 *   en caliente, cero llamadas extra.
 * ------------------------------------------------------------------ */

/** Fuente legible del formato embebido (patrón ya conocido: 10-11pt). */
export const DENTALARA_CELL_FONT_SIZE = 11;

/** Formato de celda embebido: fondo blanco, texto oscuro, WRAP, LEFT/MIDDLE. */
export function buildDentalaraCellFormat(): Record<string, unknown> {
  return {
    backgroundColor: { red: 1, green: 1, blue: 1 },
    textFormat: {
      fontSize: DENTALARA_CELL_FONT_SIZE,
      foregroundColor: { red: 0.13, green: 0.13, blue: 0.13 },
    },
    wrapStrategy: "WRAP",
    verticalAlignment: "MIDDLE",
    horizontalAlignment: "LEFT",
  };
}

export interface DentalaraCellData {
  userEnteredValue: { stringValue: string };
  userEnteredFormat: Record<string, unknown>;
}

/** Constructor puro: valores de fila → CellData con formato embebido. */
export function dentalaraValuesToCellData(values: string[]): DentalaraCellData[] {
  const format = buildDentalaraCellFormat();
  return values.map((v) => ({
    userEnteredValue: { stringValue: v },
    userEnteredFormat: format,
  }));
}

const sheetGidCache = new Map<string, number>();

export function clearDentalaraSheetGidCache(): void {
  sheetGidCache.clear();
}

/**
 * Resuelve el gid numérico del tab (requerido por GridRange/AppendCells).
 * Solo-metadatos (GET, no escribe) y cacheado por isolate: en caliente
 * no suma llamadas. Lanza sheets_tab_not_found si el tab no existe.
 */
export async function resolveDentalaraSheetGid(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
}): Promise<number> {
  const { fetchFn, accessToken, sheetId, tab } = args;
  const key = `${sheetId}::${tab}`;
  const hit = sheetGidCache.get(key);
  if (typeof hit === "number") return hit;
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}` +
    `?fields=${encodeURIComponent("sheets.properties.sheetId,sheets.properties.title")}` +
    `&ranges=${encodeURIComponent(tab)}`;
  const res = await fetchFn(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`sheets_read_failed:${await googleErrorSuffix(res)}`);
  const json = (await res.json()) as {
    sheets?: Array<{ properties?: { sheetId?: unknown; title?: unknown } }>;
  };
  const sheets = Array.isArray(json?.sheets) ? json.sheets : [];
  for (const sheet of sheets) {
    const gid = sheet?.properties?.sheetId;
    if (sheet?.properties?.title === tab && typeof gid === "number") {
      sheetGidCache.set(key, gid);
      return gid;
    }
  }
  throw new Error("sheets_tab_not_found");
}

/**
 * Paso 1: UNA sola llamada POST :batchUpdate con AppendCellsRequest —
 * la fila con sus N valores Y el formato embebido. Lanza
 * sheets_append_failed:<detalle> si Google la rechaza.
 */
export async function appendDentalaraRowWithFormat(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  sheetGid: number;
  row: string[];
}): Promise<void> {
  const { fetchFn, accessToken, sheetId, sheetGid, row } = args;
  const body = {
    requests: [
      {
        appendCells: {
          sheetId: sheetGid,
          rows: [{ values: dentalaraValuesToCellData(row) }],
          fields: "userEnteredValue,userEnteredFormat",
        },
      },
    ],
  };
  const res = await fetchFn(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`sheets_append_failed:${await googleErrorSuffix(res)}`);
}

/**
 * Paso 2: UNA sola llamada POST :batchUpdate con UpdateCellsRequest
 * sobre el rango exacto de la fila — valores mergeados + formato
 * embebido. Lanza sheets_update_failed:<detalle> si Google la rechaza.
 */
export async function updateDentalaraRowWithFormat(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  sheetGid: number;
  sheetRow: number;
  headerLength: number;
  row: string[];
}): Promise<void> {
  const { fetchFn, accessToken, sheetId, sheetGid, sheetRow, headerLength, row } = args;
  const body = {
    requests: [
      {
        updateCells: {
          range: {
            sheetId: sheetGid,
            startRowIndex: sheetRow - 1,
            endRowIndex: sheetRow,
            startColumnIndex: 0,
            endColumnIndex: headerLength,
          },
          rows: [{ values: dentalaraValuesToCellData(row) }],
          fields: "userEnteredValue,userEnteredFormat",
        },
      },
    ],
  };
  const res = await fetchFn(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`sheets_update_failed:${await googleErrorSuffix(res)}`);
}

/* ------------------------------------------------------------------ *
 * Formato legible de fila (dentalara reclutamiento).
 *
 * Problema: la fila appendeada hereda el formato por defecto de la
 * grilla (fondo negro + texto diminuto cortado). Tras cada escritura el
 * adapter aplica best-effort vía spreadsheets.batchUpdate un repeatCell
 * sobre la fila: patrón base de la hoja + wrapStrategy WRAP (MANEJO /
 * APOYO / MOTIVACION con salto de línea) + vertical MIDDLE + horizontal
 * LEFT + fuente legible (mínimo DENTALARA_LEGIBLE_MIN_FONT_SIZE = 10pt:
 * si el patrón de la hoja es diminuto se sube al mínimo y se documenta
 * aquí; si es mayor se respeta).
 *
 * Best-effort: applyDentalaraRowFormat NUNCA lanza (retorna false ante
 * cualquier fallo) para no convertir un problema cosmético en error del
 * form. El mock (SHEETS_MOCK=1) no formatea: no hay Sheet real.
 * ------------------------------------------------------------------ */

/** Mínimo legible documentado: si el patrón de la hoja es menor, se sube. */
export const DENTALARA_LEGIBLE_MIN_FONT_SIZE = 10;

export interface DentalaraRowPattern {
  sheetGid?: number;
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  horizontalAlignment?: string;
  textColor?: Record<string, number>;
  backgroundColor?: Record<string, number>;
}

export interface DentalaraFormatRequestArgs {
  sheetGid: number;
  /** Fila 1-based de la hoja (incluye header). */
  sheetRow: number;
  headerLength: number;
  pattern?: DentalaraRowPattern;
}

/** Constructor puro del payload batchUpdate (fácil de testear sin red). */
export function buildDentalaraRowFormatRequest(args: DentalaraFormatRequestArgs): {
  requests: Array<{
    repeatCell: {
      range: {
        sheetId: number;
        startRowIndex: number;
        endRowIndex: number;
        startColumnIndex: number;
        endColumnIndex: number;
      };
      cell: { userEnteredFormat: Record<string, unknown> };
      fields: string;
    };
  }>;
} {
  const { sheetGid, sheetRow, headerLength, pattern } = args;
  const fontSize = Math.max(pattern?.fontSize ?? DENTALARA_LEGIBLE_MIN_FONT_SIZE, DENTALARA_LEGIBLE_MIN_FONT_SIZE);
  const textFormat: Record<string, unknown> = { fontSize };
  if (pattern?.fontFamily) textFormat.fontFamily = pattern.fontFamily;
  if (pattern?.bold !== undefined) textFormat.bold = pattern.bold;
  if (pattern?.textColor) textFormat.foregroundColor = pattern.textColor;
  const userEnteredFormat: Record<string, unknown> = {
    wrapStrategy: "WRAP",
    verticalAlignment: "MIDDLE",
    horizontalAlignment: pattern?.horizontalAlignment ?? "LEFT",
    textFormat,
  };
  if (pattern?.backgroundColor) userEnteredFormat.backgroundColor = pattern.backgroundColor;
  return {
    requests: [
      {
        repeatCell: {
          range: {
            sheetId: sheetGid,
            startRowIndex: sheetRow - 1,
            endRowIndex: sheetRow,
            startColumnIndex: 0,
            endColumnIndex: headerLength,
          },
          cell: { userEnteredFormat },
          fields:
            "userEnteredFormat.wrapStrategy,userEnteredFormat.verticalAlignment," +
            "userEnteredFormat.horizontalAlignment,userEnteredFormat.textFormat," +
            "userEnteredFormat.backgroundColor",
        },
      },
    ],
  };
}

/**
 * Lee el patrón de formato de una fila de datos "buena" existente
 * (spreadsheets.get con includeGridData, SOLO lectura GET — no escribe).
 * Retorna el gid del tab + font/alineación/colores de la fila 2.
 * Si la hoja está vacía o el GET falla, lanza (el llamador lo trata
 * como best-effort y usa defaults).
 */
export async function readDentalaraRowPattern(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
}): Promise<DentalaraRowPattern> {
  const { fetchFn, accessToken, sheetId, tab } = args;
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}` +
    `?includeGridData=true&ranges=${encodeURIComponent(tab)}` +
    `&fields=sheets.properties.sheetId,sheets.data.rowData.values.userEnteredFormat`;
  const res = await fetchFn(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`sheets_format_read_failed:${await googleErrorSuffix(res)}`);
  const json = (await res.json()) as {
    sheets?: Array<{
      properties?: { sheetId?: number };
      data?: Array<{ rowData?: Array<{ values?: Array<{ userEnteredFormat?: Record<string, unknown> }> }> }>;
    }>;
  };
  const sheet = json?.sheets?.[0];
  const out: DentalaraRowPattern = {};
  if (typeof sheet?.properties?.sheetId === "number") out.sheetGid = sheet.properties.sheetId;
  const rows = sheet?.data?.[0]?.rowData ?? [];
  // Fila 2 (índice 1) = primera fila de datos "buena"; fallback a la que haya.
  const goodRow = rows[1] ?? rows[0];
  const fmt = goodRow?.values?.[0]?.userEnteredFormat as
    | {
        textFormat?: { fontFamily?: unknown; fontSize?: unknown; bold?: unknown; foregroundColor?: unknown };
        horizontalAlignment?: unknown;
        backgroundColor?: unknown;
      }
    | undefined;
  if (fmt?.textFormat && typeof fmt.textFormat === "object") {
    if (typeof fmt.textFormat.fontFamily === "string") out.fontFamily = fmt.textFormat.fontFamily;
    if (typeof fmt.textFormat.fontSize === "number") out.fontSize = fmt.textFormat.fontSize;
    if (typeof fmt.textFormat.bold === "boolean") out.bold = fmt.textFormat.bold;
    if (fmt.textFormat.foregroundColor && typeof fmt.textFormat.foregroundColor === "object") {
      out.textColor = fmt.textFormat.foregroundColor as Record<string, number>;
    }
  }
  if (typeof fmt?.horizontalAlignment === "string") out.horizontalAlignment = fmt.horizontalAlignment;
  if (fmt?.backgroundColor && typeof fmt.backgroundColor === "object") {
    out.backgroundColor = fmt.backgroundColor as Record<string, number>;
  }
  return out;
}

/**
 * Aplica el formato a la fila (POST spreadsheets.batchUpdate).
 * Best-effort: retorna true si Google aceptó, false ante CUALQUIER
 * fallo (red, permisos, respuesta inesperada). NUNCA lanza.
 */
export async function applyDentalaraRowFormat(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  sheetGid: number;
  sheetRow: number;
  headerLength: number;
  pattern?: DentalaraRowPattern;
}): Promise<boolean> {
  try {
    const { fetchFn, accessToken, sheetId, sheetGid, sheetRow, headerLength, pattern } = args;
    const body = buildDentalaraRowFormatRequest({ sheetGid, sheetRow, headerLength, pattern });
    const res = await fetchFn(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}
