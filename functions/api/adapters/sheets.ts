/**
 * Minimal Google Sheets writer for Service Account auth.
 * Server-only: runs in workerd AND node (WebCrypto `crypto.subtle` only,
 * no node:crypto imports, no external deps). Never logs secrets or PII.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

let injectedFetch: FetchLike | undefined;

export function setSheetsFetch(fn: FetchLike | undefined): void {
  injectedFetch = fn;
}

export function resetSheetsFetch(): void {
  injectedFetch = undefined;
}

export function resolveSheetsFetch(): FetchLike {
  if (injectedFetch) return injectedFetch;
  const g = globalThis.fetch;
  if (typeof g !== "function") throw new Error("sheets_fetch_unavailable");
  return g.bind(globalThis);
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

/**
 * Caché en memoria del access token por isolate (Cloudflare workerd
 * reutiliza el isolate entre requests: evita refirmar JWT + POST token
 * en cada llamada). TTL 55 min con margen de 60 s; keyed por
 * clientEmail (el JWT cambia en cada firma por iat/exp, así que keyear
 * por JWT nunca acertaría). Solo guarda el token opaco, nunca secretos.
 */
const tokenCache = new Map<string, { token: string; expSec: number }>();
const TOKEN_CACHE_TTL_SEC = 3300;

export function clearAccessTokenCache(): void {
  tokenCache.clear();
}

export async function requestAccessTokenCached(
  fetchFn: FetchLike,
  jwt: string,
  cacheKey = jwt,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const hit = tokenCache.get(cacheKey);
  if (hit && hit.expSec > nowSec + 60) return hit.token;
  const token = await requestAccessToken(fetchFn, jwt);
  tokenCache.set(cacheKey, { token, expSec: nowSec + TOKEN_CACHE_TTL_SEC });
  return token;
}

/**
 * Sufijo de diagnóstico con el detalle de Google (HTTP status + enum).
 * Solo propaga código numérico y el enum `error.status` sanitizado
 * ([A-Z0-9_], max 32) — NUNCA el body crudo (puede traer PII o secretos).
 */
function sanitizeStatusEnum(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.toUpperCase().replace(/[^A-Z0-9_]/g, "").slice(0, 32);
  return clean.length > 0 ? clean : null;
}

async function googleErrorSuffix(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { error?: unknown };
    const err = json?.error;
    const raw = typeof err === "string" ? err : (err as { status?: unknown } | null)?.status;
    const clean = sanitizeStatusEnum(raw);
    return clean ? `${res.status}:${clean}` : `${res.status}`;
  } catch {
    return `${res.status}`;
  }
}

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function pemToDer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** RS256 JWT for the Service Account JWT-bearer grant (PKCS8 PEM). */
export async function createServiceAccountJwt(
  clientEmail: string,
  privateKeyPem: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = base64UrlJson({ alg: "RS256", typ: "JWT" });
  const payload = base64UrlJson({
    iss: clientEmail,
    scope: SHEETS_SCOPE,
    aud: TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600,
  });
  const data = new TextEncoder().encode(`${header}.${payload}`);
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "pkcs8",
      pemToDer(privateKeyPem),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  } catch {
    throw new Error("invalid GOOGLE_SA_JSON");
  }
  const sig = await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, key, data);
  return `${header}.${payload}.${base64Url(new Uint8Array(sig))}`;
}

export async function requestAccessToken(
  fetchFn: FetchLike,
  jwt: string,
): Promise<string> {
  const body =
    `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}` +
    `&assertion=${encodeURIComponent(jwt)}`;
  const res = await fetchFn(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`sheets_token_failed:${await googleErrorSuffix(res)}`);
  const json = (await res.json()) as { access_token?: unknown };
  if (typeof json.access_token !== "string" || !json.access_token) {
    throw new Error("sheets_token_failed");
  }
  return json.access_token;
}

export interface AppendArgs {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  header: string[];
  row: string[];
  /**
   * Qué hacer cuando un nombre declarado en `header` no existe en la fila 1
   * viva del tab.
   *
   * - "extend-header" (default, comportamiento histórico): el valor se
   *   appendea DESPUÉS de todo el ancho vivo y la fila 1 se reescribe con un
   *   PUT para agregar el nombre faltante. Sirve cuando la app es dueña de
   *   columnas al final del tab (p. ej. la atribución de GOI).
   * - "declared-position": la fila del cliente NO se toca nunca y el valor
   *   cae en su posición declarada (índice en `header`). Es lo que necesita
   *   un prefijo de identidad en A..F: aunque la fila 1 tenga otro tecleo
   *   (tilde compuesta, espacios de borde, alias, celda vacía) los valores
   *   siguen entrando en A..F en vez de correrse a la derecha. En este modo
   *   los nombres se comparan normalizados (ver `columnNameKey`).
   */
  missingColumnPolicy?: "extend-header" | "declared-position";
  /**
   * Acota el append a `'TAB'!A:<ancho declarado>` (solo declared-position).
   * Sin esto, values.append con el tab entero detecta la tabla sobre TODA la
   * hoja y el formato del cliente (checkboxes, validaciones) empuja los
   * leads al fondo. Con el rango acotado, la fila cae siempre justo debajo
   * del último lead, sin tocar el formato.
   */
  scopeAppendToDeclaredWidth?: boolean;
  /**
   * En vez de values.append, escribe con PUT en la primera fila vacía
   * después de la última con contenido (cualquier columna A..BK).
   * Para hojas grandes con mucho formato/validaciones donde la detección
   * de tabla del append coloca la fila en columnas arbitrarias (medido en
   * vivo). El PUT escribe exactamente en A y no toca el formato.
   * Solo tiene sentido con filas de ancho completo ya alineadas por nombre.
   */
  placeAfterLastContentRow?: boolean;
  /**
   * Columna ancla (1-based) para `placeAfterLastContentRow`. Con ancla, la
   * última fila es la última cuyo valor en esa columna no está vacío; las
   * demás columnas se ignoran. Sin ancla se mantiene el comportamiento
   * histórico (cualquier celda no vacía dentro del ancho declarado).
   */
  anchorColumn?: number;
  /**
   * Marcador de log opcional para columnas ausentes. Cuando la fila 1 viva no
   * declara un nombre de `header`, la escritura sigue igual (esa columna no se
   * escribe) y se avisa con `console.warn(missingColumnsLogKey, missing)`.
   *
   * La lectura de la fila 1 ya se hace aquí, así que avisar no cuesta ninguna
   * petición extra. Sin esta opción no se avisa (comportamiento histórico).
   * Regla de la casa: perder la atribución de una columna es malo, abortar el
   * alta y perder el paciente es peor.
   */
  missingColumnsLogKey?: string;
}

