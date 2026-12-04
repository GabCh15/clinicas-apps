/**
 * Landings con campaña viva: lo que recorre `npm run smoke`.
 *
 * Una entrada por landing. La lista la decide el dueño (2026-12): son las
 * landings que hoy tienen campaña de Meta activa, no todas las rutas del repo.
 * Añadir una landing es añadir una entrada aquí; el arnés no adivina nada.
 *
 * Cada clínica es un despliegue distinto con su propio host, así que no hay una
 * única `--url`: la base se resuelve por landing (`--url-<clave>=…`), o todas a
 * la vez con `--local` cuando el `npm run dev:<clínica>` ya está corriendo.
 *
 * Los IDs de hoja y los nombres de pestaña NO se inventan: son copia literal de
 * las constantes de cada adaptador (la nota de cada entrada dice de dónde).
 * `?test=1` marca el alta como prueba: el aviso va sólo a los buzones internos,
 * pero la FILA SÍ se escribe en la hoja real. El smoke no la borra: la reporta
 * con su `lead_id` y su teléfono para poder limpiarla a mano.
 */

/** Host de producción de cada clínica, verificado contra `campaigns/clinicas/*.yaml`. */
export const HOST_POR_CLINICA = {
  "kp-dental": "https://kp-dental.publiparadentistas.com",
  "lahera-dental": "https://lahera-dental.publiparadentistas.com",
  goi: "https://goi.publiparadentistas.com",
  "doctor-touron": "https://doctor-touron.publiparadentistas.com",
  // El host de Bárbara lleva el sufijo `-cd` (el mismo que usa
  // scripts/verificar-ingesta.mjs): sin él el dominio no resuelve.
  "barbara-lizaur": "https://barbara-lizaur-cd.publiparadentistas.com",
  "trinidad-fonolla": "https://trinidad-fonolla.publiparadentistas.com",
};

/**
 * Marcador del teléfono de prueba. Cada corrida lo sustituye por un móvil
 * único (`plan.mjs` → `sustituirTelefono`) para que la fila de la hoja sea
 * identificable y no se confunda con la de una corrida anterior.
 */
export const MARCADOR_TELEFONO = "{{TELEFONO}}";
export const EMAIL_SMOKE = "smoke@example.com";

/**
 * Qué eventos del píxel debe emitir cada landing, y cuáles NO.
 *
 * Se prueban las dos direcciones a propósito: el fallo real de Trinidad no fue
 * «no dispara», fue disparar donde no tocaba, metiendo la cuota y el píxel de
 * otra clínica desde un formulario ajeno.
 *
 * Las landings que terminan en `/preguntas?lead_id=…` (Lahera, Trinidad) no
 * emiten aquí: su conversión vive más adelante en el embudo, así que no se
 * exige nada y no se inventa un verde. Se revisará cuando ese paso tenga smoke.
 */
export const PIXEL_POR_CLAVE = {
  "kp-moratalaz": { espera: ["user_lead"], prohibe: [] },
  "kp-av-asturias": { espera: ["user_lead"], prohibe: [] },
  "goi-estetica": { espera: ["user_lead"], prohibe: [] },
  "doctor-touron-impl": { espera: ["user_lead"], prohibe: [] },
  "barbara-lizaur-impl": { espera: ["user_lead"], prohibe: [] },
  "lahera-impl": { espera: [], prohibe: [] },
  "trinidad-sonrisa": { espera: [], prohibe: ["user_lead"] },
};


