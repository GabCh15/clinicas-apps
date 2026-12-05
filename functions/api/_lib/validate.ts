import { isAllowedClinic } from "../../../src/config/clinic";
import { decodeTrinidadAnswers } from "../../../src/lib/trinidad-questionnaire";
import { isDentalaraImplantesSlug } from "../adapters/dentalara";
import { esSlugTrinidad } from "../adapters/trinidad-fonolla";
import type { DocumentoTipo, LeadRow } from "../adapters/base";
import { extractPequesAge } from "./peques";

export const DOCUMENTOS = ["DNI", "NIE", "Otro"] as const;

/**
 * Landings de KP Dental con formulario en UN SOLO PASO: nombre, teléfono, email
 * opcional y el texto informativo de consentimiento (S20). El alta se guarda y
 * se avisa en la misma petición, así que estas landings NO exigen `horario` ni
 * `situacion`.
 *
 * Cada sede tiene su landing y su pestaña, pero la regla es la misma: el slug es
 * la única señal.
 *
 * Cualquier otro slug de KP (`impl` hoy) y cualquier otra clínica conservan su
 * regla de siempre: esto NO es una lista de slugs de KP ni un interruptor
 * global.
 */
export const KP_SEDE_SLUGS = ["moratalaz", "av-asturias"] as const;

/** True si el slug es una landing de sede de KP (sin mirar la clínica). */
export function isKpSedeSlug(slug: string | undefined): boolean {
  return (KP_SEDE_SLUGS as readonly string[]).includes((slug ?? "").trim());
}

/** True sólo en las landings de sede de KP Dental: por clínica Y por slug. */
export function isKpSede(clinic: string | undefined, slug: string | undefined): boolean {
  return clinic === "kp-dental" && isKpSedeSlug(slug);
}

/** Formulario progresivo propio de la landing local de Fades. */
export function isFadesCarmonaTwoStep(clinic: string | undefined, slug: string | undefined): boolean {
  return clinic === "fades" && (slug ?? "").trim() === "carmona";
}

export function isBarbaraNavidad(clinic: string | undefined, slug: string | undefined): boolean {
  return clinic === "barbara-lizaur" && slug === "navidad";
}

export interface LeadInput {
  clinic: string;
  /**
   * Contact data of the lead. Optional at the type level because the second
   * step of a questionnaire only carries the row id and its answers: the row
   * already has the name and the phone, and `validateLead` decides per flow
   * whether they are required.
   */
  nombre?: string;
  telefono?: string;
  email?: string;
  hijo?: string;
  horario?: string;
  slug?: string;
  consulta?: string;
  situacion?: string;
  /** Financiación cerrada (Moratalaz): nunca texto libre. */
  forma_pago?: string;
  nomina?: string;
  cuota_mensual?: string;
  /** Selector cerrado de catálogo comercial (RGPD: sustituye al texto libre). */
  motivo?: string;
  documento?: string;
  /** Tramo de edad infantil (solo lo envía la variante con fields.edad). */
  edad?: string;
  /**
   * Explicit consent of the contact form. Every form of a patient sends it as
   * `true` from a real checkbox; the second step of a questionnaire that was
   * already consented does not send it again (the row it completes is the one
   * that consent created), so the field is optional at the type level and
   * `validateLead` decides per flow.
   */
  consent?: unknown;
  hp?: string;
  utms?: Record<string, unknown>;
  fbc?: string;
  fbp?: string;
  lead_id?: string;
  step?: number;
  estado?: string;
  autonomo?: string;
  exp_venta?: string;
  cierre_3k?: string;
  exp_dental?: string;
  exp_cierres?: string;
  titulacion?: string;
  experiencia?: string;
  manejo_radio?: string;
  manejo_orto?: string;
  manejo_cirugia?: string;
  manejo_esterilizacion?: string;
  manejo_gesden?: string;
  apoyo_recepcion?: string;
  motivacion?: string;
  /** Lead de prueba: el aviso va SOLO a buzones internos, nunca al cliente. */
  test?: boolean;
  /**
   * Corrida del smoke (`?test=1&smoke=1`): la fila se escribe y el píxel se
   * dispara, pero NO se envía correo ni push. Sólo vale junto a `test`: sin la
   * pareja se ignora, para que nadie silencie el aviso de un lead real
   * añadiendo un parámetro a mano.
   */
  smoke?: boolean;
}

