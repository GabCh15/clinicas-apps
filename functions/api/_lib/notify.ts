import type { LeadRow } from "../adapters/base";

export const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
export const NOTIFY_TIMEOUT_MS = 6000;
export const DEFAULT_NOTIFY_TO = "gabch15@hotmail.com,Seguimiento.leads@creativebrainly.com";
export const DEFAULT_NOTIFY_FROM = "lead@publiparadentistas.com";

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

function brevoHeaders(apiKey: string): Record<string, string> {
  // OJO: Brevo autentica con el header `api-key`, NO con Bearer.
  return { "api-key": apiKey, "Content-Type": "application/json" };
}

/**
 * Envía el aviso de lead vía Brevo (SMTP API v3). Nunca lanza: cualquier
 * fallo de red, timeout o respuesta distinta de 201 se devuelve como
 * `{sent:false, reason}`.
 * El fetch va inyectado (tests) — nunca se importa el fetch global aquí.
 */
export async function sendLeadNotification(args: NotifyArgs): Promise<NotifyResult> {
  const { fetchFn, apiKey, from, to, row, clinic, redirect } = args;
  const slug = row.slug?.trim() ? row.slug : "general";
  const subject = `[${clinic}] Nuevo lead — ${slug}`;
  const text = textFor(row, clinic, redirect);
  // Destinos separados por coma (default: los dos correos de seguimiento).
  const recipients = to.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  if (recipients.length === 0) return { sent: false, reason: "no_recipients" };
  const body = JSON.stringify({ sender: { email: from }, to: recipients.map((email) => ({ email })), subject, textContent: text });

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
        fetchFn(BREVO_ENDPOINT, {
          method: "POST",
          headers: brevoHeaders(apiKey),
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
            fetchFn(BREVO_ENDPOINT, {
              method: "POST",
              headers: brevoHeaders(apiKey),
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
    // Brevo responde 201 Created en envío aceptado: solo eso cuenta como éxito.
    if (res!.status !== 201) return { sent: false, reason: `brevo_${res!.status}` };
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