/**
 * Clave de comparación de un nombre de columna contra la fila 1 viva, robusta
 * a lo medido en estas hojas: BOM al inicio, espacios de borde o repetidos y
 * forma Unicode (una tilde compuesta NFC vs descompuesta NFD).
 *
 * Mayúsculas/minúsculas NO se ignoran a propósito: en estos Sheets
 * `LEADS_VUELTA AL COLE` tiene "AÑOS " y la app declara "años"; ese par debe
 * seguir siendo distinto (default "extend-header" intacto).
 */
export function columnNameKey(name: string): string {
  return String(name ?? "")
    .replace(/^\ufeff/, "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ");
}

/** Referencia A1-safe al tab: siempre entre comillas simples (' doblada si la hay).
 * Google exige comillas cuando el nombre lleva espacios o puntuación
 * (p. ej. "DATA - LEADS_EDAD_TEMPRANA"); sin ellas el rango da 400.
 * Para nombres simples es inocuo: 'LEADS'!A1 vale lo mismo que LEADS!A1. */
export function a1Tab(tab: string): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

/** Número de columna 1-based → letras ("A".."Z","AA"..). Idéntico al cálculo anterior para n≤26. */

export function toColLetters(n: number): string {
  let out = "";
  let x = n;
  while (x > 0) {
    const m = (x - 1) % 26;
    out = String.fromCharCode(65 + m) + out;
    x = Math.floor((x - 1) / 26);
  }
  return out;
}

/**
 * Argumentos de `findLastContentRow` (ver el doc de la función).
 */
export interface FindLastContentRowArgs {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  /** Ancho declarado del header: limita el escaneo a A..width. */
  width?: number;
  /** Columna ancla 1-based; ver `findLastContentRow`. */
  anchorColumn?: number;
}

/**
 * Última fila (1-based) con algún valor visible en el tab. Las celdas con
 * solo formato/validación no cuentan.
 *
 * `width` limita el escaneo a las columnas DECLARADAS del header (A..width).
 * Sin `width` se mantiene el barrido histórico A..BK, que se rompe en las
 * hojas con formato muy ancho: cualquier valor suelto en una columna lejana
 * (p. ej. BK) infla el ancla y el lead cae en la última fila vacía de la hoja
 * en vez de debajo del último lead. Pasó en Doctor Touron.
 *
 * `anchorColumn` (1-based, opcional) cambia "cualquier celda" por UNA columna
 * obligatoria del lead (p. ej. NOMBRE). Es lo que hace falta cuando la
 * pestaña arrastra filas de totales o datos heredados de una plantilla: esos
 * valores no son leads y no deben empujar la fila nueva hacia el fondo. Si
 * ninguna fila tiene valor en la columna ancla, devuelve 0 (el llamador
 * escribe en la fila 2).
 *
 * Escanea por bloques hasta el primer bloque totalmente vacío (tope 1500
 * filas). Base del modo placeAfterLastContentRow.
 */
export async function findLastContentRow(args: FindLastContentRowArgs): Promise<number> {
  const { fetchFn, accessToken, sheetId, tab, width, anchorColumn } = args;
  const auth = { Authorization: `Bearer ${accessToken}` };
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const declared = typeof width === "number" && width > 0 ? width : 63;
  // El ancla queda siempre dentro del rango pedido: un ancla más ancha que el
  // header no puede quedar fuera del escaneo (ni ensancha el de nadie más).
  const lastCol = toColLetters(
    typeof anchorColumn === "number" && anchorColumn > declared ? anchorColumn : declared,
  );
  const anchorIdx = typeof anchorColumn === "number" && anchorColumn > 0 ? anchorColumn - 1 : -1;
  const STEP = 200;
  let last = 0;
  for (let start = 1; start <= 1500; start += STEP) {
    const range = encodeURIComponent(`${a1Tab(tab)}!A${start}:${lastCol}${start + STEP - 1}`);
    const res = await fetchFn(`${base}/${range}`, { headers: auth });
    if (!res.ok) throw new Error(`sheets_read_failed:${await googleErrorSuffix(res)}`);
    const json = await res.json();
    const rows = Array.isArray(json.values) ? json.values : [];
    rows.forEach((rr, i) => {
      if (!Array.isArray(rr)) return;
      const hasContent =
        anchorIdx >= 0
          ? String(rr[anchorIdx] ?? "").trim().length > 0
          : rr.some((c) => String(c ?? "").trim().length > 0);
      if (hasContent) last = start + i;
    });
    if (rows.length === 0) break;
  }
  return last;
}