export type ValidateResult =
  | { ok: true; spam: boolean; row: LeadRow; smoke: boolean }
  | { ok: false; error: string };

const UTM_ALLOW = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

export function sanitizeUtms(raw: Record<string, unknown> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of UTM_ALLOW) {
    const v = raw[k];
    if (typeof v === "string" && v.length > 0 && v.length <= 300) out[k] = v;
  }
  return out;
}

export function normalizePhone(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  // Solo dígitos + separadores visuales (espacios, guiones, paréntesis,
  // puntos) y un "+" inicial opcional. Cualquier otra cosa (letras, "+" en
  // medio, etc.) invalida.
  if (!/^\+?[\d\s\-().]+$/.test(t)) return null;
  const normalized = t.startsWith("+")
    ? `+${t.slice(1).replace(/[\s\-().]/g, "")}`
    : t.replace(/[\s\-().]/g, "");
  const digits = normalized.startsWith("+") ? normalized.slice(1) : normalized;
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length < 6 || digits.length > 15) return null;
  return normalized;
}

function isEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}

/**
 * La pareja completa: `smoke` sólo silencia el aviso cuando el alta YA es de
 * prueba (`test`). Sin `test`, `smoke` se ignora — ni siquiera se propaga —
 * para que nadie pueda apagar el aviso de un lead real añadiendo un parámetro.
 * Se comprueba aquí, en el servidor, y no sólo en el cliente: un cuerpo escrito
 * a mano también pasa por esta puerta.
 */
export function esSmokeDePrueba(input: LeadInput): boolean {
  return input.test === true && input.smoke === true;
}

