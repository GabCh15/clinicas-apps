import { PRIVACY_CONTROLLERS } from "../lib/privacy";

export interface ClinicCopy {
  headline: string;
  cta: string;
  implantes?: {
    heroEyebrow?: string;
    heroTitle: string;
    heroSubtitle?: string;
    offerTitle: string;
    offerBody: string;
  };
}

export interface ClinicConfig {
  clinic: string;
  pixelId: string;
  copy: ClinicCopy;
  noindex: true;
  /** WhatsApp en formato internacional sin "+" (p. ej. 34600112233). Vacío = sin botón WA. */
  whatsapp?: string;
}

/** Única fuente de verdad de los slugs válidos: la usa también `assertClinicSlug`. */
export const ALLOWED_CLINICS = ["goi", "fades", "sanchez-arranz", "dentalara", "template", "doctor-touron", "barbara-lizaur", "trinidad-fonolla", "kp-dental", "lahera-dental"] as const;
export type AllowedClinic = (typeof ALLOWED_CLINICS)[number];

/**
 * Slugs del lote sanchez-arranz que SOLO existen bajo CLINIC=sanchez-arranz.
 * `implantes` convive: cada clínica resuelve su propio copy (router por CLINIC).
 * Cualquier otro slug mantiene el comportamiento legacy (ruta genérica).
 */
export const SANCHEZ_ONLY_SLUGS = [
  "lp-a1-no-esperes-a-que-empeore",
  "lp-a2-vuelve-a-sonreir",
  "lp-a3-solucion-rapida",
  "lp-a4-especialista-que-acompana",
  "vuelta-cole",
] as const;

/** Rutas compartidas exclusivamente por GOI y Sánchez Arranz. */
export const GOI_SANCHEZ_SHARED_SLUGS = ["estetica"] as const;

/** Rutas exclusivas del despliegue de Clínica Dental Goi. */
export const GOI_ONLY_SLUGS = ["alineadores"] as const;

/** Rutas exclusivas del despliegue de KP Dental (una por sede). */
export const KP_DENTAL_ONLY_SLUGS = ["moratalaz", "av-asturias"] as const;

/** Slugs que solo deben responder en el despliegue de Fades. */
export const FADES_ONLY_SLUGS = ["carmona"] as const;

/**
 * Slugs que solo deben responder en el despliegue de trinidad-fonolla.
 * `gracias-trinidad-fonolla` es una página de agradecimiento mínima usada para
 * disparar `user_lead` contra su píxel y observar el comportamiento de la
 * categoría de la fuente de datos, sin copy clínico de por medio.
 */
export const TRINIDAD_ONLY_SLUGS = ["gracias-trinidad-fonolla", "sonrisa", "gracias-cordoba", "preguntas"] as const;

/**
 * Slugs que SOLO existen bajo CLINIC=dentalara (reclutamiento).
 * Quitar `dentalara` de ALLOWED_CLINICS despublica las 3 rutas (404).
 */
export const DENTALARA_ONLY_SLUGS = [
  "reclutamiento-comercial",
  "reclutamiento-tcae",
  "gracias-reclutamiento",
] as const;

/**
 * Slugs que dentalara sirvió ADEMÁS de los suyos exclusivos.
 *
 * Ya NO forman parte de la allowlist: `/implantes` se retiró de todas las
 * clínicas (`src/pages/implantes.astro` responde 404 y la landing vive en
 * `/impl`), así que el slug no es una ruta publicada por ninguna. Se conserva
 * el export por historia; `SLUGS_BY_CLINIC` no lo incluye.
 */
export const DENTALARA_SHARED_SLUGS = ["implantes"] as const;

/**
 * Rutas de slug publicadas por cada clínica: la única lista de slugs que un
 * despliegue responde.
 *
 * Antes `isSlugAllowed` terminaba en `return true`, así que `[slug].astro`
 * —que captura cualquier ruta no emparejada— servía un formulario genérico con
 * un slug inventado (`/vecinos`, `/cualquier-cosa`, `/inventada-123` respondían
 * 200). Ahora la lista es cerrada: lo que no está aquí no es una ruta y acaba
 * en 404.
 *
 * Cada slug listado tiene además su página dedicada en `src/pages/<slug>.astro`,
 * que gana a la ruta dinámica; `[slug].astro` nunca sirve uno de estos slugs,
 * solo el 404 de lo que no existe.
 *
 * `isSlugAllowed` es también el gate de las páginas dedicadas (`moratalaz`,
 * `av-asturias`, `navidad`, `alineadores`, `profesion`, `reclutamiento-*`,
 * `gracias-trinidad-fonolla`), por eso cada slug sigue listado aunque su página
 * sea la que lo sirve. Las clínicas sin landings propias de slug
 * (`template`, `doctor-touron`) tienen la lista vacía: sus
 * rutas son páginas dedicadas con su propio gate.
 */