/* ------------------------------------------------------------------ *
 * Lectura del grid de una pestaña en UNA sola petición.
 *
 * `spreadsheets.get` con `includeGridData` y `ranges` acotado devuelve la fila
 * 1 viva y las filas de datos de una vez: es la lectura que necesitan las
 * escrituras deterministas (primera fila libre calculada + `values` con rango
 * explícito). Nunca se leen más de 2.000 filas: el estándar de
 * `docs/hojas-estandar.md`.
 * ------------------------------------------------------------------ */

/** Techo de filas de `readTabGrid`: el estándar del repo son 2.000. */
export const TAB_GRID_MAX_ROWS = 2000;

/** Última columna leída por defecto (40 columnas: cubre hojas ya anchas). */
export const TAB_GRID_LAST_COLUMN = toColLetters(40);

export interface ReadTabGridArgs {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  /** Techo de filas leídas desde la 1 (default `TAB_GRID_MAX_ROWS`). */
  maxRows?: number;
  /** Última columna leída, en letras (default `TAB_GRID_LAST_COLUMN`). */
  lastColumn?: string;
}

export interface TabGrid {
  /** Fila 1 viva tal cual la devuelve la hoja (puede traer huecos y ""). */
  header: string[];
  /** Filas de datos desde la fila 2: `rows[i]` es la fila `i + 2` de la hoja. */
  rows: string[][];
}

/** Celda del grid tal como la devuelve la hoja (sólo `userEnteredValue`). */
interface GridCellValue {
  userEnteredValue?: {
    stringValue?: string;
    numberValue?: number;
    boolValue?: boolean;
    formulaValue?: string;
  };
}

/** Texto visible de una celda del grid ("" si está vacía). */
function gridValueText(cell: GridCellValue | undefined): string {
  const value = cell?.userEnteredValue;
  if (!value) return "";
  if (typeof value.stringValue === "string") return value.stringValue;
  if (typeof value.numberValue === "number") return String(value.numberValue);
  if (typeof value.boolValue === "boolean") return String(value.boolValue);
  if (typeof value.formulaValue === "string") return value.formulaValue;
  return "";
}

/**
 * Lee la pestaña completa (fila 1 + datos) en UNA petición, acotada por
 * `maxRows`/`lastColumn`. Las celdas vacías del grid son huecos en el array: el
 * llamador decide qué cuenta como ocupado (ninguna fila se rellena aquí).
 *
 * Falla en voz alta: `sheets_read_failed:<detalle>` en cualquier error de
 * Google y `sheets_read_failed:tab_not_found` si el tab no existe (el nombre se
 * compara literal, así que una pestaña mal escrita no cae en otra).
 */