export const LANDINGS = [
  {
    clave: "kp-moratalaz",
    clinica: "kp-dental",
    ruta: "/moratalaz",
    host: HOST_POR_CLINICA["kp-dental"],
    // El contacto se guarda en el paso 1; la financiación completa la misma
    // fila en el paso 2 (`/moratalaz-financiacion`) y ahí decide el servidor.
    formulario: "#kp-lead-moratalaz-hero-form",
    campos: [
      { sel: '#kp-lead-moratalaz-hero-form input[name="nombre"]', valor: "SMOKE QA" },
      { sel: '#kp-lead-moratalaz-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-moratalaz-hero-form input[name="email"]', valor: EMAIL_SMOKE },
    ],
    espera: "/gracias?lead_ok=1",
    continuacion: {
      espera: "/moratalaz-financiacion",
      formulario: "#kp-moratalaz-financing-form",
      campos: [
        { sel: 'input[name="objetivo"][value="recuperar"]', accion: "marcar" },
        { sel: 'input[name="forma_pago"][value="pago-unico"]', accion: "marcar" },
      ],
    },
    // FormLeadKp marca el botón con aria-busy y «Enviando…» mientras envía.
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/kp-dental.ts (KP_DENTAL_SHEET_ID_DEFAULT / KP_SHEET_TAB_MORATALAZ)
    hoja: { id: "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U", tab: "🟩 LEADS_MORATALAZ" },
  },
  {
    clave: "kp-av-asturias",
    clinica: "kp-dental",
    ruta: "/av-asturias",
    host: HOST_POR_CLINICA["kp-dental"],
    formulario: "#kp-lead-av-asturias-hero-form",
    campos: [
      { sel: '#kp-lead-av-asturias-hero-form input[name="nombre"]', valor: "SMOKE QA" },
      { sel: '#kp-lead-av-asturias-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-av-asturias-hero-form input[name="email"]', valor: EMAIL_SMOKE },
    ],
    espera: "/gracias?lead_ok=1",
    continuacion: {
      espera: "/av-asturias-financiacion",
      formulario: "#kp-moratalaz-financing-form",
      campos: [
        { sel: 'input[name="objetivo"][value="recuperar"]', accion: "marcar" },
        { sel: 'input[name="forma_pago"][value="pago-unico"]', accion: "marcar" },
      ],
    },
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/kp-dental.ts (KP_SHEET_TAB_AVASTURIAS)
    hoja: { id: "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U", tab: "⭕ LEADS_AVASTURIAS" },
  },
  {
    clave: "lahera-impl",
    clinica: "lahera-dental",
    ruta: "/impl",
    host: HOST_POR_CLINICA["lahera-dental"],
    // Un solo paso, pero no termina en /gracias: el id de la fila viaja al
    // cuestionario (`/preguntas?lead_id=…`), que completa ESA misma fila.
    formulario: "#kp-lead-lahera-impl-form",
    campos: [
      { sel: '#kp-lead-lahera-impl-form input[name="nombre"]', valor: "SMOKE QA" },
      { sel: '#kp-lead-lahera-impl-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-lahera-impl-form input[name="email"]', valor: EMAIL_SMOKE },
    ],
    espera: "/preguntas?lead_id=",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/lahera-dental.ts (LAHERA_DENTAL_SHEET_ID / SHEET_TAB_LAHERA_DENTAL)
    hoja: { id: "1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-o", tab: "LEADS" },
  },
  {
    clave: "goi-estetica",
    clinica: "goi",
    ruta: "/estetica",
    host: HOST_POR_CLINICA.goi,
    formulario: "#lead-form-sanchez-goi-estetica",
    campos: [
      { sel: '#lead-form-sanchez-goi-estetica input[name="nombre"]', valor: "SMOKE QA" },
      { sel: '#lead-form-sanchez-goi-estetica input[name="telefono"]', valor: MARCADOR_TELEFONO },
      { sel: '#lead-form-sanchez-goi-estetica input[name="email"]', valor: EMAIL_SMOKE },
      { sel: '#lead-form-sanchez-goi-estetica input[name="horario"][value="manana"]', accion: "marcar" },
    ],
    espera: "/gracias?lead_ok=1",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/goi.ts (GOI_SHEET_ID_DEFAULT / GOI_SHEET_TAB_ESTETICA)
    hoja: { id: "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q", tab: "LEADS_ESTETICA" },
  },
  {
    clave: "doctor-touron-impl",
    clinica: "doctor-touron",
    ruta: "/impl",
    host: HOST_POR_CLINICA["doctor-touron"],
    formulario: "#kp-lead-doctor-touron-hero-form",
    campos: [
      { sel: '#kp-lead-doctor-touron-hero-form input[name="nombre"]', valor: "SMOKE QA" },
      { sel: '#kp-lead-doctor-touron-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-doctor-touron-hero-form input[name="email"]', valor: EMAIL_SMOKE },
    ],
    espera: "/gracias?lead_ok=1",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/doctor-touron.ts (DOCTOR_TOURON_SHEET_ID_DEFAULT / SHEET_TAB_DOCTOR_TOURON)
    hoja: { id: "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE", tab: "LEADS_IMPLANTES" },
  },
  {
    clave: "barbara-lizaur-impl",
    clinica: "barbara-lizaur",
    ruta: "/impl",
    host: HOST_POR_CLINICA["barbara-lizaur"],
    formulario: "#kp-lead-barbara-lizaur-hero-form",
    campos: [
      { sel: '#kp-lead-barbara-lizaur-hero-form input[name="nombre"]', valor: "SMOKE QA" },
      { sel: '#kp-lead-barbara-lizaur-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-barbara-lizaur-hero-form input[name="email"]', valor: EMAIL_SMOKE },
    ],
    espera: "/gracias?lead_ok=1",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/barbara-lizaur.ts (BARBARA_LIZAUR_SHEET_ID_DEFAULT / SHEET_TAB_BARBARA_LIZAUR)
    hoja: { id: "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0", tab: "LEADS" },
  },
  {
    clave: "trinidad-sonrisa",
    clinica: "trinidad-fonolla",
    ruta: "/sonrisa",
    host: HOST_POR_CLINICA["trinidad-fonolla"],
    // OPCIONAL: su campaña todavía es un borrador, así que no cuenta para el
    // código de salida ni entra en el recorrido por defecto (`--opcionales`).
    opcional: true,
    formulario: 'form[data-tf-lead]:has(#tf-1-nombre)',
    campos: [
      { sel: "#tf-1-nombre", valor: "SMOKE QA" },
      { sel: "#tf-1-hijo", valor: "Smoke 9 años" },
      { sel: "#tf-1-telefono", valor: MARCADOR_TELEFONO },
      { sel: "#tf-1-email", valor: EMAIL_SMOKE },
    ],
    espera: "/preguntas?lead_id=",
    // El formulario de Trinidad no marca aria-busy: sólo deshabilita el submit.
    envio: {},
    // functions/api/adapters/trinidad-fonolla.ts (TRINIDAD_FONOLLA_SHEET_ID_DEFAULT / SHEET_TAB_TRINIDAD_FONOLLA)
    hoja: { id: "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y", tab: "LEADS" },
  },
];

/** Busca una landing por su clave. */
export function landingPorClave(clave) {
  return LANDINGS.find((landing) => landing.clave === clave);
}

/**
 * Pasos del recorrido de una landing, en orden.
 *
 * El primero es el formulario de la propia landing; si la landing tiene un
 * segundo paso (`continuacion`), el primero espera esa página intermedia y el
 * segundo espera el destino final declarado en `espera`.
 */
export function pasosDe(landing) {
  const primero = {
    formulario: landing.formulario,
    campos: landing.campos,
    espera: landing.continuacion ? landing.continuacion.espera : landing.espera,
  };
  if (!landing.continuacion) return [primero];
  return [
    primero,
    {
      formulario: landing.continuacion.formulario,
      campos: landing.continuacion.campos,
      espera: landing.espera,
    },
  ];
}

for (const landing of LANDINGS) {
  landing.pixel = PIXEL_POR_CLAVE[landing.clave] ?? { espera: [], prohibe: [] };
}
