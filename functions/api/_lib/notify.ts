import type { LeadRow } from "../adapters/base";

export const RESEND_ENDPOINT = "https://api.resend.com/emails";
export const NOTIFY_TIMEOUT_MS = 6000;
export const DEFAULT_NOTIFY_TO = "Seguimiento.leads@creativebrainly.com";

export interface NotifyArgs {
  fetchFn: typeof fetch;
  apiKey: string;
  from: string;
  to: string;
  row: LeadRow;
  clinic: string;
  redirect: string;
}

export type NotifyResult = { sent: true } | { sent: false; reason: string };

function textFor(row: LeadRow, clinic: string, redirect: string): string {
  const dash = "—";
  const slug = row.slug?.trim() ? row.slug : "general";
  const utmEntries = Object.entries(row.utms ?? {}).filter(
    ([, v]) => typeof v === "string" && v.length > 0,
  );
  const lines = [
    `Fecha entrada: ${new Date().toISOString()}`,
    `Nombre: ${row.nombre || dash}`,
    `Móvil: ${row.telefono || dash}`,
    `Email: ${row.email || dash}`,
    `Clínica: ${clinic}`,
    `Slug: ${slug}`,
    `Edad: ${row.edad || dash}`,
    `Consulta: ${row.consulta || dash}`,
    `Destino: ${redirect}`,
    utmEntries.length > 0
      ? `UTMs: ${utmEntries.map(([k, v]) => `${k}=${v}`).join(", ")}`
      : `UTMs: ${dash}`,
  ];
  return lines.join("\n");
}

/**
 * Envía el aviso de lead vía Resend. Nunca lanza: cualquier fallo de red,
 * timeout o respuesta no-2xx se devuelve como `{sent:false, reason}`.
 * El fetch va inyectado (tests) — nunca se importa el fetch global aquí.
 */
export async function sendLeadNotification(args: NotifyArgs): Promise<NotifyResult> {
  const { fetchFn, apiKey, from, to, row, clinic, redirect } = args;
  const slug = row.slug?.trim() ? row.slug : "general";
  const subject = `[${clinic}] Nuevo lead — ${slug}`;
  const text = textFor(row, clinic, redirect);
  const body = JSON.stringify({ from, to: [to], subject, text });

  // Timeout defensivo en dos capas: AbortController (el fetch real lo
  // respeta) + Promise.race (resuelve igual aunque el seam de tests ignore
  // la señal y nunca rechace).
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        /* seam sin AbortController: el race igual resuelve */
      }
      const err = new Error("notify_timeout");
      err.name = "TimeoutError";
      reject(err);
    }, NOTIFY_TIMEOUT_MS);
  });

  try {
    let res: Response;
    try {
      res = await Promise.race([
        fetchFn(RESEND_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body,
          signal: controller.signal,
        }),
        timeout,
      ]);
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        return { sent: false, reason: "timeout" };
      }
      // Seam de tests que no soporta `signal` en init: reintento defensivo
      // sin señal (el race de arriba sigue acotando el tiempo total).
      if (err instanceof TypeError) {
        try {
          res = await Promise.race([
            fetchFn(RESEND_ENDPOINT, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
              },
              body,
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
    if (!res!.ok) return { sent: false, reason: `resend_${res!.status}` };
    return { sent: true };
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return { sent: false, reason: "timeout" };
    }
    return { sent: false, reason: err instanceof Error ? err.message : "fetch_failed" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