export async function readTabGrid(args: ReadTabGridArgs): Promise<TabGrid> {
  const { fetchFn, accessToken, sheetId, tab } = args;
  const maxRows = args.maxRows ?? TAB_GRID_MAX_ROWS;
  const lastColumn = args.lastColumn ?? TAB_GRID_LAST_COLUMN;
  const range = `${a1Tab(tab)}!A1:${lastColumn}${maxRows}`;
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}` +
    `?includeGridData=true&ranges=${encodeURIComponent(range)}` +
    `&fields=${encodeURIComponent("sheets(properties(title),data(rowData(values(userEnteredValue))))")}`;
  const res = await fetchFn(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`sheets_read_failed:${await googleErrorSuffix(res)}`);
  const json = (await res.json()) as {
    sheets?: Array<{
      properties?: { title?: string };
      data?: Array<{ rowData?: Array<{ values?: GridCellValue[] }> }>;
    }>;
  };
  const sheet = (json.sheets ?? []).find((entry) => entry?.properties?.title === tab);
  if (!sheet) throw new Error("sheets_read_failed:tab_not_found");
  const rowData = sheet.data?.[0]?.rowData ?? [];
  const header = (rowData[0]?.values ?? []).map(gridValueText);
  const rows = rowData.slice(1).map((row) => (row?.values ?? []).map(gridValueText));
  return { header, rows };
}

/** GET header range → PUT header when empty → POST append row (USER_ENTERED).
 * Retorna el updatedRange del append ("TAB!A5:J5") o null si Google no lo
 * devuelve (el llamador puede resolver la fila por ID como fallback).
 *
 * Alineación por NOMBRE contra el header vivo del tab: la fila se emite
 * del ancho del header vivo colocando cada valor bajo su nombre exacto
 * (comparación sensible a tildes/mayúsculas, sin normalizar). Columnas
 * vivas desconocidas → "". Columnas esperadas ausentes en el vivo → su
 * valor se appendea al final de la fila y el header vivo se extiende con
 * el nombre faltante (un PUT) para que la próxima vez alinee; con
 * `missingColumnPolicy: "declared-position"` en cambio el valor cae en su
 * posición declarada y la fila 1 del cliente no se modifica (ver AppendArgs).
 * Tab vacío → PUT del header esperado + append posicional (comportamiento
 * original). */
export async function ensureHeaderAndAppend(args: AppendArgs): Promise<string | null> {
  const { fetchFn, accessToken, sheetId, tab, header, row } = args;
  const keepDeclaredPosition = args.missingColumnPolicy === "declared-position";
  // Solo el modo nuevo normaliza: el default compara byte a byte como siempre.
  const nameKey = keepDeclaredPosition ? columnNameKey : (name: string) => name;
  const auth = { Authorization: `Bearer ${accessToken}` };
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const expectedRange = encodeURIComponent(`${a1Tab(tab)}!A1:${toColLetters(header.length)}1`);
  // Fila 1 completa (no solo el ancho esperado): el vivo puede traer
  // columnas manuales intermedias o extra más allá de lo esperado.
  const liveRange = encodeURIComponent(`${a1Tab(tab)}!1:1`);

  const getRes = await fetchFn(`${base}/${liveRange}`, { headers: auth });
  if (!getRes.ok) throw new Error(`sheets_append_failed:${await googleErrorSuffix(getRes)}`);
  const current = (await getRes.json()) as { values?: unknown };
  const liveRow = Array.isArray(current.values) && Array.isArray((current.values as unknown[])[0])
    ? ((current.values as unknown[][])[0] as unknown[])
    : [];
  const liveHeader = liveRow.map((v) => String(v ?? ""));
  const needsHeader =
    !Array.isArray(current.values) ||
    current.values.length === 0 ||
    liveHeader.length === 0;

  if (needsHeader) {
    const putRes = await fetchFn(`${base}/${expectedRange}?valueInputOption=USER_ENTERED`, {
      method: "PUT",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [header] }),
    });
    if (!putRes.ok) throw new Error(`sheets_append_failed:${await googleErrorSuffix(putRes)}`);
  }

  // Mapa nombre→valor desde el par (headerEsperado[i], row[i]); exacto, sin normalizar.
  let outRow: string[] = [...row];
  if (!needsHeader) {
    const byName = new Map(header.map((name, i) => [nameKey(name), String(row[i] ?? "")]));
    const liveIndexByKey = new Map<string, number>();
    liveHeader.forEach((col, i) => {
      const key = nameKey(col);
      if (key.length > 0 && !liveIndexByKey.has(key)) liveIndexByKey.set(key, i);
    });
    outRow = liveHeader.map((col) => {
      const key = nameKey(col);
      return key.length > 0 && byName.has(key) ? byName.get(key)! : "";
    });
    const missing = header.filter((name) => !liveIndexByKey.has(nameKey(name)));
    if (missing.length > 0 && args.missingColumnsLogKey) {
      // Los nombres vacíos no son columnas: no ensucian el aviso.
      const ausentes = missing.filter((name) => name.trim().length > 0);
      if (ausentes.length > 0) console.warn(args.missingColumnsLogKey, ausentes);
    }
    if (missing.length > 0 && keepDeclaredPosition) {
      // Filas ya colocadas por nombre: no se pisan con un fallback posicional.
      const claimed = new Set<number>();
      header.forEach((name) => {
        const index = liveIndexByKey.get(nameKey(name));
        if (index !== undefined) claimed.add(index);
      });
      header.forEach((name, i) => {
        if (liveIndexByKey.has(nameKey(name))) return;
        if (claimed.has(i)) return;
        while (outRow.length <= i) outRow.push("");
        outRow[i] = String(row[i] ?? "");
      });
    } else if (missing.length > 0) {
      const extended = [...liveHeader, ...missing];
      const putRange = encodeURIComponent(`${a1Tab(tab)}!A1:${toColLetters(extended.length)}1`);
      const putRes = await fetchFn(`${base}/${putRange}?valueInputOption=USER_ENTERED`, {
        method: "PUT",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ values: [extended] }),
      });
      if (!putRes.ok) throw new Error(`sheets_append_failed:${await googleErrorSuffix(putRes)}`);
      outRow = [...outRow, ...missing.map((name) => byName.get(name)!)];
    }
  }

  if (args.placeAfterLastContentRow) {
    // Solo las columnas declaradas: el formato ancho (A..BK) no debe mover el ancla.
    // `anchorColumn` (opcional) acota el ancla a una columna obligatoria del
    // lead (p. ej. NOMBRE) para que totales y notas heredadas no la muevan.
    const last = await findLastContentRow({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      width: outRow.length,
      anchorColumn: args.anchorColumn,
    });
    // La fila 1 siempre es header (recién escrita si el tab estaba vacío),
    // así que los datos empiezan como mínimo en la 2. `last + 1` es la primera
    // fila disponible debajo del último lead, con formato intacto.
    const next = Math.max(last + 1, 2);
    const putRange = `${a1Tab(tab)}!A${next}:${toColLetters(outRow.length)}${next}`;
    const putRes = await fetchFn(`${base}/${encodeURIComponent(putRange)}?valueInputOption=USER_ENTERED`, {
      method: "PUT",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [outRow] }),
    });
    if (!putRes.ok) throw new Error(`sheets_append_failed:${await googleErrorSuffix(putRes)}`);
    return putRange;
  }

  const appendRange = args.scopeAppendToDeclaredWidth
    ? `${a1Tab(tab)}!A:${toColLetters(header.length)}`
    : a1Tab(tab);
  const appendRow =
    args.scopeAppendToDeclaredWidth && keepDeclaredPosition ? outRow.slice(0, header.length) : outRow;
  const appendRes = await fetchFn(
    `${base}/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [appendRow] }),
    },
  );
  if (!appendRes.ok) throw new Error(`sheets_append_failed:${await googleErrorSuffix(appendRes)}`);
  try {
    const json = (await appendRes.json()) as { updates?: { updatedRange?: unknown } };
    const range = json?.updates?.updatedRange;
    return typeof range === "string" && range.length > 0 ? range : null;
  } catch {
    return null;
  }
}