export function validateLead(input: LeadInput): ValidateResult {
  const smoke = esSmokeDePrueba(input);
  if (!isAllowedClinic(input.clinic)) return { ok: false, error: "invalid_clinic" };
  const spam = typeof input.hp === "string" && input.hp.trim().length > 0;
  // Vuelta-cole (sanchez-arranz): todos los datos de contacto pasan a
  // opcionales menos el teléfono; el radio de edad sigue requerido (routing
  // 6-/7+, ver abajo). Otros slugs/clínicas sin cambios.
  const slugEarly = typeof input.slug === "string" ? input.slug.trim() : "";
  const isVueltaCole = input.clinic === "sanchez-arranz" && slugEarly === "vuelta-cole";
  // Las landings de Trinidad: "sonrisa" hoy y "vuelta-cole" en las filas viejas.
  // Comparar solo contra el slug histórico exigía `horario` a un formulario que
  // no lo pregunta, y toda alta acababa en "Elige en qué horario prefieres…".
  const isTrinidadVueltaCole = input.clinic === "trinidad-fonolla" && esSlugTrinidad(slugEarly);
  const isGoiPeques = input.clinic === "goi" && slugEarly === "peques";
  // Alineadores GOI y su versión aislada /navidad captan el teléfono como único
  // dato de contacto obligatorio. El nombre y el horario se guardan vacíos
  // cuando el paciente no los facilita.
  const isGoiPhoneOnlyCampaign =
    input.clinic === "goi" && (slugEarly === "alineadores" || slugEarly === "navidad");
  const step = typeof input.step === "number" && Number.isFinite(input.step) ? input.step : 1;
  /**
   * Second step of the Trinidad Fonollá questionnaire: the row already exists
   * (step 1) and the request only carries its opaque `lead_id` plus the closed
   * answers, so no contact field is asked —or required— again. Consent was
   * captured in step 1 and is what created that row.
   */
  const isTrinidadQuestions = isTrinidadVueltaCole && step === 2;
  // S20: las landings de sede de KP ya no son un flujo de dos pasos; siguen
  // exentas de `horario` (y de `situacion`) porque el alta se cierra en una
  // sola petición.
  const isKpSedeLanding = isKpSede(input.clinic, slugEarly);
  // Moratalaz pide la financiación en una pantalla aparte: el paso 1 guarda el
  // contacto (para poder llamar aunque abandone) y el paso 2 la completa.
  const isKpMoratalazDosPasos = input.clinic === "kp-dental" && slugEarly === "moratalaz";
  // La landing de implantes de Bárbara Lizaur replica el formulario de un
  // solo paso de KP: nombre, teléfono y email opcional. Su pestaña admite la
  // columna HORARIO vacía, por lo que no se inventa una franja al usuario.
  const isBarbaraLizaurImplantes = input.clinic === "barbara-lizaur" && slugEarly === "implantes";
  const isNavidad = isBarbaraNavidad(input.clinic, slugEarly);
  // La landing de implantes de Doctor Tourón (`/impl`) replica el formulario de
  // un solo paso: nombre, teléfono y email. No pregunta horario, así que no se
  // le puede exigir; su pestaña admite la columna vacía.
  const isTouronImplantes = input.clinic === "doctor-touron" && slugEarly === "impl";
  // La landing de implantes de Laheradental (`/impl`) usa el mismo formulario
  // compartido de un solo paso: nombre, teléfono y email opcional. No pregunta
  // horario, así que no se le puede exigir; su pestaña admite la columna vacía.
  const isLaheraImpl = input.clinic === "lahera-dental" && slugEarly === "impl";
  const isFadesTwoStep = isFadesCarmonaTwoStep(input.clinic, slugEarly);
  const isPatientTwoStep = isFadesTwoStep;
  const nombre = (input.nombre ?? "").trim();
  if (nombre.length === 0) {
    if (!isVueltaCole && !isGoiPhoneOnlyCampaign && !isTrinidadQuestions) {
      return { ok: false, error: "invalid_nombre" };
    }
  } else if (nombre.length < 2 || nombre.length > 120) {
    return { ok: false, error: "invalid_nombre" };
  }
  const tel = normalizePhone(String(input.telefono ?? ""));
  if (!tel && !isTrinidadQuestions) return { ok: false, error: "invalid_telefono" };
  if (input.consent !== true && !isTrinidadQuestions) {
    return { ok: false, error: "invalid_consent" };
  }
  const email = (input.email ?? "").trim();
  // Email opcional en todos los formularios de pacientes (RGPD): si viene,
  // debe tener formato válido. El reclutamiento sigue exigiéndolo (ver
  // validateDentalara) y sus formularios no se tocan.
  if (email && !isEmail(email)) {
    return { ok: false, error: "invalid_email" };
  }
  const HORARIOS = ["manana", "mediodia", "tarde"] as const;
  const isSanchez = input.clinic === "sanchez-arranz";
  const isDentalara = input.clinic === "dentalara";
  if (isDentalara) {
    return validateDentalara(input, { nombre, tel: tel ?? "", email, spam });
  }
  if (typeof input.horario === "string" && input.horario.length > 0) {
    if (!(HORARIOS as readonly string[]).includes(input.horario)) {
      return { ok: false, error: "invalid_horario" };
    }
  } else if (
    !isSanchez &&
    !isTrinidadVueltaCole &&
    !isGoiPeques &&
    !isGoiPhoneOnlyCampaign &&
    !isKpSedeLanding &&
    !isBarbaraLizaurImplantes &&
    !isNavidad &&
    !isTouronImplantes &&
    !isLaheraImpl &&
    !(isPatientTwoStep && step === 1)
  ) {
    return { ok: false, error: "invalid_horario" };
  }
  const hijo = typeof input.hijo === "string" ? input.hijo.trim() : "";
  // The kid is identity of the signup (step 1). Step 2 completes that same row
  // with the questionnaire, so it does not ask for the kid again.
  if (hijo.length > 120 || (isTrinidadVueltaCole && !isTrinidadQuestions && !hijo)) {
    return { ok: false, error: "invalid_hijo" };
  }
  if (isGoiPeques && extractPequesAge(hijo) === undefined) {
    return { ok: false, error: "invalid_hijo" };
  }
  const slug = typeof input.slug === "string" ? input.slug.trim() : "";
  if (slug.length > 120) return { ok: false, error: "invalid_slug" };
  const consulta = typeof input.consulta === "string" ? input.consulta.trim() : "";
  if (consulta.length > 120) return { ok: false, error: "invalid_consulta" };
  const situacion = typeof input.situacion === "string" ? input.situacion.trim() : "";
  if (situacion.length > 300) return { ok: false, error: "invalid_situacion" };
  if (isPatientTwoStep && step === 2 && situacion.length < 2) {
    return { ok: false, error: "invalid_situacion" };
  }
  if (isPatientTwoStep && step === 2) {
    const leadId = typeof input.lead_id === "string" ? input.lead_id.trim() : "";
    if (!leadId) return { ok: false, error: "missing_lead_id" };
  }
  if (isTrinidadQuestions) {
    // No cookie: the questionnaire is bound to the row by its opaque id, so
    // without it the answers have nowhere to go and the request is refused
    // instead of dropped in silence.
    const leadId = typeof input.lead_id === "string" ? input.lead_id.trim() : "";
    if (!leadId) return { ok: false, error: "missing_lead_id" };
    // Closed catalog only (no free text about health): an unknown code is a
    // rejected body, never a cell with the patient's words in it.
    if (!decodeTrinidadAnswers(situacion)) return { ok: false, error: "invalid_situacion" };
  }
  // Financiación de Moratalaz: opcional; si viene, tiene que ser una de las
  // opciones que el formulario ofrece. Nunca texto libre: es salud y dinero.
  const FORMAS_PAGO = ["pago-unico", "mensualidades", "ahora-no"] as const;
  const CUOTAS = ["menos-150", "150-400", "mas-400"] as const;
  const formaPago = typeof input.forma_pago === "string" ? input.forma_pago.trim() : "";
  if (formaPago && !(FORMAS_PAGO as readonly string[]).includes(formaPago)) {
    return { ok: false, error: "invalid_forma_pago" };
  }
  const nomina = typeof input.nomina === "string" ? input.nomina.trim() : "";
  if (nomina && nomina !== "si" && nomina !== "no") {
    return { ok: false, error: "invalid_nomina" };
  }
  const cuota = typeof input.cuota_mensual === "string" ? input.cuota_mensual.trim() : "";
  if (cuota && !(CUOTAS as readonly string[]).includes(cuota)) {
    return { ok: false, error: "invalid_cuota_mensual" };
  }
  const leadIdMoratalaz =
    isKpMoratalazDosPasos && step === 2 && typeof input.lead_id === "string"
      ? input.lead_id.trim()
      : "";
  if (isNavidad && step === 2 && !/^bl-[0-9a-f]{16}$/.test(input.lead_id ?? "")) {
    return { ok: false, error: "missing_lead_id" };
  }
  if ((isKpMoratalazDosPasos || isNavidad) && step === 2) {
    if (!formaPago) return { ok: false, error: "invalid_forma_pago" };
    if (formaPago === "mensualidades" && !nomina) return { ok: false, error: "invalid_nomina" };
    if (formaPago === "mensualidades" && !cuota) return { ok: false, error: "invalid_cuota_mensual" };
  }
  const documento = typeof input.documento === "string" ? input.documento.trim() : "";
  if (documento && !(DOCUMENTOS as readonly string[]).includes(documento)) {
    return { ok: false, error: "invalid_documento" };
  }
  // Tramo de edad infantil: opcional (implantes no lo envía); si viene,
  // debe ser uno de los dos valores del radio. El consentimiento sigue
  // exigiéndose con consent === true en TODOS los formularios — la variante
  // infantil-edad lo envía como true implícito (hidden "on"), sin checkbox.
  const EDADES = ["6-o-menos", "7-o-mas"] as const;
  const edad = typeof input.edad === "string" ? input.edad.trim() : "";
  if (edad && !(EDADES as readonly string[]).includes(edad)) {
    return { ok: false, error: "invalid_edad" };
  }
  // Vuelta-cole (sanchez-arranz) exige el tramo de edad: sin él no se puede
  // filtrar (6 o menos → /gracias-vuelta-peques). 7 exactos van al flujo normal
  // ("7-o-mas"). Resto de slugs/clínicas intactos (edad opcional).
  if (input.clinic === "sanchez-arranz" && slug === "vuelta-cole" && !edad) {
    return { ok: false, error: "invalid_edad" };
  }
  const row: LeadRow = {
    nombre,
    telefono: tel ?? "",
    consent: true,
    clinic: input.clinic,
    utms: sanitizeUtms((input.utms ?? {}) as Record<string, unknown>),
  };
  if (email) row.email = email;
  if (hijo) row.hijo = hijo;
  if (edad) row.edad = edad as (typeof EDADES)[number];
  if (slug) row.slug = slug;
  // NFC: teclados/IMEs pueden emitir la tilde descompuesta (NFD) y el
  // catálogo está en NFC; sin normalizar, un valor válido se rechazaría.
  const motivo = typeof input.motivo === "string" ? input.motivo.normalize("NFC").trim() : "";
  if (motivo) {
    // Selector cerrado (todas las clínicas): solo catálogo. Un valor fuera
    // del catálogo se rechaza con el código histórico; el frontend ya no
    // envía texto libre. Gana al `consulta` legacy si vinieran ambos.
    if (!(MOTIVOS_CATALOGO as readonly string[]).includes(motivo)) {
      return { ok: false, error: "invalid_consulta" };
    }
    row.consulta = motivo;
  } else if (consulta) row.consulta = consulta;
  if (situacion) row.situacion = situacion;
  if (leadIdMoratalaz) row.lead_id = leadIdMoratalaz;
  if (formaPago) row.forma_pago = formaPago;
  if (nomina) row.nomina = nomina;
  if (cuota) row.cuota_mensual = cuota;
  if (documento) row.documento = documento as DocumentoTipo;
  if (typeof input.horario === "string" && (HORARIOS as readonly string[]).includes(input.horario)) {
    row.horario = input.horario as (typeof HORARIOS)[number];
  }
  if (typeof input.fbc === "string" && input.fbc) row.fbc = input.fbc;
  if (typeof input.fbp === "string" && input.fbp) row.fbp = input.fbp;
  if (typeof input.lead_id === "string" && input.lead_id) row.lead_id = input.lead_id;
  if (isNavidad) {
    row.step = step === 2 ? 2 : 1;
    if (row.step === 1) delete row.lead_id;
  } else if (typeof input.step === "number" && Number.isFinite(input.step)) row.step = input.step;
  if (typeof input.estado === "string" && input.estado) row.estado = input.estado;
  if (input.test === true) row.test = true;
  // `smoke` NO viaja en la fila: no es una columna de la hoja ni debe acabar
  // escrita por un adaptador. Viaja aparte, como decisión de este alta.
  return { ok: true, spam, row, smoke };
}

