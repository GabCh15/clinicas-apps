import type { LeadRow } from "../adapters/base";

export const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";
export const PUSH_TIMEOUT_MS = 6000;

export interface PushArgs {
  fetchFn: typeof fetch;
  tokens: string[];
  title: string;
  body: string;
  data?: Record<string, unknown>;
  channelId?: string;
}

export type PushResult = { sent: true; count: number } | { sent: false; reason: string };

function isExpoToken(t: string): boolean {
  const s = t.trim();
  return s.startsWith("ExponentPushToken[") || s.startsWith("ExpoPushToken[");
}

export function parsePushTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && isExpoToken(s));
}

export function pushTitleFor(row: LeadRow, clinic: string): string {
  const name = row.nombre?.trim() ? row.nombre.trim() : "Nuevo lead";
  const slug = row.slug?.trim() ? ` · ${row.slug.trim()}` : "";
  return `${clinic}${slug} — ${name}`;
}

export function pushBodyFor(row: LeadRow): string {
  const tel = row.telefono?.trim() ? row.telefono.trim() : "";
  const email = row.email?.trim() ? ` · ${row.email.trim()}` : "";
  return tel ? `${tel}${email}` : "Tienes un nuevo lead";
}

/**
 * Envía push vía Expo Push Service. Nunca lanza: timeout, red o
 * respuesta no-200 se devuelven como {sent:false}.
 * Fetch inyectable para tests, igual patrón que notify.ts.
 */
export async function sendExpoPush(args: PushArgs): Promise<PushResult> {
  const { fetchFn, tokens, title, body, data, channelId } = args;
  const valid = tokens.map((t) => t.trim()).filter((t) => isExpoToken(t));
  if (valid.length === 0) return { sent: false, reason: "no_tokens" };

  const messages = valid.map((to) => ({
    to,
    title,
    body,
    data: data ?? {},
    sound: "default",
    priority: "high",
    ...(channelId ? { channelId } : {}),
  }));

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        /* seam sin AbortController */
      }
      const err = new Error("push_timeout");
      err.name = "TimeoutError";
      reject(err);
    }, PUSH_TIMEOUT_MS);
  });

  try {
    let res: Response;
    try {
      res = await Promise.race([
        fetchFn(EXPO_PUSH_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(messages),
          signal: controller.signal,
        }),
        timeout,
      ]);
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        return { sent: false, reason: "timeout" };
      }
      if (err instanceof TypeError) {
        try {
          res = await Promise.race([
            fetchFn(EXPO_PUSH_ENDPOINT, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(messages),
            }),
            timeout,
          ]);
        } catch (err2) {
          if (err2 instanceof Error && (err2.name === "TimeoutError" || err2.name === "AbortError")) {
            return { sent: false, reason: "timeout" };
          }
          return { sent: false, reason: err2 instanceof Error ? err2.message : "fetch_failed" };
        }
      } else {
        return { sent: false, reason: err instanceof Error ? err.message : "fetch_failed" };
      }
    }
    if (res!.status !== 200) return { sent: false, reason: `expo_${res!.status}` };
    return { sent: true, count: valid.length };
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return { sent: false, reason: "timeout" };
    }
    return { sent: false, reason: err instanceof Error ? err.message : "fetch_failed" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
