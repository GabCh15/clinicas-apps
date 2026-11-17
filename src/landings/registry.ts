/**
 * Landing declarations: the single source of truth for what a landing IS.
 *
 * Today a landing is a bespoke `.astro` page with a bag of hardcoded form props,
 * plus a slug in a manual allowlist, plus a tab name inside an adapter. This
 * module turns the *contract* half of that into data, so the page only carries
 * content (copy and layout) and everything else is derived:
 *
 *   declaration → form props · queue tab · sheet columns · pixel event · route
 *
 * A landing that wants to leave the mould sets `custom: true`: it keeps its own
 * page, and the minimum contract (slug, clinic, queue, fields, event) still holds.
 */
import type { QueueIdentity } from "../../functions/api/_lib/sheetContract";
import {
  SHEET_LANDING_FIELDS,
  requiredQueueHeader,
} from "../../functions/api/_lib/sheetContract";

/** What a landing collects. Everything else is derived from this. */
export interface LandingFields {
  /** Always present in practice; kept explicit for clarity. */
  nombre?: boolean;
  telefono?: boolean;
  /** `"opcional"` relaxes the email (and shows it as optional in the form). */
  email?: "requerido" | "opcional";
  /** The kid: name and age (`NOMBRE Y EDAD DEL NIÑO`). */
  hijo?: boolean;  /** The 6-o-menos / 7-o-mas radio that routes the thank-you page. */
  edadTramo?: boolean;
  /** Free text of the lead (`HORARIO PARA LLAMAR / MOTIVO DE CONSULTA`). */
  consulta?: boolean;
  /** Older implants/agosto field (`SITUACION`). */
  situacion?: boolean;
  /** `DOCUMENTO` (DNI/NIE/Otro). */
  documento?: boolean;
  /** Preferred call window (Mañana/Mediodía/Tarde). */
  horario?: boolean;
}

/** Work category of a landing: it decides the colour of its queue tab. */
export type LandingCategory = "implantes" | "infantil" | "estetica" | "ortodoncia";

/** A conversion event the landing fires on its thank-you page. */
export interface LandingEvent {
  name: string;
  kind: "custom" | "standard";
}

/** A form instance on the page (the same landing usually mounts several). */
export interface FormInstance {
  id: string;
  variant: "medio" | "superior";
}

/** The declaration of one landing. */
export interface LandingDeclaration {
  /** Public route: `/<slug>`. */
  slug: string;
  clinic: string;
  category: LandingCategory;
  /** Queue tab where the clinic works these leads (canonical name). */
  queue: string;
  /** Identity fields the app writes in that queue tab. */
  identity: QueueIdentity;
  fields: LandingFields;
  consent: "notice" | "checkbox";
  /** Privacy text shown in `notice` mode. */
  consentText?: string;
  submitLabel: string;
  /** What the notice says the call is for ("una valoración estética"). */
  noticePurpose?: string;
  /** Where the form redirects after a successful submit. */
  thankYou: string;
  event: LandingEvent;
  whatsapp?: { number: string; text: string };
  /** Form instances mounted on the page, in document order. */
  instances: FormInstance[];
  /** Escape hatch: the page is hand-built and only the contract is derived. */
  custom?: boolean;
  /** Placeholders, when the landing needs its own wording. */
  placeholders?: {
    nombre?: string;
    telefono?: string;
    email?: string;
    consulta?: string;
  };
  consultaRows?: number;
}

const CONSENT_VUELTA_COLE =
  "Al enviar este formulario aceptas nuestra política de privacidad y aceptas que podamos llamarte para agendar una valoración infantil.";

/**
 * Declared landings. Order is irrelevant; the slug is the key.
 *
 * Note the two different meanings, which are easy to confuse:
 *  - `fields.*`    = what the FORM collects (a field the landing does not ask for
 *                    is never a column the app fills).
 *  - `identity.*`  = what its QUEUE tab reserves in the app-owned prefix (a column
 *                    the clinic fills by hand is reserved empty by the app).
 * `vuelta-cole` is the live example: it does not ask for the kid's name (`fields.hijo
 * false`, the trampoline `edadTramo` is routing only), yet its tab keeps the kid
 * column because the clinic types it when calling.
 *
 * `vuelta-cole` and `estetica` are the two live Sánchez Arranz landings used as
 * the reference cases. The remaining slugs of the clinic (`lp-a1..a4`) still live
 * only in the legacy allowlist and are pending declaration.
 */
