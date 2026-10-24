/**
 * Datos del responsable del tratamiento por clínica para /privacidad.
 *
 * SOLO datos verificados en el repo (landings, gracias y config): nada
 * inventado. Clínicas sin NAP verificado no tienen entrada y la página
 * omite esas líneas en vez de rellenarlas.
 */
export interface PrivacyController {
  /** Nombre del responsable, tal cual aparece en el sitio. */
  name: string;
  /** Dirección fiscal completa, si está publicada en el sitio. */
  address?: string;
  /** Correo de contacto de privacidad, si está publicado en el sitio. */
  email?: string;
  /** Teléfono de contacto publicado en el sitio. */
  phone?: string;
}

export const PRIVACY_CONTROLLERS: Record<string, PrivacyController> = {
  dentalara: {
    // src/clinics/dentalara/implantes.astro (NAP) + mailto preexistente en
    // /privacidad + whatsapp de src/config/clinic.ts.
    name: "Clínica Dental Dentalara",
    address: "Calle Posse 32 Bajo, 15009 A Coruña (España)",
    email: "info@dentalara.com",
    phone: "+34 613 72 20 37",
  },
  "sanchez-arranz": {
    // src/pages/gracias.astro (bloque NAP de Sánchez Arranz) y landings.
    name: "Clínica Dental Sánchez Arranz",
    address: "C/ Progreso, 10 – Burgos 09002 (España)",
    email: "info@clinicasanchezarranz.com",
    phone: "947 200 375 / 683 26 50 08",
  },
  goi: {
    // src/clinics/goi/implantes.astro + src/pages/gracias.astro. Sin email
    // publicado: se omite.
    name: "Clínica Dental Goi",
    address: "Calle Alamillo Alto 4 local 2, Ciudad Real (España)",
    phone: "+34 687 559 836",
  },
};