export const SLUGS_BY_CLINIC: Record<AllowedClinic, readonly string[]> = {
  goi: [...GOI_SANCHEZ_SHARED_SLUGS, ...GOI_ONLY_SLUGS, "navidad"],
  "sanchez-arranz": [...SANCHEZ_ONLY_SLUGS, ...GOI_SANCHEZ_SHARED_SLUGS],
  "kp-dental": [...KP_DENTAL_ONLY_SLUGS],
  fades: [...FADES_ONLY_SLUGS],
  "trinidad-fonolla": [...TRINIDAD_ONLY_SLUGS],
  // Su landing de implantes es una página propia (`/impl`), no un slug comodín.
  "lahera-dental": [],
  dentalara: [...DENTALARA_ONLY_SLUGS],
  template: [],
  "doctor-touron": [],
  "barbara-lizaur": ["navidad", "navidad-preguntas"],
};

/** Slugs que la clínica publica; vacío si la clínica no tiene landings de slug. */
export function allowedSlugsFor(clinic: string): readonly string[] {
  return isAllowedClinic(clinic) ? SLUGS_BY_CLINIC[clinic] : [];
}

/**
 * True solo si el slug existe en esa clínica (`SLUGS_BY_CLINIC`).
 * Un slug desconocido, vacío o de otra clínica nunca pasa.
 */
export function isSlugAllowed(clinic: string, slug: string | undefined): boolean {
  if (!slug) return false;
  return allowedSlugsFor(clinic).includes(slug);
}

const PIXEL_IDS: Record<AllowedClinic, string> = {
  goi: "1004549135289397",
  fades: "1527587988288882",
  "sanchez-arranz": "1937574170277776",
  dentalara: "2534401920409037",
  template: "PIXEL_TEMPLATE_PLACEHOLDER",
  "doctor-touron": "3725742400927534",
  "barbara-lizaur": "2142007579998227",
  "trinidad-fonolla": "1032305189135226",
  // kpdental.es no publica ningún píxel de Meta; este es el que la clínica
  // entregó para su cuenta.
  "kp-dental": "1691749648376135",
  // Píxel propio de Laheradental, entregado por la clínica. Nunca se comparte
  // con otra: cada clínica tiene el suyo.
  "lahera-dental": "2169345287310750",
};

/**
 * WhatsApp publicado por cada clínica, en formato internacional sin "+".
 * dentalara: su propio móvil de contacto. doctor-touron: el móvil que la
 * clínica publica como teléfono de contacto y WhatsApp (distinto de su fijo,
 * que va en PRIVACY_CONTROLLERS). El resto no lo publica.
 */
const WHATSAPP_NUMBERS: Partial<Record<AllowedClinic, string>> = {
  dentalara: "34613722037",
  "doctor-touron": "34672562638",
  "barbara-lizaur": "34667257944",
  // Widget de WhatsApp publicado en kpdental.es para su centro de Avenida de
  // Asturias, que es la dirección del responsable del tratamiento.
  "kp-dental": "34609528059",
  // Móvil que la clínica publica como contacto y WhatsApp en su propia web.
  "lahera-dental": "34619181532",
};

export function isAllowedClinic(clinic: string): clinic is AllowedClinic {
  return (ALLOWED_CLINICS as readonly string[]).includes(clinic);
}

export function getClinicConfig(clinic: string): ClinicConfig {
  if (!isAllowedClinic(clinic)) throw new Error(`Unknown clinic: ${clinic}`);
  return {
    clinic,
    pixelId: PIXEL_IDS[clinic],
    // Solo el WhatsApp que cada clínica publica en su propio sitio: nunca se
    // inventa ni se reusa el de otra clínica. Vacío = sin botón WA (landing y
    // /gracias). Ver TODO(Codex) en src/clinics/dentalara/implantes.astro.
    whatsapp: WHATSAPP_NUMBERS[clinic] ?? "",
    copy: {
      headline: `${clinic} — implantes`,
      cta: "Pedir cita",
      ...(clinic === "goi"
        ? {
            implantes: {
              heroEyebrow: "Vecino de Ciudad Real",
              heroTitle: "Ciudad Real sin personas sufriendo por su boca",
              heroSubtitle:
                "Déjanos tus datos y dinos en qué horario prefieres que te llamemos. Revisión gratuita en Clínica Dental Goi.",
              offerTitle: "Revisión gratuita",
              offerBody:
                "Durante más de 11 años hemos visto cómo pequeñas molestias se convierten en grandes problemas. Te llamamos en el horario que elijas — hacemos 3 intentos de contactarte.",
            },
          }
        : {}),
      // Landing de implantes de dentalara (clon de la de estética de Sánchez
      // Arranz, con copy de implantes de la clínica). Sin copy de estética y
      // sin marcas ni datos de otras clínicas: la ciudad es A Coruña.
      ...(clinic === "dentalara"
        ? {
            implantes: {
              heroTitle: "Recupera tus dientes fijos y vuelve a comer y sonreír sin pensar",
              offerTitle: "Valoración de tu caso sin coste",
              offerBody:
                "Antes de hablar de implantes revisamos qué dientes faltan, qué piezas pueden conservarse y cuánto hueso tienes. Después te explicamos, en A Coruña, qué solución te da más estabilidad y en qué plazos — hacemos tres intentos de llamada.",
            },
          }
        : {}),
    },
    noindex: true,
  };
}

