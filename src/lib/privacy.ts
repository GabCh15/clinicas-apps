/**
 * Datos del responsable del tratamiento por clínica para /privacidad.
 *
 * SOLO datos verificados (landings, gracias, config y el propio sitio de cada
 * clínica): nada inventado. Clínicas sin NAP verificado no tienen entrada y la
 * página omite esas líneas en vez de rellenarlas.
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
  "kp-dental": {
    // Política de privacidad de kpdental.es: responsable, NIF B10975738 y
    // datos de contacto tal como los publica la clínica. Dirección del centro
    // de Avenida de Asturias, que es el que figura como domicilio.
    name: "CLINICA DENTAL KP SL",
    address: "Avenida Asturias, 57, 28029 Madrid (España)",
    email: "info@kpdental.es",
    phone: "913 86 37 35",
  },
  fades: {
    // NAP publicado en el sitio de la clínica. Sin teléfono: la clínica no lo
    // publica y no se rellena con el de otra.
    name: "Clínica Dental Fades",
    address: "C/ San Juan Grande 39, 41410 Carmona (Sevilla)",
    email: "fades@clinicafades.com",
  },
  "doctor-touron": {
    // NAP publicado en el sitio de la clínica. Sin email publicado: se omite.
    // El WhatsApp de src/config/clinic.ts es su móvil de contacto.
    name: "Clínica Dental Doctor Tourón",
    address: "Avenida Juan Carlos I 27, 36600 Vilagarcía de Arousa (Pontevedra)",
    phone: "886 29 33 60",
  },
  "barbara-lizaur": {
    // NAP publicado en el sitio de la clínica.
    name: "Clínica Dental Bárbara Lizaur",
    address: "C. de los Hermanos García Noblejas, 194, Ciudad Lineal, 28037 Madrid",
    email: "recepcion@clinicadentalbarbaralizaur.com",
    phone: "667 25 79 44",
  },
  "lahera-dental": {
    // NAP publicado en la web de la clínica (laheradental.com) y en su ficha.
    name: "Clínica Laheradental",
    address: "Avgda. Bolero de Carlet, 1 · Piso 1, Pta 2 · 46240 Carlet (Valencia)",
    phone: "619 181 532",
    email: "laheradental@gmail.com",
  },
  "trinidad-fonolla": {
    // NAP publicado en el sitio de la clínica. Sin dirección: los registros de
    // terceros dan dos direcciones distintas, así que no se publica ninguna.
    name: "Clínica Trinidad Fonollá",
    email: "info@clinicatrinidadfonolla.com",
    phone: "957 48 72 35",
  },
};
