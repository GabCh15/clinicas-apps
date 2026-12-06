// Pure client helpers for FormLead / PixelManager.
// Injectable (query string / cookie header / stored consent value) so they
// stay unit-testable in plain vitest (no jsdom, no browser globals).

export const UTM_ALLOWLIST = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

export type Utms = Record<string, string>;
export type ConsentState = "granted" | "denied" | "unknown";

export const CONSENT_KEY = "cookie_consent";
export const LEAD_FIRED_KEY = "lead_fired";

export function collectUtms(query: string): Utms {
  const params = new URLSearchParams(query.startsWith("?") ? query : `?${query}`);
  const out: Utms = {};
  for (const key of UTM_ALLOWLIST) {
    const value = params.get(key);
    if (value) out[key] = value;
  }
  return out;
}

export function readCookie(cookieHeader: string, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      const value = part.slice(idx + 1).trim();
      return value || undefined;
    }
  }
  return undefined;
}

export interface LeadFormInput {
  clinic: string;
  nombre: string;
  telefono: string;
  email?: string;
  hijo?: string;
  horario?: HorarioSlot;
  slug?: string;
  motivo?: string;
  consulta?: string;
  situacion?: string;
  /** Financiación de Moratalaz: respuestas cerradas del formulario. */
  forma_pago?: string;
  nomina?: string;
  cuota_mensual?: string;
  /** 1 = contacto (ya guardado); 2 = completa la financiación de esa fila. */
  step?: number;
  /**
   * Id de la fila que creó el paso 1: el paso 2 completa ESA fila. La casa
   * decidió «siempre por id» (buscar por teléfono deja fuera cualquier fila a la
   * que le falte el dato), así que el id viaja en el cuerpo del alta.
   */
  lead_id?: string;
  documento?: DocumentoTipo;
  /** Tramo de edad (solo infantil con fields.edad; implantes no lo envía). */
  edad?: EdadTramo;
  consent: boolean;
  hp?: string;
  query: string;
  cookieHeader: string;
}

export type HorarioSlot = "manana" | "mediodia" | "tarde";
export type DocumentoTipo = "DNI" | "NIE" | "Otro";
/** Tramo de edad infantil (solo variante jornada con flag fields.edad). */
export type EdadTramo = "6-o-menos" | "7-o-mas";

export interface LeadPayload {
  clinic: string;
  nombre: string;
  telefono: string;
  email?: string;
  hijo?: string;
  horario?: HorarioSlot;
  slug?: string;
  motivo?: string;
  consulta?: string;
  situacion?: string;
  /** Financiación de Moratalaz: respuestas cerradas del formulario. */
  forma_pago?: string;
  nomina?: string;
  cuota_mensual?: string;
  /** 1 = contacto ya guardado; 2 = completa la financiación de esa fila. */
  step?: number;
  /** Fila del paso 1 que completa este envío (ver `LeadFormInput.lead_id`). */
  lead_id?: string;
  documento?: DocumentoTipo;
  edad?: EdadTramo;
  consent: boolean;
  hp: string;
  utms: Utms;
  /** Lead de prueba: el aviso va SOLO a los buzones internos (nunca al cliente). */
  test?: boolean;
  /**
   * Corrida del smoke: la fila se escribe y el píxel se dispara, pero no sale
   * ningún aviso. Sólo viaja junto a `test` (ver `buildLeadPayload`); el
   * servidor vuelve a exigir la pareja.
   */
  smoke?: boolean;
  fbc?: string;
  fbp?: string;
}