/**
 * Actualiza un rango concreto vía values.update (PUT, USER_ENTERED).
 * El rango lo resuelve el llamador (p. ej. resolveCumpleTarget devuelve la
 * celda de FECHA NACIMIENTO por nombre de columna): aquí no se asume
 * ninguna columna fija. Lanza sheets_update_failed:<detalle> si Google
 * la rechaza.
 */
export interface UpdateRangeArgs {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  range: string;
  values: string[][];
  /**
   * Modo de entrada de los valores.
   *
   * - `USER_ENTERED` (default, comportamiento histórico): Google interpreta
   *   cada celda como si la tecleara el usuario (fecha real, `+34…` como
   *   fórmula, etc.).
   * - `RAW`: el string se guarda tal cual. Es lo que necesita una pestaña
   *   técnica que guarda datos crudos (ISO y teléfono con su `+`) sin que la
   *   hoja los reinterprete.
   */
  valueInputOption?: "USER_ENTERED" | "RAW";
}

export async function updateRangeValues(args: UpdateRangeArgs): Promise<void> {
  const { fetchFn, accessToken, sheetId, range, values } = args;
  const valueInputOption = args.valueInputOption ?? "USER_ENTERED";
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const res = await fetchFn(`${base}/${encodeURIComponent(range)}?valueInputOption=${valueInputOption}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values }),
  });
  if (!res.ok) throw new Error(`sheets_update_failed:${await googleErrorSuffix(res)}`);
}

/**
 * Append crudo vía values.append (POST, USER_ENTERED), sin tocar el
 * header: el llamador ya lo aseguró (p. ej. el ensure del raw dentalara).
 * Lanza sheets_append_failed:<detalle> si Google lo rechaza.
 */
export async function appendValuesRow(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  row: string[];
  /**
   * Rango A1 explícito del append (p. ej. `'TAB'!A:E`). Por defecto el tab
   * entero. IMPORTANTE: con el tab entero, Sheets puede arrancar la
   * escritura fuera de la columna A cuando la hoja tiene regiones de datos
   * discontiguas (medido en LEADS_IMPLANTES: fila de 5 valores cayendo en
   * Z:AD). Para filas angostas en hojas anchas, pasar siempre el rango de
   * columnas destino: la detección de tabla y el inicio de escritura quedan
   * acotados a ese rango.
   */
  range?: string;
}): Promise<void> {
  const { fetchFn, accessToken, sheetId, tab, row } = args;
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const range = args.range ?? a1Tab(tab);
  const res = await fetchFn(
    `${base}/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [row] }),
    },
  );
  if (!res.ok) throw new Error(`sheets_append_failed:${await googleErrorSuffix(res)}`);
}

/**
 * Busca la fila (1-based, incluye header) cuyo ID en la columna indicada
 * coincide exacto (salta la fila 1 = header).
 * `idColumn` (letra(s) de columna, default "A") permite apuntar a la
 * columna de ID resuelta por nombre; sin ella mantiene el comportamiento
 * original (columna A, p. ej. dentalara paso 2).
 * Retorna el número de fila de la hoja o null si no existe.
 */
