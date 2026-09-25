export interface ClinicCopy {
  headline: string;
  cta: string;
  implantes?: {
    heroEyebrow: string;
    heroTitle: string;
    heroSubtitle: string;
    offerTitle: string;
    offerBody: string;
  };
}

export interface ClinicConfig {
  clinic: string;
  pixelId: string;
  copy: ClinicCopy;
  noindex: true;
}

const ALLOWED_CLINICS = ["goi", "fades", "sanchez-arranz", "dentalara"] as const;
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
  "tkp-jornada-infantil",
] as const;

/**
 * Clínicas exentas del banner de cookies: el píxel dispara directo al cargar
 * (decisión de negocio "por ahora"; revisar GDPR antes de extender a otras).
 * Alcance: solo dentalara. goi/fades/sanchez-arranz mantienen el banner.
 */
const CONSENT_BANNER_EXEMPT_CLINICS: readonly string[] = ["dentalara"];

export function showsConsentBanner(clinic: string): boolean {
  return !CONSENT_BANNER_EXEMPT_CLINICS.includes(clinic);
}

export function isSlugAllowed(clinic: string, slug: string | undefined): boolean {
  if (!slug) return false;
  if ((SANCHEZ_ONLY_SLUGS as readonly string[]).includes(slug)) {
    return clinic === "sanchez-arranz";
  }
  if ((DENTALARA_ONLY_SLUGS as readonly string[]).includes(slug)) {
    return clinic === "dentalara";
  }
  // CLINIC=dentalara solo sirve sus 3 rutas: cualquier otro slug → 404.
  if (clinic === "dentalara") return false;
  return true;
}

/**
 * Slugs que SOLO existen bajo CLINIC=dentalara (reclutamiento).
 * Quitar `dentalara` de ALLOWED_CLINICS despublica las 3 rutas (404).
 */
export const DENTALARA_ONLY_SLUGS = [
  "reclutamiento-comercial",
  "reclutamiento-tcae",
  "gracias-reclutamiento",
] as const;

const PIXEL_IDS: Record<AllowedClinic, string> = {
  goi: process.env.PIXEL_ID_GOI ?? "1004549135289397",
  fades: process.env.PIXEL_ID_FADES ?? "PIXEL_FADES_PLACEHOLDER",
  "sanchez-arranz": process.env.PIXEL_ID_SANCHEZ_ARRANZ ?? "1937574170277776",
  dentalara: process.env.PIXEL_ID_DENTALARA ?? "2534401920409037",
};

export function isAllowedClinic(clinic: string): clinic is AllowedClinic {
  return (ALLOWED_CLINICS as readonly string[]).includes(clinic);
}

export function getClinicConfig(clinic: string): ClinicConfig {
  if (!isAllowedClinic(clinic)) throw new Error(`Unknown clinic: ${clinic}`);
  return {
    clinic,
    pixelId: PIXEL_IDS[clinic],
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
    },
    noindex: true,
  };
}