export const LANDINGS: readonly LandingDeclaration[] = [
  {
    slug: "vuelta-cole",
    clinic: "sanchez-arranz",
    category: "infantil",
    queue: "LEADS_VUELTA AL COLE",
    identity: { nino: true },
    fields: { nombre: true, telefono: true, hijo: false, edadTramo: true },
    consent: "notice",
    consentText: CONSENT_VUELTA_COLE,
    submitLabel: "QUIERO QUE ME LLAMÉIS",
    noticePurpose: "una valoración infantil",
    thankYou: "/gracias?lead_ok=1",
    event: { name: "user_lead", kind: "custom" },
    whatsapp: {
      number: "34683265008",
      text: "Hola, he visto la campaña de vuelta al cole de Clínica Sánchez Arranz y me gustaría reservar una revisión para mi peque",
    },
    instances: [
      { id: "f68", variant: "superior" },
      { id: "f12", variant: "medio" },
      { id: "f13", variant: "medio" },
    ],
  },
  {
    slug: "estetica",
    clinic: "sanchez-arranz",
    category: "estetica",
    queue: "LEADS_ESTETICA",
    identity: { motivo: true },
    fields: { nombre: true, telefono: true, email: "opcional", hijo: false, consulta: true },
    consent: "notice",
    submitLabel: "QUIERO MI VALORACIÓN",
    noticePurpose: "una valoración estética",
    thankYou: "/gracias?lead_ok=1",
    event: { name: "user_lead", kind: "custom" },
    whatsapp: {
      number: "34683265008",
      text: "Hola os he visto por instagram y quiero visitaros",
    },
    instances: [
      { id: "estetica-hero", variant: "medio" },
      { id: "estetica-intro", variant: "medio" },
      { id: "estetica-pillars", variant: "medio" },
      { id: "estetica-gallery", variant: "medio" },
      { id: "estetica-final", variant: "medio" },
    ],
    placeholders: {
      nombre: "Dinos tu nombre y apellido",
      email: "Tu email (opcional)",
      consulta:
        "Escribe brevemente que te gustaría mejorar (ej: tengo los dientes amarillos, la forma de mis dientes, un diente oscuro)",
    },
    consultaRows: 2,
  },
] as const;

/** Lookup by slug. */
export function landingFor(slug: string): LandingDeclaration | undefined {
  return LANDINGS.find((landing) => landing.slug === slug);
}

/** Declared landings of one clinic. */
export function landingsForClinic(clinic: string): LandingDeclaration[] {
  return LANDINGS.filter((landing) => landing.clinic === clinic);
}

/** True when the slug is a declared landing of that clinic (route gate). */
export function isDeclaredLanding(clinic: string, slug: string | undefined): boolean {
  if (!slug) return false;
  const landing = landingFor(slug);
  return landing?.clinic === clinic;
}

/**
 * Sheet columns the ingesta needs for this landing: the universal base plus the
 * specific fields the landing actually collects (never a column it does not use).
 */
export function ingestaColumnsFor(landing: LandingDeclaration): string[] {
  const fields = landing.fields;
  const extra: string[] = [];
  if (fields.consulta) extra.push(SHEET_LANDING_FIELDS.motivo);
  if (fields.hijo) extra.push(SHEET_LANDING_FIELDS.nino);
  if (fields.situacion) extra.push(SHEET_LANDING_FIELDS.situacion);
  if (fields.documento) extra.push(SHEET_LANDING_FIELDS.documento);
  return extra;
}

/** Identity prefix its queue tab must satisfy. */
export function queueHeaderFor(landing: LandingDeclaration): string[] {
  return requiredQueueHeader(landing.identity);
}

/** Props the shared form component needs, derived from the declaration. */
export interface DerivedFormProps {
  clinic: string;
  slug: string;
  submitLabel: string;
  consentMode: "notice" | "checkbox";
  consentText?: string;
  noticePurpose?: string;
  emailOptional: boolean;
  relaxedRequired: boolean;
  showEdadRadio: boolean;
  fields: { hijo: boolean; consulta: boolean; situacion: boolean; documento: boolean; horario: boolean };
  nombrePlaceholder?: string;
  emailPlaceholder?: string;
  consultaPlaceholder?: string;
  consultaRows?: number;
}

/** The form contract of a landing: identical for every instance on the page. */
export function formPropsFor(landing: LandingDeclaration): DerivedFormProps {
  const fields = landing.fields;
  return {
    clinic: landing.clinic,
    slug: landing.slug,
    submitLabel: landing.submitLabel,
    consentMode: landing.consent,
    consentText: landing.consentText,
    noticePurpose: landing.noticePurpose,
    // Relaxed = the landing uses the age trampoline (its phone/name may be loose)
    emailOptional: fields.email === "opcional",
    relaxedRequired: fields.edadTramo === true,
    showEdadRadio: fields.edadTramo === true,
    fields: {
      hijo: fields.hijo === true,
      consulta: fields.consulta === true,
      situacion: fields.situacion === true,
      documento: fields.documento === true,
      horario: fields.horario === true,
    },
    nombrePlaceholder: landing.placeholders?.nombre,
    emailPlaceholder: landing.placeholders?.email,
    consultaPlaceholder: landing.placeholders?.consulta,
    consultaRows: landing.consultaRows,
  };
}