export async function findRowIndexById(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  leadId: string;
  idColumn?: string;
}): Promise<number | null> {
  const { fetchFn, accessToken, sheetId, tab, leadId, idColumn = "A" } = args;
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const col = idColumn || "A";
  const res = await fetchFn(`${base}/${encodeURIComponent(`${a1Tab(tab)}!${col}:${col}`)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`sheets_read_failed:${await googleErrorSuffix(res)}`);
  const json = (await res.json()) as { values?: unknown[][] };
  const values = Array.isArray(json.values) ? json.values : [];
  for (let i = 1; i < values.length; i++) {
    if (Array.isArray(values[i]) && String(values[i][0] ?? "") === leadId) {
      return i + 1;
    }
  }
  return null;
}

/** Nombres de columna del flujo de cumple (edad temprana), exactos. */
export const CUMPLE_ID_HEADER = "ID";
export const CUMPLE_FECHA_HEADER = "FECHA NACIMIENTO";

export interface CumpleTarget {
  /** Fila 1-based de la hoja (incluye header). */
  sheetRow: number;
  /** Letra(s) de la columna FECHA NACIMIENTO, resuelta por nombre. */
  colLetter: string;
}

/**
 * Resuelve por NOMBRE (fila 1 del tab) las columnas ID y FECHA NACIMIENTO
 * y luego la fila del leadId: reordenar, mover o agregar columnas no rompe.
 *
 * - GET fila 1 (`TAB!1:1`), match exacto sensible a tildes/mayúsculas
 *   (igual que ensureHeaderAndAppend, sin normalizar).
 * - Header sin alguna de las dos → lanza
 *   `sheets_header_mismatch:missing <nombres>` (peque-cumple lo mapea a
 *   502 con ese código; el operador debe restaurar el header del tab).
 * - Columna ID resuelta → findRowIndexById paramétrico (salta el header).
 * - Sin fila para el ID → null (el llamador lo mapea a invalid_id).
 */
export async function resolveCumpleTarget(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  leadId: string;
  idHeader?: string;
  fechaHeader?: string;
}): Promise<CumpleTarget | null> {
  const {
    fetchFn,
    accessToken,
    sheetId,
    tab,
    leadId,
    idHeader = CUMPLE_ID_HEADER,
    fechaHeader = CUMPLE_FECHA_HEADER,
  } = args;
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const auth = { Authorization: `Bearer ${accessToken}` };
  const headerRes = await fetchFn(`${base}/${encodeURIComponent(`${a1Tab(tab)}!1:1`)}`, {
    headers: auth,
  });
  if (!headerRes.ok) throw new Error(`sheets_read_failed:${await googleErrorSuffix(headerRes)}`);
  const headerJson = (await headerRes.json()) as { values?: unknown };
  const headerRow =
    Array.isArray(headerJson.values) && Array.isArray((headerJson.values as unknown[])[0])
      ? ((headerJson.values as unknown[][])[0] as unknown[])
      : [];
  const header = headerRow.map((v) => String(v ?? ""));
  const idIdx = header.indexOf(idHeader);
  const fechaIdx = header.indexOf(fechaHeader);
  const missing = [...(idIdx === -1 ? [idHeader] : []), ...(fechaIdx === -1 ? [fechaHeader] : [])];
  if (missing.length > 0) throw new Error(`sheets_header_mismatch:missing ${missing.join(",")}`);
  const sheetRow = await findRowIndexById({
    fetchFn,
    accessToken,
    sheetId,
    tab,
    leadId,
    idColumn: toColLetters(idIdx + 1),
  });
  if (sheetRow === null) return null;
  return { sheetRow, colLetter: toColLetters(fechaIdx + 1) };
}

/** Lee una fila completa (rango A{row}:{lastCol}{row}); rellena con "" hasta headerLength. */
export async function getRowValues(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  sheetRow: number;
  headerLength: number;
}): Promise<string[]> {
  const { fetchFn, accessToken, sheetId, tab, sheetRow, headerLength } = args;
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const lastCol = String.fromCharCode(64 + headerLength);
  const range = encodeURIComponent(`${a1Tab(tab)}!A${sheetRow}:${lastCol}${sheetRow}`);
  const res = await fetchFn(`${base}/${range}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`sheets_read_failed:${await googleErrorSuffix(res)}`);
  const json = (await res.json()) as { values?: unknown[][] };
  const raw = Array.isArray(json.values?.[0]) ? json.values[0] : [];
  return Array.from({ length: headerLength }, (_, i) => String(raw[i] ?? ""));
}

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
 * Header LEADS con ID primero (dentalara dual-write en dos pasos).
 *
 * El tab LEADS nació con 10 columnas sin ID (era c72db28: solo el paso 2
 * hacía append). Desde el dual-write en dos pasos el header canónico es
 * de 11 columnas con ID primera y el paso 2 actualiza por ID en vez de
 * appendear: estas dos funciones sostienen la migración y la lectura del
 * header vivo sin asumir un layout fijo.
 * ------------------------------------------------------------------ */