const DENTALARA_MAX_SELECT = 200;

/** Catálogo comercial cerrado del selector `motivo` (RGPD: sin texto libre). Vale para todas las clínicas: son etiquetas genéricas de catálogo. */
export const MOTIVOS_CATALOGO = [
  "Valoración de implantes",
  "Valoración general",
  "Ortodoncia / Alineación",
  "Estética dental",
  "Otro",
] as const;

function dentalaraSelect(input: LeadInput, key: keyof LeadInput, code: string): string | { ok: false; error: string } {
  const v = typeof input[key] === "string" ? (input[key] as string).trim() : "";
  if (!v || v.length > DENTALARA_MAX_SELECT) return { ok: false, error: code };
  return v;
}

/**
 * Reclutamiento dentalara en 2 pasos (exime `horario`):
 * paso 1 = nombre+teléfono+email+consent (crea fila);
 * paso 2 = selects obligatorios por slug + motivacion ≤2000 (misma fila).
 */
function validateDentalara(
  input: LeadInput,
  base: { nombre: string; tel: string; email: string; spam: boolean },
): ValidateResult {
  const row: LeadRow = {
    nombre: base.nombre,
    telefono: base.tel,
    consent: true,
    clinic: input.clinic,
    utms: sanitizeUtms((input.utms ?? {}) as Record<string, unknown>),
  };
  const slug = typeof input.slug === "string" ? input.slug.trim() : "";
  if (slug.length > 120) return { ok: false, error: "invalid_slug" };
  // Reclutamiento: el email sigue siendo obligatorio (flujo de empleo
  // intacto). Solo la landing de implantes lo tiene opcional.
  if (!isDentalaraImplantesSlug(slug) && !base.email) {
    return { ok: false, error: "invalid_email" };
  }
  if (base.email) row.email = base.email;
  if (slug) row.slug = slug;
  const step = typeof input.step === "number" && Number.isFinite(input.step) ? input.step : 1;
  row.step = step;
  if (input.test === true) row.test = true;
  const smoke = esSmokeDePrueba(input);
  if (typeof input.fbc === "string" && input.fbc) row.fbc = input.fbc;
  if (typeof input.fbp === "string" && input.fbp) row.fbp = input.fbp;
  if (step === 1) {
    // Landing de implantes (UN paso): la columna "HORARIO PARA LLAMAR /
    // MOTIVO DE CONSULTA" de `LEADS_IMPLANTES` se alimenta SOLO del selector
    // cerrado `motivo` (catálogo comercial RGPD) o, en compatibilidad con
    // envíos previos, del `consulta` legacy. Nunca texto libre nuevo: un
    // motivo fuera del catálogo se rechaza con el mismo código histórico.
    if (isDentalaraImplantesSlug(slug)) {
      const motivo = typeof input.motivo === "string" ? input.motivo.normalize("NFC").trim() : "";
      if (motivo) {
        if (!(MOTIVOS_CATALOGO as readonly string[]).includes(motivo)) {
          return { ok: false, error: "invalid_consulta" };
        }
        row.consulta = motivo;
      } else {
        const consulta = typeof input.consulta === "string" ? input.consulta.trim() : "";
        if (consulta.length > 120) return { ok: false, error: "invalid_consulta" };
        if (consulta) row.consulta = consulta;
      }
    }
    return { ok: true, spam: base.spam, row, smoke };
  }
  const leadId = typeof input.lead_id === "string" ? input.lead_id.trim() : "";
  if (!leadId) return { ok: false, error: "missing_lead_id" };
  row.lead_id = leadId;
  const motivacion = typeof input.motivacion === "string" ? input.motivacion.trim() : "";
  if (motivacion.length > 2000) return { ok: false, error: "invalid_motivacion" };
  if (motivacion) row.motivacion = motivacion;
  if (slug === "reclutamiento-tcae") {
    for (const [key, code] of [
      ["titulacion", "invalid_titulacion"],
      ["experiencia", "invalid_experiencia"],
      ["manejo_gesden", "invalid_manejo_gesden"],
      ["manejo_radio", "invalid_manejo_radio"],
      ["manejo_esterilizacion", "invalid_manejo_esterilizacion"],
      ["manejo_cirugia", "invalid_manejo_cirugia"],
      ["manejo_orto", "invalid_manejo_orto"],
      ["apoyo_recepcion", "invalid_apoyo_recepcion"],
    ] as const) {
      const v = dentalaraSelect(input, key, code);
      if (typeof v !== "string") return v;
      (row[key] as string) = v;
    }
    return { ok: true, spam: base.spam, row, smoke };
  }
  for (const [key, code] of [
    ["autonomo", "invalid_autonomo"],
    ["exp_venta", "invalid_exp_venta"],
    ["cierre_3k", "invalid_cierre_3k"],
    ["exp_dental", "invalid_exp_dental"],
    ["exp_cierres", "invalid_exp_cierres"],
  ] as const) {
    const v = dentalaraSelect(input, key, code);
    if (typeof v !== "string") return v;
    (row[key] as string) = v;
  }
  return { ok: true, spam: base.spam, row, smoke };
}