/**
 * One contact line of the ROOT page, always backed by a verified source.
 * `href` is present only when the value can be dialled, mailed or opened.
 */
export interface RootContactLine {
  kind: "address" | "email" | "phone" | "whatsapp";
  label: string;
  value: string;
  href?: string;
}

/**
 * Minimal, neutral profile for the ROOT page (`/`) of every clinic deployment.
 *
 * Meta read the shared clinic domains as "Health and wellness" because every root
 * rendered the treatment headline (`<clinic> — implantes`, from `copy.headline`)
 * in its title, meta description and h1. Ads never point at `/` (their
 * destinations are /implantes, /jornada-impl-octubre and /reclutamiento-*),
 * and the client only cares about those landings, so the root is a profile: the
 * clinic identity, one neutral sentence, the contact data we can prove and a
 * link to the privacy policy. It captures no leads — the form lives in the
 * landings — so it renders no `<FormLead>`.
 *
 * The slug is used verbatim on purpose: no clinic name, city or legal data is
 * invented here, and the slug itself is the only allowed occurrence of a word
 * such as "dental" (dentalara).
 */
export interface RootPageCopy {
  title: string;
  description: string;
  h1: string;
  intro: string;
  contact: RootContactLine[];
}

/** Digits-only view of a phone number, to spot the same line printed twice. */
function digitsOf(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * Contact lines of the root, from verified sources only: `PRIVACY_CONTROLLERS`
 * (src/lib/privacy.ts) and the clinic's configured WhatsApp. A clinic without
 * verified data gets an empty list, and the page then shows identity and the
 * privacy link instead of a placeholder, a guessed address, phone or email.
 *
 * The controller NAME is deliberately not printed: it carries wording such as
 * "Clínica Dental" and the root must stay free of treatment vocabulary. The
 * slug in the h1 already identifies the site.
 */
export function rootContactFor(clinic: string): RootContactLine[] {
  if (!isAllowedClinic(clinic)) throw new Error(`Unknown clinic: ${clinic}`);
  const controller = PRIVACY_CONTROLLERS[clinic];
  const lines: RootContactLine[] = [];
  if (controller?.address) {
    lines.push({ kind: "address", label: "Dirección", value: controller.address });
  }
  if (controller?.email) {
    lines.push({
      kind: "email",
      label: "Correo electrónico",
      value: controller.email,
      href: `mailto:${controller.email}`,
    });
  }
  if (controller?.phone) {
    lines.push({
      kind: "phone",
      label: "Teléfono",
      value: controller.phone,
      href: `tel:+${digitsOf(controller.phone)}`,
    });
  }
  const whatsapp = getClinicConfig(clinic).whatsapp ?? "";
  // Si el teléfono verificado es el mismo número en formato nacional y el
  // WhatsApp lleva prefijo internacional, no lo repetimos en la página raíz.
  const whatsappDigits = digitsOf(whatsapp);
  const hasSamePhone = lines.some((line) => {
    const lineDigits = digitsOf(line.value);
    return line.kind === "phone" &&
      (lineDigits.endsWith(whatsappDigits) || whatsappDigits.endsWith(lineDigits));
  });
  if (whatsapp && !hasSamePhone) {
    lines.push({
      kind: "whatsapp",
      label: "WhatsApp",
      value: `+${whatsapp}`,
      href: `https://wa.me/${whatsapp}`,
    });
  }
  return lines;
}

export function rootPageCopyFor(clinic: string): RootPageCopy {
  if (!isAllowedClinic(clinic)) throw new Error(`Unknown clinic: ${clinic}`);
  return {
    title: `${clinic} | sitio oficial`,
    description: `Sitio oficial de ${clinic}. Contacto y datos de la clínica.`,
    h1: clinic,
    intro:
      "Este es el sitio oficial de la clínica. Publicamos únicamente su identidad y los datos de contacto que están verificados.",
    contact: rootContactFor(clinic),
  };
}