/** Lee la fila 1 del tab (header vivo). Vacío → []. Lanza sheets_read_failed. */
export async function getTabHeaderRow(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
}): Promise<string[]> {
  const { fetchFn, accessToken, sheetId, tab } = args;
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const res = await fetchFn(`${base}/${encodeURIComponent(`${a1Tab(tab)}!1:1`)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`sheets_read_failed:${await googleErrorSuffix(res)}`);
  const json = (await res.json()) as { values?: unknown };
  const firstRow =
    Array.isArray(json.values) && Array.isArray((json.values as unknown[])[0])
      ? ((json.values as unknown[][])[0] as unknown[])
      : [];
  return firstRow.map((v) => String(v ?? ""));
}

/**
 * Migración del header legacy (sin ID) al canónico con ID primera, en UN
 * solo batchUpdate: inserta una columna vacía en A (desplaza TODAS las
 * filas a la derecha, datos intactos bajo su columna) y escribe el header
 * nuevo en la fila 1. Las filas legacy quedan con ID "" (se ignoran en
 * los lookups por ID: "" nunca es un UUID). Lanza sheets_update_failed.
 */
export async function prependIdColumnAndWriteHeader(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  sheetGid: number;
  header: string[];
}): Promise<void> {
  const { fetchFn, accessToken, sheetId, sheetGid, header } = args;
  const body = {
    requests: [
      {
        insertDimension: {
          range: { sheetId: sheetGid, dimension: "COLUMNS", startIndex: 0, endIndex: 1 },
          inheritFromBefore: false,
        },
      },
      {
        updateCells: {
          range: {
            sheetId: sheetGid,
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: header.length,
          },
          rows: [{ values: header.map((v) => ({ userEnteredValue: { stringValue: v } })) }],
          fields: "userEnteredValue",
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

/* ------------------------------------------------------------------ *
 * Escritura ANCLADA de una fila de alta.
 *
 * `values:append` no ancla en la columna A del rango: Google detecta el bloque
 * de datos y añade donde lo encuentra, así que en una pestaña cuyo bloque
 * empieza más a la derecha escribe la fila corrida una columna. Pasó dos veces
 * el 2026-12-05 —Lahera y GOI—: el `ID` caía bajo `SLUG`, el `NOMBRE` bajo
 * `TELEFONO`, y el paso 2 del cuestionario no encontraba el alta.
 *
 * Aquí vive el ÚNICO camino de escritura de un alta: la fila se calcula y se
 * escribe con rango explícito. Un adaptador no debe llamar a `appendValuesRow`
 * para un alta; si el PUT falla, el respaldo con append lo hace esta función y
 * deja su aviso, para no perder al paciente.
 * ------------------------------------------------------------------ */

export interface FilaAncladaArgs {
  /** Fila 1 viva, tal cual la devolvió la hoja. */
  header: string[];
  /** Filas de datos desde la fila 2. */
  rows: string[][];
  /** Fila ya alineada al ancho vivo: cada valor bajo su columna. */
  valores: string[];
  /**
   * Columna obligatoria del alta que marca la última fila escrita. Se ancla en
   * una sola columna a propósito: las filas de totales o de plantilla que
   * arrastre la pestaña no son leads y no deben empujar el alta al fondo.
   */
  anchor?: string;
}

/**
 * Número de fila (1-based, mínimo 2 para no pisar la cabecera) donde va el alta:
 * última fila con la columna ancla ocupada + 1.
 */
export function filaAnclada({ header, rows, anchor = "NOMBRE" }: FilaAncladaArgs): number {
  const indice = header.findIndex(
    (nombre) => columnNameKey(String(nombre ?? "")) === columnNameKey(anchor),
  );
  const ocupada = (celda: string[]): boolean =>
    indice >= 0
      ? String(celda[indice] ?? "").trim().length > 0
      : celda.some((valor) => String(valor ?? "").trim().length > 0);
  let ultima = 0;
  rows.forEach((celda, posicion) => {
    if (ocupada(celda)) ultima = posicion + 2;
  });
  return Math.max(ultima + 1, 2);
}

export interface EscribirFilaAncladaArgs extends FilaAncladaArgs {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  /** Marcador del aviso si el PUT falla y hay que recurrir al append. */
  warningKey: string;
}

/**
 * `sheetId` numérico de cada pestaña, cacheado por libro: `updateCells` (notas)
 * lo exige y resolverlo cuesta una petición que no se repite.
 */
const gidsPorLibro = new Map<string, Map<string, number>>();

async function gidDePestana(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
}): Promise<number | null> {
  const { fetchFn, accessToken, sheetId, tab } = args;
  const cache = gidsPorLibro.get(sheetId);
  const cacheado = cache?.get(columnNameKey(tab));
  if (typeof cacheado === "number") return cacheado;
  const res = await fetchFn(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=${encodeURIComponent("sheets.properties(title,sheetId)")}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) return null;
  const json = (await res.json()) as { sheets?: Array<{ properties?: { title?: string; sheetId?: number } }> };
  const mapa = new Map<string, number>();
  for (const hoja of json.sheets ?? []) {
    const titulo = hoja.properties?.title;
    const gid = hoja.properties?.sheetId;
    if (typeof titulo === "string" && typeof gid === "number") mapa.set(columnNameKey(titulo), gid);
  }
  gidsPorLibro.set(sheetId, mapa);
  const encontrado = mapa.get(columnNameKey(tab));
  return typeof encontrado === "number" ? encontrado : null;
}

/**
 * Copia el texto de `DETALLE` a una NOTA de esa misma celda.
 *
 * Decisión del dueño (2026-12-06): el alta deja el `DETALLE` completo en una nota
 * para poder leerlo al pasar el ratón, sin que la columna tenga que ser ancha ni
 * que la fila crezca. La nota se escribe al dar de alta, así que no hay que
 * refrescarla a mano.
 *
 * Es best-effort a propósito: si el libro no expone el `sheetId` de la pestaña o
 * la nota falla, el alta NO se rompe ni se reintenta — el dato ya está escrito en
 * su celda.
 */
/**
 * Trozos del `DETALLE`: cada `clave: valor` es un renglón, y cada renglón empieza
 * en mayúscula porque es una frase en español (`nómina: Sí` → `Nómina: Sí`).
 */
export function trozosDeDetalle(texto: string): string[] {
  return String(texto ?? "")
    .split(" · ")
    .flatMap((parte) => parte.split("\n"))
    .map((parte) => parte.trim())
    .filter(Boolean)
    .map((parte) => {
      const primera = parte.charAt(0);
      // Mayúscula si es una letra minúscula (incluidas á, é, í, ó, ú, ñ).
      const esMinuscula = primera === primera.toLowerCase() && primera !== primera.toUpperCase();
      return esMinuscula ? primera.toUpperCase() + parte.slice(1) : parte;
    });
}
export function detalleDeCelda(texto: string): string {
  return detalleNormalizado(texto).celda;
}

/**
 * El `DETALLE` normalizado, que es lo que se guarda en las dos partes: la celda
 * con los trozos separados por ` · ` y la nota con un trozo por línea. Un solo
 * sitio decide esa forma, así que el alta y el segundo paso no pueden escribir
 * dos `DETALLE` distintos.
 */
export function detalleNormalizado(texto: string): { celda: string; nota: string } {
  const trozos = trozosDeDetalle(texto);
  return { celda: trozos.join(" · "), nota: trozos.join("\n") };
}

/**
 * Pone el `DETALLE` como nota de su celda. Lo usan el alta
 * (`escribirFilaAnclada`) y los segundos pasos, que completan el `DETALLE`
 * después con un `values.update` y sin pasar por la escritura de la fila: sin
 * esto, un alta que se completa en el cuestionario se quedaba sin nota.
 */
export async function anotarDetalleEnFila(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  header: string[];
  /** Fila completa del alta: el `DETALLE` se busca en su columna. */
  valores?: string[];
  /** O el `DETALLE` ya resuelto: lo usan los segundos pasos. */
  textoDetalle?: string;
  fila: number;
}): Promise<void> {
  const { fetchFn, accessToken, sheetId, tab, header, valores, textoDetalle, fila } = args;
  try {
    const indice = header.findIndex(
      (nombre) => columnNameKey(String(nombre ?? "")) === columnNameKey("DETALLE"),
    );
    // La nota lleva los mismos trozos, uno por línea: se lee al pasar el ratón.
    const crudo = textoDetalle ?? (indice >= 0 ? String(valores?.[indice] ?? "") : "");
    const texto = detalleNormalizado(crudo).nota;
    if (!texto) return;
    const gid = await gidDePestana({ fetchFn, accessToken, sheetId, tab });
    if (gid === null) return;
    await fetchFn(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        requests: [
          {
            updateCells: {
              range: {
                sheetId: gid,
                startRowIndex: fila - 1,
                endRowIndex: fila,
                startColumnIndex: indice,
                endColumnIndex: indice + 1,
              },
              rows: [{ values: [{ note: texto.slice(0, 4000) }] }],
              fields: "note",
            },
          },
        ],
      }),
    });
  } catch {
    // La nota es una comodidad: nunca puede costar el alta.
  }
}

/**
 * Escribe el `DETALLE` de una fila: la celda normalizada Y su nota.
 *
 * Es el ÚNICO camino para escribir ese campo fuera de la fila entera del alta,
 * y el que usan los segundos pasos que completan el `DETALLE` después de crear
 * la fila (Bárbara, Trinidad, GOI, Lahera y KP). Así no hay forma de escribir la
 * celda y olvidar la nota.
 *
 * - La columna se resuelve por NOMBRE contra la fila 1 viva; sin `DETALLE`
 *   devuelve `false` y no escribe nada (el llamador avisa con su marcador).
 * - El dato es obligatorio: si Google rechaza la celda, el error llega al
 *   llamador como hasta hoy (`sheets_update_failed`, degradado con aviso).
 * - La nota es best-effort (`anotarDetalleEnFila`): nunca rompe la escritura.
 */
export async function escribirDetalle(args: {
  fetchFn: FetchLike;
  accessToken: string;
  sheetId: string;
  tab: string;
  /** Fila 1 viva: la columna se resuelve por nombre, nunca por posición. */
  header: string[];
  /** Fila 1-based de la hoja. */
  fila: number;
  /** El `DETALLE` tal cual (la normalización es idempotente). */
  texto: string;
  /** Modo de entrada de la celda. Los segundos pasos escriben en `RAW`. */
  valueInputOption?: "RAW" | "USER_ENTERED";
}): Promise<boolean> {
  const { fetchFn, accessToken, sheetId, tab, header, fila, texto } = args;
  const indice = header.findIndex(
    (nombre) => columnNameKey(String(nombre ?? "")) === columnNameKey("DETALLE"),
  );
  if (indice < 0) return false;
  const { celda } = detalleNormalizado(texto);
  if (celda) {
    await updateRangeValues({
      fetchFn,
      accessToken,
      sheetId,
      range: `${a1Tab(tab)}!${toColLetters(indice + 1)}${fila}:${toColLetters(indice + 1)}${fila}`,
      values: [[celda]],
      valueInputOption: args.valueInputOption ?? "RAW",
    });
  }
  await anotarDetalleEnFila({ fetchFn, accessToken, sheetId, tab, header, textoDetalle: texto, fila });
  return true;
}

/**
 * Escribe la fila de un alta anclada en la columna A de la fila calculada, en
 * `USER_ENTERED`, y devuelve la fila escrita. Si el PUT falla, avisa con
 * `warningKey` y usa el append como red: se pierde la alineación, nunca el alta.
 *
 * El `DETALLE` de la fila sale del mismo sitio que en los segundos pasos
 * (`detalleNormalizado`) y su nota de `anotarDetalleEnFila`: el alta escribe la
 * fila entera —el dato no se puede quedar a medias en un segundo camino— y la
 * nota va después, best-effort.
 */
export async function escribirFilaAnclada(args: EscribirFilaAncladaArgs): Promise<number> {
  const { fetchFn, accessToken, sheetId, tab, warningKey } = args;
  // El `DETALLE` se normaliza en un solo sitio: trozos con ` · ` y cada uno
  // empezando en mayúscula, igual que quedó el histórico de las hojas.
  const indiceDetalle = args.header.findIndex(
    (nombre) => columnNameKey(String(nombre ?? "")) === columnNameKey("DETALLE"),
  );
  const valores = args.valores.map((valor, posicion) =>
    posicion === indiceDetalle ? detalleDeCelda(valor) : valor,
  );
  const fila = filaAnclada(args);
  const rango = `${a1Tab(tab)}!A${fila}:${toColLetters(valores.length)}${fila}`;
  try {
    await updateRangeValues({
      fetchFn,
      accessToken,
      sheetId,
      range: rango,
      values: [valores],
      valueInputOption: "USER_ENTERED",
    });
    await anotarDetalleEnFila({ ...args, valores, fila });
    return fila;
  } catch (error) {
    console.warn(warningKey, `${rango} rechazado (${String(error)}): se usa append`);
    await appendValuesRow({
      fetchFn,
      accessToken,
      sheetId,
      tab,
      row: valores,
      range: `${a1Tab(tab)}!A:${toColLetters(valores.length)}`,
    });
    return fila;
  }
}