export function buildLeadPayload(input: LeadFormInput): LeadPayload {
  const payload: LeadPayload = {
    clinic: input.clinic,
    nombre: input.nombre.trim(),
    telefono: input.telefono.trim(),
    consent: input.consent,
    hp: input.hp ?? "",
    utms: collectUtms(input.query),
  };
  if (input.email?.trim()) payload.email = input.email.trim();
  if (input.hijo?.trim()) payload.hijo = input.hijo.trim();
  if (input.horario) payload.horario = input.horario;
  if (input.slug?.trim()) payload.slug = input.slug.trim();
  if (input.motivo?.trim()) payload.motivo = input.motivo.trim();
  if (input.consulta?.trim()) payload.consulta = input.consulta.trim();
  if (input.situacion?.trim()) payload.situacion = input.situacion.trim();
  if (typeof input.step === "number") payload.step = input.step;
  // El id de la fila que abrió el paso 1. Sin él, el paso 2 tendría que buscar
  // su fila por teléfono —y una fila sin teléfono (o con el móvil escrito de
  // otra forma) deja al paciente sin poder completar su solicitud.
  if (input.lead_id?.trim()) payload.lead_id = input.lead_id.trim();
  if (input.forma_pago?.trim()) payload.forma_pago = input.forma_pago.trim();
  if (input.nomina?.trim()) payload.nomina = input.nomina.trim();
  if (input.cuota_mensual?.trim()) payload.cuota_mensual = input.cuota_mensual.trim();
  if (input.documento) payload.documento = input.documento;
  if (input.edad) payload.edad = input.edad;
  // `?test=1` en la URL marca el lead como prueba: el aviso va solo a los
  // buzones internos, así un test nunca le llega por correo al cliente.
  const testParams = new URLSearchParams(input.query.startsWith("?") ? input.query : `?${input.query}`);
  const esPrueba = testParams.get("test") === "1";
  if (esPrueba) payload.test = true;
  // `smoke=1` sólo viaja PEGADO a `test=1`: es la marca de una corrida del
  // smoke, no un interruptor que un visitante pueda añadir a la URL para
  // silenciar el aviso de su propio lead. Sin `test`, el parámetro se ignora
  // aquí y el servidor lo vuelve a exigir por su cuenta.
  if (esPrueba && testParams.get("smoke") === "1") payload.smoke = true;
  const fbc = readCookie(input.cookieHeader, "_fbc");
  const fbp = readCookie(input.cookieHeader, "_fbp");
  if (fbc) payload.fbc = fbc;
  if (fbp) payload.fbp = fbp;
  return payload;
}

export function leadErrorMessage(code: string | undefined): string {
  switch (code) {
    case "invalid_nombre":
      return "Indica tu nombre (mínimo 2 letras).";
    case "invalid_telefono":
      return "Revisa el teléfono: usa solo números (6 a 15 dígitos).";
    case "invalid_email":
      return "Revisa el email, parece incompleto.";
    case "invalid_consent":
      return "Necesitamos tu consentimiento para contactarte.";
    case "invalid_horario":
      return "Elige en qué horario prefieres que te llamemos.";
    case "invalid_documento":
      return "Revisa el tipo de documento seleccionado.";
    case "invalid_consulta":
      return "Revisa el motivo de consulta indicado.";
    case "invalid_situacion":
      return "Revisa la situación descrita.";
    case "invalid_edad":
      return "Indica la edad de tu peque.";
    case "missing_lead_id":
      return "Falta el identificador del primer paso. Vuelve a empezar desde el paso 1.";
    case "lead_not_found":
      return "No encontramos tu candidatura. Vuelve a empezar desde el paso 1.";
    case "invalid_motivacion":
      return "Tu mensaje supera los 2000 caracteres.";
    case "rate_limited":
      return "Demasiados intentos. Espera un minuto e inténtalo de nuevo.";
    default:
      return "No pudimos enviar tu solicitud. Inténtalo de nuevo.";
  }
}

export function getConsent(stored: string | null): ConsentState {
  if (stored === "granted") return "granted";
  if (stored === "denied") return "denied";
  return "unknown";
}

export function shouldFireLead(args: {
  path: string;
  leadOk: boolean;
  alreadyFired: boolean;
}): boolean {
  // NOTA producto (sanchez-infantil-edad, consolidación 2026-09-29):
  // /gracias-vuelta-peques NO está en la lista a propósito — los leads ≤6
  // se guardan pero no disparan el evento de conversión para que Meta
  // aprenda a no traerlos. La única ruta de conversión es /gracias.
  return (
    args.path === "/gracias" &&
    args.leadOk &&
    !args.alreadyFired
  );
}
