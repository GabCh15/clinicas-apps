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
  if (!res.ok) throw new Error("sheets_token_failed");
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
}

/** GET header range → PUT header when empty → POST append row (USER_ENTERED). */
export async function ensureHeaderAndAppend(args: AppendArgs): Promise<void> {
  const { fetchFn, accessToken, sheetId, tab, header, row } = args;
  const auth = { Authorization: `Bearer ${accessToken}` };
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values`;
  const lastCol = String.fromCharCode(64 + header.length); // A=1 → header.length cols
  const headerRange = encodeURIComponent(`${tab}!A1:${lastCol}1`);

  const getRes = await fetchFn(`${base}/${headerRange}`, { headers: auth });
  if (!getRes.ok) throw new Error("sheets_append_failed");
  const current = (await getRes.json()) as { values?: unknown };
  const needsHeader =
    !Array.isArray(current.values) ||
    current.values.length === 0 ||
    (Array.isArray(current.values[0]) && (current.values[0] as unknown[]).length === 0);

  if (needsHeader) {
    const putRes = await fetchFn(`${base}/${headerRange}?valueInputOption=USER_ENTERED`, {
      method: "PUT",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [header] }),
    });
    if (!putRes.ok) throw new Error("sheets_append_failed");
  }

  const appendRes = await fetchFn(
    `${base}/${encodeURIComponent(tab)}:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [row] }),
    },
  );
  if (!appendRes.ok) throw new Error("sheets_append_failed");
}
