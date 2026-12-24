/**
 * Registro único de las 7 clínicas que alimentan MÉTRICAS.
 *
 * Cada entrada declara la hoja (documento), las cuentas de Meta que se suman,
 * las pestañas de leads que se leen y la pestaña destino. Fades es la
 * excepción conocida: su `LEADS` está vacía y sus leads viven en tres pestañas
 * de campaña. `LEADS_PRUEBA` es la recopilación y NO se usa.
 *
 * `desde` (opcional) es la fecha de inicio de campaña en Meta a partir de la
 * cual se cuentan campañas, gasto y atribución; se compara
 * `inicio.slice(0,10) >= desde`. Las campañas sin fecha de inicio (`inicio`
 * null) se conservan. Sólo KP tiene corte (2026-11-08); el resto cuenta todas.
 */
import { COLUMNAS_LEADS } from "./leads.mjs";

const COLUMNAS_FADES = Object.freeze({
  ...COLUMNAS_LEADS,
  // En las pestañas de Fades la fecha de alta de la app es FECHA ENTRADA;
  // `FECHA` es una columna de seguimiento de la clínica.
  fecha: ["FECHA ENTRADA", "FECHA"],
  telefono: ["MÓVIL", "TELEFONO"],
});

export const CLINICAS = Object.freeze([
  Object.freeze({
    key: "goi",
    nombre: "GOI",
    sheetId: "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q",
    cuentasMeta: Object.freeze(["act_895761574683975"]),
    tabsLeads: Object.freeze(["LEADS"]),
    tabMetricas: "MÉTRICAS",
    columnas: COLUMNAS_LEADS,
    // S6: GOI es solo lectura de comparación; nunca se lee ni se publica.
    soloLectura: true,
  }),
  Object.freeze({
    key: "doctor-touron",
    nombre: "Doctor Touron",
    sheetId: "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE",
    cuentasMeta: Object.freeze(["act_979967101184867"]),
    tabsLeads: Object.freeze(["LEADS"]),
    tabMetricas: "MÉTRICAS 2026",
    columnas: COLUMNAS_LEADS,
  }),
  Object.freeze({
    key: "kp",
    nombre: "KP Dental",
    sheetId: "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U",
    cuentasMeta: Object.freeze(["act_1731633664661123"]),
    tabsLeads: Object.freeze(["LEADS"]),
    tabMetricas: "MÉTRICAS",
    columnas: COLUMNAS_LEADS,
    // KP sólo cuenta campañas que arrancan el 2026-11-08 o después.
    desde: "2026-11-08",
  }),
  Object.freeze({
    key: "fades",
    nombre: "Clínica Fades",
    sheetId: "1Esnd6HXGhjEfDfidVPio8-Or2Oe-wi62cvldmKyJThk",
    cuentasMeta: Object.freeze(["act_874454464986719", "act_873460332218228"]),
    tabsLeads: Object.freeze(["LEADS_IMPLANTES", "LEADS SD KIDS", "LEADS_CLASE GRATIS"]),
    tabMetricas: "MÉTRICAS 2026",
    columnas: COLUMNAS_FADES,
  }),
  Object.freeze({
    key: "trinidad-fonolla",
    nombre: "Trinidad Fonolla",
    sheetId: "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y",
    cuentasMeta: Object.freeze(["act_2764933137201911"]),
    tabsLeads: Object.freeze(["LEADS"]),
    tabMetricas: "MÉTRICAS 2026",
    columnas: COLUMNAS_LEADS,
  }),
  Object.freeze({
    key: "barbara-lizaur",
    nombre: "Bárbara Lizaur",
    sheetId: "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0",
    cuentasMeta: Object.freeze(["act_2481806949006088"]),
    tabsLeads: Object.freeze(["LEADS"]),
    tabMetricas: "MÉTRICAS 2026",
    columnas: COLUMNAS_LEADS,
  }),
  Object.freeze({
    key: "lahera-dental",
    nombre: "Lahera Dental",
    sheetId: "1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-o",
    cuentasMeta: Object.freeze(["act_1666583078313270"]),
    tabsLeads: Object.freeze(["LEADS"]),
    tabMetricas: "MÉTRICAS",
    columnas: COLUMNAS_LEADS,
    soloLectura: false,
  }),
]);

/** Carpeta de Drive con las clínicas activas: sólo esas actualizan métricas. */
export const CARPETA_ACTIVAS_DRIVE_ID = "127gCFlsWFpbBEpjoas9OOH7gJAApA6Kf";

/**
 * Token (normalizado, sin acentos) que identifica la carpeta de Drive de cada
 * clínica dentro de la carpeta de activas. Si la clínica no está ahí, el CLI
 * la omite y no publica.
 */
export const TOKEN_CARPETA_ACTIVA = Object.freeze({
  goi: "cd goi",
  "doctor-touron": "touron",
  kp: "kp dental",
  fades: "cd fades",
  "trinidad-fonolla": "trinidad",
  "barbara-lizaur": "barbara",
  "lahera-dental": "lahera",
});

export const CLINICAS_POR_KEY = new Map(CLINICAS.map((clinica) => [clinica.key, clinica]));

export function obtenerClinica(key) {
  const normalizada = String(key ?? "").trim().toLowerCase();
  const clinica = CLINICAS_POR_KEY.get(normalizada);
  if (!clinica) {
    throw new Error(
      `clínica desconocida "${key}". Opciones: ${CLINICAS.map((c) => c.key).join(", ")}`,
    );
  }
  return clinica;
}
