/**
 * Landings con campaña viva: lo que recorre `npm run smoke`.
 *
 * Cómo declarar una landing nueva y qué tocar cuando cambia un flujo que ya tiene
 * smoke: `docs/smoke-landings.md`. La regla corta está en `AGENTS.md`: una landing
 * nueva trae su smoke en el mismo cambio, y un flujo que cambia actualiza su smoke
 * en el mismo commit para DESCRIBIR lo nuevo, nunca para que pase.
 *
 * Una entrada por landing. La lista la decide el dueño (2026-12): son las
 * landings que hoy tienen campaña de Meta activa, no todas las rutas del repo.
 * Añadir una landing es añadir una entrada aquí; el arnés no adivina nada.
 *
 * «Opcional» NO es un adjetivo libre: una entrada marcada `opcional: true` deja
 * la landing fuera del recorrido por defecto y deja su rojo fuera del código de
 * salida, es decir, no frena el despliegue. Por eso exige su razón escrita y
 * verdadera en `razonOpcional` (campaña pausada, landing fuera de uso). Sin esa
 * razón cuenta como obligatoria (`esOpcional` en `plan.mjs`): un descuido de
 * configuración no puede dejar una campaña viva sin smoke que la defienda.
 *
 * Cada clínica es un despliegue distinto con su propio host, así que no hay una
 * única `--url`: la base se resuelve por landing (`--url-<clave>=…`), o todas a
 * la vez con `--local` cuando el `npm run dev:<clínica>` ya está corriendo.
 *
 * Los IDs de hoja y los nombres de pestaña NO se inventan: son copia literal de
 * las constantes de cada adaptador (la nota de cada entrada dice de dónde).
 * `?test=1` marca el alta como prueba: el aviso va sólo a los buzones internos,
 * pero la FILA SÍ se escribe en la hoja real. El smoke añade `smoke=1`
 * (`QUERY_SMOKE`) para que la corrida no envíe ningún correo. El smoke no la
 * borra por su cuenta: la reporta con su `lead_id` y su teléfono para limpiarla
 * con `npm run smoke:limpiar -- --telefono=…`.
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
 * La query con la que se abre CADA landing de la corrida (camino feliz y todas
 * sus variantes). Es el único sitio donde vive: el recorrido no la repite por
 * landing.
 *
 * - `test=1` marca el alta como prueba: la fila se escribe y el aviso va sólo
 *   a los buzones internos.
 * - `smoke=1` añade que NO salga ningún aviso (ni correo ni push). El plan
 *   gratuito de Brevo son 300 correos al día y una corrida manda ~200: sin
 *   esto, el smoke se comía la cuota y las clínicas dejaban de recibir los
 *   avisos de sus pacientes reales.
 */
export const QUERY_SMOKE = "test=1&smoke=1";

const LANDING_HOJA_GOI = { id: "13UH-myAJHopT89n3OiAMpcLqub9jFEOmvrCvoqciB5Q", tab: "LEADS", columnaId: "ID" };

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
  "goi-navidad": { espera: ["user_lead"], prohibe: [] },
  "goi-imp": { espera: ["user_lead"], prohibe: [] },
  "doctor-touron-impl": { espera: ["user_lead"], prohibe: [] },
  "barbara-lizaur-impl": { espera: ["user_lead"], prohibe: [] },
  "barbara-lizaur-navidad": { espera: ["user_lead"], prohibe: [] },
  "lahera-impl": { espera: [], prohibe: [] },
  "trinidad-sonrisa": { espera: [], prohibe: ["user_lead"] },
};


/**
 * Selectores de los dos controles que una variante necesita y que el camino
 * feliz no toca: el honeypot (`hp`, dentro de un contenedor oculto que ningún
 * humano rellena) y el mensaje de error que el formulario muestra al rechazar
 * un envío. Se escriben una vez aquí para que la variante no invente selectores.
 */
const HP = (formulario) => `${formulario} input[name="hp"]`;
const ERROR_KP = (formulario) => `${formulario} [data-kp-lead-error]`;

/**
 * Los tres campos del alta de la Navidad de Bárbara Lizaur, escritos UNA vez:
 * los usan el camino feliz, el cuestionario y las variantes, y el honeypot les
 * añade el campo oculto.
 */
const CAMPOS_BARBARA_NAVIDAD = [
  { sel: '#kp-lead-barbara-lizaur-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
  { sel: '#kp-lead-barbara-lizaur-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
  { sel: '#kp-lead-barbara-lizaur-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
];
const CAMPOS_HONEYPOT_BARBARA_NAVIDAD = [
  ...CAMPOS_BARBARA_NAVIDAD,
  { sel: HP("#kp-lead-barbara-lizaur-hero-form"), valor: "spam", accion: "fijar" },
];

/**
 * Una fila por cada variante real de cada landing, con su resultado esperado.
 *
 * El camino feliz se recorre siempre; estas variantes se recorren ADEMÁS, cada
 * una con su propio teléfono de prueba (si no, la comprobación de «no debe
 * escribir fila» encontraría la fila de otro envío de la misma corrida).
 *
 * Cada variante declara:
 * - `campos`: sustituye los campos del primer paso (y `continuacion.campos` los
 *   del segundo, cuando la landing tiene dos).
 * - `pasos`: recorrido COMPLETO paso a paso, para asistentes multipaso donde el
 *   submit está oculto hasta el último paso. Cada paso es
 *   `{ formulario, campos, siguiente?, enviar?, boton?, espera? }`:
 *   - `formulario`: selector que tiene que estar VISIBLE antes de rellenarlo
 *     (el formulario, el `fieldset` del paso, el bloque del último envío).
 *   - `campos`: lo que se rellena o se marca en ese paso.
 *   - `siguiente`: botón que avanza. Opcional: en Lahera el paso cambia al
 *     marcar la respuesta, y entonces la espera del siguiente `formulario` es
 *     la única prueba de que avanzó.
 *   - `enviar: true`: este paso es un envío real a `/api/lead`.
 *   - `boton`: botón de envío cuando no es un `[type="submit"]` del propio
 *     formulario (Lahera envía con `button[type="button"]`).
 * - `espera`: destino esperado del ÚLTIMO paso, o `null` si la variante no
 *   exige ninguno. Los pasos intermedios declaran el suyo dentro de `pasos`.
 * - `hoja`: "si" si debe escribir fila, "no" si no debe tocar la hoja.
 * - `pixel`: eventos exigidos y prohibidos para ESTA variante.
 * - `rechazo`: el envío debe ser rechazado con 400, con ese mensaje a la vista
 *   y sin salir de la landing.
 */
export const LANDINGS = [
  {
    clave: "kp-moratalaz",
    clinica: "kp-dental",
    ruta: "/moratalaz",
    host: HOST_POR_CLINICA["kp-dental"],
    // Botón de contacto de la landing. La sección es la que el componente
    // deduce del DOM (el h2 de la sección de contacto), no una posición.
    whatsapp: { selector: '[data-wa="contacto"]', boton: "contacto", seccion: "Ven a vernos en Moratalaz" },
    // El contacto se guarda en el paso 1; la financiación completa la misma
    // fila en el paso 2 (`/moratalaz-financiacion`) y ahí decide el servidor.
    formulario: "#kp-lead-moratalaz-hero-form",
    campos: [
      { sel: '#kp-lead-moratalaz-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
      { sel: '#kp-lead-moratalaz-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-moratalaz-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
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
    // functions/api/adapters/kp-dental.ts (KP_DENTAL_SHEET_ID_DEFAULT): KP pasa a
    // UNA `LEADS` de 34 columnas, la del estándar. La pestaña se renombra
    // («Copia de LEADS» → `LEADS`) en el MISMO despliegue que este código, así
    // que hasta ese momento el smoke de KP falla por pestaña inexistente: es el
    // rojo esperado de la ventana de migración. La sede va en `DETALLE`, no en
    // una columna, así que aquí sólo se comprueba que cada campo caiga en la suya.
    estandar: true,
    hoja: { id: "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U", tab: "LEADS", columnaId: "ID" },
    variantes: [
      {
        // La pregunta de financiación del paso 2 decide si Meta recibe el lead:
        // «ahora no puedo» guarda la fila y NO convierte.
        nombre: "financiacion-no-califica",
        continuacion: {
          campos: [
            { sel: 'input[name="objetivo"][value="recuperar"]', accion: "marcar" },
            { sel: 'input[name="forma_pago"][value="ahora-no"]', accion: "marcar" },
          ],
        },
        espera: "/gracias-financiacion?lead_ok=1",
        hoja: "si",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        // El email es opcional: sin él el alta tiene que guardarse igual.
        nombre: "email-vacio",
        campos: [
          { sel: '#kp-lead-moratalaz-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-moratalaz-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
        ],
        espera: "/gracias?lead_ok=1",
        hoja: "si",
        pixel: { espera: ["user_lead"], prohibe: [] },
      },
      {
        // Honeypot: un robot rellena el campo oculto. No puede escribir fila ni
        // disparar el píxel.
        nombre: "honeypot",
        campos: [
          { sel: '#kp-lead-moratalaz-hero-form input[name="nombre"]', valor: "SMOKE QA" },
          { sel: '#kp-lead-moratalaz-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
          { sel: '#kp-lead-moratalaz-hero-form input[name="email"]', valor: EMAIL_SMOKE },
          { sel: HP("#kp-lead-moratalaz-hero-form"), valor: "spam", accion: "fijar" },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        // Teléfono demasiado corto: el servidor rechaza, el formulario lo dice y
        // no se escribe fila.
        nombre: "telefono-invalido",
        campos: [
          { sel: '#kp-lead-moratalaz-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-moratalaz-hero-form input[name="telefono"]', columna: "TELEFONO", valor: "12345" },
          { sel: '#kp-lead-moratalaz-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
        ],
        rechazo: { selector: ERROR_KP("#kp-lead-moratalaz-hero-form"), texto: "teléfono" },
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    clave: "kp-av-asturias",
    clinica: "kp-dental",
    ruta: "/av-asturias",
    host: HOST_POR_CLINICA["kp-dental"],
    whatsapp: { selector: '[data-wa="contacto"]', boton: "contacto", seccion: "Ven a vernos en Tetuán" },
    formulario: "#kp-lead-av-asturias-hero-form",
    campos: [
      { sel: '#kp-lead-av-asturias-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
      { sel: '#kp-lead-av-asturias-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-av-asturias-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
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
    // functions/api/adapters/kp-dental.ts: misma hoja y MISMA `LEADS` que
    // Moratalaz (una sola pestaña para las dos sedes; la sede va en `DETALLE`).
    // Hasta el renombrado («Copia de LEADS» → `LEADS`) esta pestaña no existe y
    // el smoke de KP sale rojo: es el rojo esperado de la ventana de migración.
    estandar: true,
    hoja: { id: "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U", tab: "LEADS", columnaId: "ID" },
    variantes: [
      {
        nombre: "financiacion-no-califica",
        continuacion: {
          campos: [
            { sel: 'input[name="objetivo"][value="recuperar"]', accion: "marcar" },
            { sel: 'input[name="forma_pago"][value="ahora-no"]', accion: "marcar" },
          ],
        },
        espera: "/gracias-financiacion?lead_ok=1",
        hoja: "si",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "email-vacio",
        campos: [
          { sel: '#kp-lead-av-asturias-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-av-asturias-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
        ],
        espera: "/gracias?lead_ok=1",
        hoja: "si",
        pixel: { espera: ["user_lead"], prohibe: [] },
      },
      {
        nombre: "honeypot",
        campos: [
          { sel: '#kp-lead-av-asturias-hero-form input[name="nombre"]', valor: "SMOKE QA" },
          { sel: '#kp-lead-av-asturias-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
          { sel: '#kp-lead-av-asturias-hero-form input[name="email"]', valor: EMAIL_SMOKE },
          { sel: HP("#kp-lead-av-asturias-hero-form"), valor: "spam", accion: "fijar" },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "telefono-invalido",
        campos: [
          { sel: '#kp-lead-av-asturias-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-av-asturias-hero-form input[name="telefono"]', columna: "TELEFONO", valor: "12345" },
          { sel: '#kp-lead-av-asturias-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
        ],
        rechazo: { selector: ERROR_KP("#kp-lead-av-asturias-hero-form"), texto: "teléfono" },
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    clave: "lahera-impl",
    // Estándar de la casa: UNA `LEADS` de 34 columnas, con `ID` en su
    // columna. Aquí sí se comprueba que cada campo caiga en la suya.
    // Estándar de la casa: UNA `LEADS` de 34 columnas, con `ID` en su columna:
    // aquí sí se comprueba que cada campo caiga en la suya.
    estandar: true,
    clave: "lahera-impl",
    clinica: "lahera-dental",
    ruta: "/impl",
    host: HOST_POR_CLINICA["lahera-dental"],
    // El botón flotante de Lahera declara su sitio y tiene id propio: el
    // componente usa ese id como sección (no hay ancestro con id). La pestaña
    // WHATSAPP no existía en su libro: el primer clic del endpoint la crea.
    whatsapp: { selector: '#lahera-whatsapp-float[data-wa="flotante"]', boton: "flotante", seccion: "lahera-whatsapp-float" },
    // Un solo paso, pero no termina en /gracias: el id de la fila viaja al
    // cuestionario (`/preguntas?lead_id=…`), que completa ESA misma fila.
    formulario: "#kp-lead-lahera-impl-form",
    campos: [
      { sel: '#kp-lead-lahera-impl-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
      { sel: '#kp-lead-lahera-impl-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-lahera-impl-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
    ],
    espera: "/preguntas?lead_id=",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/lahera-dental.ts (LAHERA_DENTAL_SHEET_ID / SHEET_TAB_LAHERA_DENTAL)
    hoja: { id: "1uVF-k7fEGRcvWmUTMK9o6HusdmPIPn61Sntg7wEop-o", tab: "LEADS", columnaId: "ID" },
    variantes: [
      {
        // El cuestionario completo de /preguntas, en el lado que SÍ califica
        // para Meta: paga a plazos con una cuota de 150-400 € (>= 150 €), así
        // que responde las cinco preguntas reales de la página y termina en
        // /gracias?lead_ok=1, donde el píxel dispara `user_lead`.
        //
        // Lahera no tiene botón «Siguiente»: cada `fieldset` se muestra al
        // marcar la respuesta anterior, así que ningún paso declara `siguiente`
        // y la espera del siguiente `fieldset` es la prueba de que avanzó. El
        // envío es el `button[type="button"]` que aparece al final.
        nombre: "preguntas-califica",
        pasos: [
          {
            formulario: "#kp-lead-lahera-impl-form",
            campos: [
              { sel: '#kp-lead-lahera-impl-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
              { sel: '#kp-lead-lahera-impl-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
              { sel: '#kp-lead-lahera-impl-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
            ],
            enviar: true,
            espera: "/preguntas?lead_id=",
          },
          {
            formulario: 'fieldset[data-question="objetivo"]',
            campos: [{ sel: 'input[name="objetivo"][value="recuperar"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset[data-question="forma_pago"]',
            campos: [{ sel: 'input[name="forma_pago"][value="mensualidades"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset[data-question="nomina"]',
            campos: [{ sel: 'input[name="nomina"][value="si"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset[data-question="cuota_mensual"]',
            campos: [{ sel: 'input[name="cuota_mensual"][value="150-400"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset[data-question="cercania_carlet"]',
            campos: [{ sel: 'input[name="cercania_carlet"][value="Puedo acercarme"]', accion: "marcar" }],
            enviar: true,
            boton: "#lahera-payment-questions [data-questions-submit]",
          },
        ],
        espera: "/gracias?lead_ok=1",
        hoja: "si",
        pixel: { espera: ["user_lead"], prohibe: [] },
      },
      {
        // El otro lado del cuestionario: mismo recorrido, pero «ahora mismo
        // no». La fila se guarda igual y la clínica llama; lo que NO puede
        // pasar es que Meta reciba la conversión, así que el servidor manda a
        // /gracias-financiacion, que no monta el píxel.
        nombre: "preguntas-no-califica",
        pasos: [
          {
            formulario: "#kp-lead-lahera-impl-form",
            campos: [
              { sel: '#kp-lead-lahera-impl-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
              { sel: '#kp-lead-lahera-impl-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
              { sel: '#kp-lead-lahera-impl-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
            ],
            enviar: true,
            espera: "/preguntas?lead_id=",
          },
          {
            formulario: 'fieldset[data-question="objetivo"]',
            campos: [{ sel: 'input[name="objetivo"][value="recuperar"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset[data-question="forma_pago"]',
            campos: [{ sel: 'input[name="forma_pago"][value="ahora-no"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset[data-question="cercania_carlet"]',
            campos: [{ sel: 'input[name="cercania_carlet"][value="Puedo acercarme"]', accion: "marcar" }],
            enviar: true,
            boton: "#lahera-payment-questions [data-questions-submit]",
          },
        ],
        espera: "/gracias-financiacion?lead_ok=1",
        hoja: "si",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "email-vacio",
        campos: [
          { sel: '#kp-lead-lahera-impl-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-lahera-impl-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
        ],
        espera: "/preguntas?lead_id=",
        hoja: "si",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "honeypot",
        campos: [
          { sel: '#kp-lead-lahera-impl-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-lahera-impl-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
          { sel: '#kp-lead-lahera-impl-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
          { sel: HP("#kp-lead-lahera-impl-form"), valor: "spam", accion: "fijar" },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "telefono-invalido",
        campos: [
          { sel: '#kp-lead-lahera-impl-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-lahera-impl-form input[name="telefono"]', columna: "TELEFONO", valor: "12345" },
          { sel: '#kp-lead-lahera-impl-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
        ],
        rechazo: { selector: ERROR_KP("#kp-lead-lahera-impl-form"), texto: "teléfono" },
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    clave: "goi-estetica",
    // Estándar de la casa: UNA `LEADS` de 34 columnas, con `ID` en su
    // columna. Aquí sí se comprueba que cada campo caiga en la suya.
    // Estándar de la casa: UNA `LEADS` de 34 columnas, con `ID` en su columna:
    // aquí sí se comprueba que cada campo caiga en la suya.
    estandar: true,
    clave: "goi-estetica",
    clinica: "goi",
    ruta: "/estetica",
    host: HOST_POR_CLINICA.goi,
    // La landing de estética de GOI no publica ningún botón de WhatsApp: no hay
    // [data-wa] ni enlace wa.me en /estetica. No se inventa un clic que medir.
    whatsapp: null,
    // Razón escrita de la ausencia: sin botón no hay fila de WHATSAPP que pedir.
    razonSinWhatsapp: "la landing /estetica no publica botón de WhatsApp (no hay [data-wa] ni enlace wa.me)",
    formulario: "#lead-form-estandar-goi-estetica",
    campos: [
      { sel: '#lead-form-estandar-goi-estetica input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
      { sel: '#lead-form-estandar-goi-estetica input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
      { sel: '#lead-form-estandar-goi-estetica input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
      { sel: '#lead-form-estandar-goi-estetica input[name="horario"][value="manana"]', accion: "marcar" },
    ],
    espera: "/gracias?lead_ok=1",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/goi.ts (GOI_SHEET_ID_DEFAULT / GOI_SHEET_TAB_LEADS):
    // la única pestaña de leads de GOI. Las de campaña quedaron congeladas, así
    // que la fila del smoke se busca —y se limpia— en LEADS.
    hoja: LANDING_HOJA_GOI,
    variantes: [
      {
        nombre: "email-vacio",
        campos: [
          { sel: '#lead-form-estandar-goi-estetica input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#lead-form-estandar-goi-estetica input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
          { sel: '#lead-form-estandar-goi-estetica input[name="horario"][value="manana"]', accion: "marcar" },
        ],
        espera: "/gracias?lead_ok=1",
        hoja: "si",
        pixel: { espera: ["user_lead"], prohibe: [] },
      },
      {
        nombre: "honeypot",
        campos: [
          { sel: '#lead-form-estandar-goi-estetica input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#lead-form-estandar-goi-estetica input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
          { sel: '#lead-form-estandar-goi-estetica input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
          { sel: '#lead-form-estandar-goi-estetica input[name="horario"][value="manana"]', accion: "marcar" },
          { sel: HP("#lead-form-estandar-goi-estetica"), valor: "spam", accion: "fijar" },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "telefono-invalido",
        campos: [
          { sel: '#lead-form-estandar-goi-estetica input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#lead-form-estandar-goi-estetica input[name="telefono"]', columna: "TELEFONO", valor: "12345" },
          { sel: '#lead-form-estandar-goi-estetica input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
          { sel: '#lead-form-estandar-goi-estetica input[name="horario"][value="manana"]', accion: "marcar" },
        ],
        rechazo: { selector: "#lead-error-goi-estetica", texto: "teléfono" },
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    // Campaña ACTIVA de Meta `120250747244200097` (GOI | NAVIDAD | CBO 70 |
    // Landing | NOV2026): sus anuncios activos enlazan
    // https://goi.publiparadentistas.com/navidad. No es la Navidad de
    // barbara-lizaur: el mismo slug monta la de GOI salvo en el dominio de
    // Bárbara (`src/pages/navidad.astro`).
    clave: "goi-navidad",
    estandar: true,
    clinica: "goi",
    ruta: "/navidad",
    host: HOST_POR_CLINICA.goi,
    // Burbuja flotante de la Navidad de GOI. Cuelga del contenedor de página, sin
    // ancestro con id ni sección: el componente envía SECCION vacía.
    whatsapp: { selector: '[data-wa="flotante"]', boton: "flotante", seccion: "" },
    // `showEmail={false}` y `nameRequired={false}`: la campaña capta sólo
    // nombre y teléfono, así que no se rellena ni se exige email.
    formulario: "#kp-lead-goi-vecino-form",
    campos: [
      { sel: '#kp-lead-goi-vecino-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
      { sel: '#kp-lead-goi-vecino-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
    ],
    espera: "/gracias?lead_ok=1",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/goi.ts (GOI_SHEET_ID_DEFAULT / GOI_SHEET_TAB_LEADS):
    // todo slug de GOI entra en su única `LEADS` de 34 columnas.
    hoja: LANDING_HOJA_GOI,
    variantes: [
      {
        // Honeypot: el servidor lo trata como spam y manda al gracias SIN
        // `lead_ok=1`, así que no dispara `user_lead` ni escribe fila.
        nombre: "honeypot",
        campos: [
          { sel: '#kp-lead-goi-vecino-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-goi-vecino-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
          { sel: HP("#kp-lead-goi-vecino-form"), valor: "spam", accion: "fijar" },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        // Teléfono demasiado corto: 400, el mensaje a la vista y ninguna fila.
        nombre: "telefono-invalido",
        campos: [
          { sel: '#kp-lead-goi-vecino-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-goi-vecino-form input[name="telefono"]', columna: "TELEFONO", valor: "12345" },
        ],
        rechazo: { selector: ERROR_KP("#kp-lead-goi-vecino-form"), texto: "teléfono" },
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    clave: "goi-imp",
    estandar: true,
    clinica: "goi",
    ruta: "/imp",
    host: HOST_POR_CLINICA.goi,
    whatsapp: { selector: '[data-wa="contacto"]', boton: "contacto", seccion: "Ven a vernos en Ciudad Real" },
    formulario: "#kp-lead-goi-imp-hero-form",
    campos: [
      { sel: '#kp-lead-goi-imp-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
      { sel: '#kp-lead-goi-imp-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-goi-imp-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
    ],
    espera: "/gracias?lead_ok=1",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    hoja: LANDING_HOJA_GOI,
    variantes: [
      {
        nombre: "honeypot",
        campos: [
          { sel: '#kp-lead-goi-imp-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-goi-imp-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
          { sel: HP("#kp-lead-goi-imp-hero-form"), valor: "spam", accion: "fijar" },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    clave: "doctor-touron-impl",
    clinica: "doctor-touron",
    ruta: "/impl",
    host: HOST_POR_CLINICA["doctor-touron"],
    whatsapp: { selector: '[data-wa="contacto"]', boton: "contacto", seccion: "Ven a vernos en Vilagarcía de Arousa" },
    formulario: "#kp-lead-doctor-touron-hero-form",
    campos: [
      { sel: '#kp-lead-doctor-touron-hero-form input[name="nombre"]', valor: "SMOKE QA" },
      { sel: '#kp-lead-doctor-touron-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-doctor-touron-hero-form input[name="email"]', valor: EMAIL_SMOKE },
    ],
    espera: "/gracias?lead_ok=1",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/doctor-touron.ts (DOCTOR_TOURON_SHEET_ID_DEFAULT / SHEET_TAB_DOCTOR_TOURON)
    // Fuera del ESTÁNDAR hasta su migración a una sola `LEADS` de 34
    // columnas: su pestaña es de la clínica (KP llama «MÓVIL» al teléfono) y no
    // se normaliza. El smoke comprueba la fila, no la columna.
    estandar: false,
    hoja: { id: "1IRZj-LwTvS5AFjEdJKo92d1biE69gysuatbtMjmrutE", tab: "LEADS_IMPLANTES" },
    variantes: [
      {
        nombre: "email-vacio",
        campos: [
          { sel: '#kp-lead-doctor-touron-hero-form input[name="nombre"]', valor: "SMOKE QA" },
          { sel: '#kp-lead-doctor-touron-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
        ],
        espera: "/gracias?lead_ok=1",
        hoja: "si",
        pixel: { espera: ["user_lead"], prohibe: [] },
      },
      {
        nombre: "honeypot",
        campos: [
          { sel: '#kp-lead-doctor-touron-hero-form input[name="nombre"]', valor: "SMOKE QA" },
          { sel: '#kp-lead-doctor-touron-hero-form input[name="telefono"]', valor: MARCADOR_TELEFONO },
          { sel: '#kp-lead-doctor-touron-hero-form input[name="email"]', valor: EMAIL_SMOKE },
          { sel: HP("#kp-lead-doctor-touron-hero-form"), valor: "spam", accion: "fijar" },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "telefono-invalido",
        campos: [
          { sel: '#kp-lead-doctor-touron-hero-form input[name="nombre"]', valor: "SMOKE QA" },
          { sel: '#kp-lead-doctor-touron-hero-form input[name="telefono"]', valor: "12345" },
          { sel: '#kp-lead-doctor-touron-hero-form input[name="email"]', valor: EMAIL_SMOKE },
        ],
        rechazo: { selector: ERROR_KP("#kp-lead-doctor-touron-hero-form"), texto: "teléfono" },
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    clave: "barbara-lizaur-impl",
    // Estándar de la casa: UNA `LEADS` de 34 columnas, con `ID` en su
    // columna. Aquí sí se comprueba que cada campo caiga en la suya.
    // Estándar de la casa: UNA `LEADS` de 34 columnas, con `ID` en su columna:
    // aquí sí se comprueba que cada campo caiga en la suya.
    estandar: true,
    clave: "barbara-lizaur-impl",
    clinica: "barbara-lizaur",
    ruta: "/impl",
    host: HOST_POR_CLINICA["barbara-lizaur"],
    // Hay un botón de WhatsApp por sede; todos declaran el MISMO sitio
    // (`contacto`) y la misma sección, así que el primero es representativo.
    whatsapp: { selector: '[data-wa="contacto"]', boton: "contacto", seccion: "Ven a vernos en Ciudad Lineal" },
    formulario: "#kp-lead-barbara-lizaur-hero-form",
    campos: [
      { sel: '#kp-lead-barbara-lizaur-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
      { sel: '#kp-lead-barbara-lizaur-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
      { sel: '#kp-lead-barbara-lizaur-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
    ],
    espera: "/gracias?lead_ok=1",
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/barbara-lizaur.ts (BARBARA_LIZAUR_SHEET_ID_DEFAULT / SHEET_TAB_BARBARA_LIZAUR)
    hoja: { id: "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0", tab: "LEADS", columnaId: "ID" },
    variantes: [
      {
        nombre: "email-vacio",
        campos: [
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
        ],
        espera: "/gracias?lead_ok=1",
        hoja: "si",
        pixel: { espera: ["user_lead"], prohibe: [] },
      },
      {
        nombre: "honeypot",
        campos: [
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="telefono"]', columna: "TELEFONO", valor: MARCADOR_TELEFONO },
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
          { sel: HP("#kp-lead-barbara-lizaur-hero-form"), valor: "spam", accion: "fijar" },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "telefono-invalido",
        campos: [
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="telefono"]', columna: "TELEFONO", valor: "12345" },
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
        ],
        rechazo: { selector: ERROR_KP("#kp-lead-barbara-lizaur-hero-form"), texto: "teléfono" },
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    // Campaña ACTIVA de Meta `120251239052370277` (BL | NAVIDAD | CBO 70 |
    // LANDING | DIC2026): sus anuncios activos enlazan
    // https://barbara-lizaur-cd.publiparadentistas.com/navidad. Esta página
    // sólo sirve la Navidad de Bárbara cuando la clínica es barbara-lizaur; el
    // contacto se guarda en el paso 1 y el cuestionario de financiación
    // (/navidad-preguntas) completa ESA fila en el paso 2.
    clave: "barbara-lizaur-navidad",
    estandar: true,
    clinica: "barbara-lizaur",
    ruta: "/navidad",
    host: HOST_POR_CLINICA["barbara-lizaur"],
    whatsapp: { selector: '[data-wa="contacto"]', boton: "contacto", seccion: "Ven a vernos en Ciudad Lineal" },
    formulario: "#kp-lead-barbara-lizaur-hero-form",
    campos: CAMPOS_BARBARA_NAVIDAD,
    espera: "/gracias?lead_ok=1",
    continuacion: {
      // El contacto se guarda en el paso 1 y el id viaja en `sessionStorage`
      // (`barbara_navidad_contact`), no en la URL: el formulario navega a su
      // `financingPath` tal cual.
      espera: "/navidad-preguntas",
      formulario: "#navidad-questions",
      // El cuestionario se revela al marcar: cada respuesta destapa la
      // siguiente, así que el orden de estos campos es el del formulario.
      // «mensualidades» + «150-400» califica para Meta (>= 150 €/mes).
      campos: [
        { sel: 'input[name="objetivo"][value="recuperar"]', accion: "marcar" },
        { sel: 'input[name="forma_pago"][value="mensualidades"]', accion: "marcar" },
        { sel: 'input[name="nomina"][value="si"]', accion: "marcar" },
        { sel: 'input[name="cuota_mensual"][value="150-400"]', accion: "marcar" },
      ],
    },
    envio: { ariaBusy: true, etiqueta: "Enviando…" },
    // functions/api/adapters/barbara-lizaur.ts (BARBARA_LIZAUR_SHEET_ID_DEFAULT / SHEET_TAB_BARBARA_LIZAUR)
    hoja: { id: "1tRX9rQcv_PAuEDti8ulGhbRnqq0JSPW1qVld-7KXqF0", tab: "LEADS", columnaId: "ID" },
    variantes: [
      {
        // Honeypot: el servidor lo trata como spam y NO devuelve `lead_id`, así
        // que el paso 1 no navega y el cuestionario no llega a abrirse. La
        // variante declara un solo paso a propósito.
        nombre: "honeypot",
        // `campos` es lo que la variante rellena en el paso 1; se declara también
        // fuera de `pasos` porque es el contrato común de todo honeypot (y aquí
        // el recorrido es de UN solo paso, a propósito).
        campos: CAMPOS_HONEYPOT_BARBARA_NAVIDAD,
        pasos: [
          {
            formulario: "#kp-lead-barbara-lizaur-hero-form",
            campos: CAMPOS_HONEYPOT_BARBARA_NAVIDAD,
            enviar: true,
          },
        ],
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        // El cuestionario en el lado que NO califica para Meta: «ahora no»
        // completa la fila igual y el servidor manda a la página de gracias
        // que no monta el píxel.
        nombre: "preguntas-no-califica",
        pasos: [
          {
            formulario: "#kp-lead-barbara-lizaur-hero-form",
            campos: CAMPOS_BARBARA_NAVIDAD,
            enviar: true,
            espera: "/navidad-preguntas",
          },
          {
            formulario: "#navidad-questions",
            campos: [
              { sel: 'input[name="objetivo"][value="recuperar"]', accion: "marcar" },
              { sel: 'input[name="forma_pago"][value="ahora-no"]', accion: "marcar" },
            ],
            enviar: true,
          },
        ],
        espera: "/gracias-financiacion?lead_ok=1",
        hoja: "si",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        nombre: "telefono-invalido",
        campos: [
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="telefono"]', columna: "TELEFONO", valor: "12345" },
          { sel: '#kp-lead-barbara-lizaur-hero-form input[name="email"]', columna: "EMAIL", valor: EMAIL_SMOKE },
        ],
        rechazo: { selector: ERROR_KP("#kp-lead-barbara-lizaur-hero-form"), texto: "teléfono" },
        espera: null,
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
  {
    clave: "trinidad-sonrisa",
    // Estándar de la casa: UNA `LEADS` de 34 columnas, con `ID` en su
    // columna. Aquí sí se comprueba que cada campo caiga en la suya.
    // Estándar de la casa: UNA `LEADS` de 34 columnas, con `ID` en su columna:
    // aquí sí se comprueba que cada campo caiga en la suya.
    estandar: true,
    clave: "trinidad-sonrisa",
    clinica: "trinidad-fonolla",
    ruta: "/sonrisa",
    host: HOST_POR_CLINICA["trinidad-fonolla"],
    // Trinidad no publica WhatsApp en /sonrisa: WHATSAPP_NOT_ON_ROOT deja su
    // número fuera de la raíz y su único botón vive en la página de gracias.
    whatsapp: null,
    razonSinWhatsapp: "Trinidad no publica botón de WhatsApp en /sonrisa (WHATSAPP_NOT_ON_ROOT: su número vive en la página de gracias)",
    // Su envío lo resuelve un listener de DOCUMENTO en fase de captura
    // (Trinidad: `src/clinics/trinidad-fonolla/VueltaColeForm.astro`), así que el
    // formulario no lleva `data-bound` propio: se declara aquí y la marca de
    // página queda como diagnóstico, nunca como puerta.
    manejoSubmit: "documento",
    formulario: 'form[data-tf-lead]:has(#tf-1-nombre)',
    campos: [
      { sel: "#tf-1-nombre", columna: "NOMBRE", valor: "SMOKE QA" },
      { sel: "#tf-1-hijo", valor: "Smoke 9 años" },
      { sel: "#tf-1-telefono", columna: "TELEFONO", valor: MARCADOR_TELEFONO },
      { sel: "#tf-1-email", columna: "EMAIL", valor: EMAIL_SMOKE },
    ],
    espera: "/preguntas?lead_id=",
    // El formulario de Trinidad no marca aria-busy: sólo deshabilita el submit.
    envio: {},
    // functions/api/adapters/trinidad-fonolla.ts (TRINIDAD_FONOLLA_SHEET_ID_DEFAULT / SHEET_TAB_TRINIDAD_FONOLLA)
    hoja: { id: "1gT3nlqZLoDv6EAYUodox14E0g5_2K_yjNIStCtXfc5Y", tab: "LEADS", columnaId: "ID" },
    variantes: [
      {
        // El cuestionario completo de /preguntas, en el lado que el servidor
        // considera «principal»: dientes movidos + un hábito + una señal.
        // Recorre los cuatro pasos reales (dos radios que avanzan solos, dos
        // listas de casillas, una de ellas con «Siguiente») y envía en el
        // último, que es donde el submit deja de estar oculto.
        nombre: "preguntas-califica",
        pasos: [
          {
            formulario: 'form[data-tf-lead]:has(#tf-1-nombre)',
            campos: [
              { sel: "#tf-1-nombre", columna: "NOMBRE", valor: "SMOKE QA" },
              { sel: "#tf-1-hijo", valor: "Smoke 9 años" },
              { sel: "#tf-1-telefono", columna: "TELEFONO", valor: MARCADOR_TELEFONO },
              { sel: "#tf-1-email", columna: "EMAIL", valor: EMAIL_SMOKE },
            ],
            enviar: true,
            espera: "/preguntas?lead_id=",
          },
          // Radios con `data-auto-next`: el paso cambia al marcar, sin botón.
          {
            formulario: 'fieldset:has(input[name="dientes"])',
            campos: [{ sel: 'input[name="dientes"][value="si"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset:has(input[name="respiracion"])',
            campos: [{ sel: 'input[name="respiracion"][value="si"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset:has(input[name="habitos"])',
            campos: [{ sel: 'input[name="habitos"][value="unas"]', accion: "marcar" }],
            siguiente: ".tf-questionnaire-actions [data-question-next]",
          },
          {
            // Último paso: al mostrarse, el submit ya está visible.
            formulario: 'fieldset:has(input[name="senales"])',
            campos: [{ sel: 'input[name="senales"][value="torcidos"]', accion: "marcar" }],
            enviar: true,
            boton: 'form[action="/api/lead"] button[type="submit"]',
          },
        ],
        espera: "/gracias?lead_ok=1",
        hoja: "si",
        pixel: { espera: ["user_lead"], prohibe: [] },
      },
      {
        // El otro lado: los dientes NO se han movido, así que el servidor
        // decide «alternativa» y manda a la página de gracias que no
        // convierte. La fila se completa igual.
        nombre: "preguntas-no-califica",
        pasos: [
          {
            formulario: 'form[data-tf-lead]:has(#tf-1-nombre)',
            campos: [
              { sel: "#tf-1-nombre", columna: "NOMBRE", valor: "SMOKE QA" },
              { sel: "#tf-1-hijo", valor: "Smoke 9 años" },
              { sel: "#tf-1-telefono", columna: "TELEFONO", valor: MARCADOR_TELEFONO },
              { sel: "#tf-1-email", columna: "EMAIL", valor: EMAIL_SMOKE },
            ],
            enviar: true,
            espera: "/preguntas?lead_id=",
          },
          {
            formulario: 'fieldset:has(input[name="dientes"])',
            campos: [{ sel: 'input[name="dientes"][value="no"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset:has(input[name="respiracion"])',
            campos: [{ sel: 'input[name="respiracion"][value="no"]', accion: "marcar" }],
          },
          {
            formulario: 'fieldset:has(input[name="habitos"])',
            campos: [{ sel: 'input[name="habitos"][value="unas"]', accion: "marcar" }],
            siguiente: ".tf-questionnaire-actions [data-question-next]",
          },
          {
            formulario: 'fieldset:has(input[name="senales"])',
            campos: [{ sel: 'input[name="senales"][value="torcidos"]', accion: "marcar" }],
            enviar: true,
            boton: 'form[action="/api/lead"] button[type="submit"]',
          },
        ],
        espera: "/gracias-cordoba/",
        hoja: "si",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
      {
        // Honeypot: el servidor lo trata como spam y manda a la página de
        // gracias que NO convierte (ni fila ni `user_lead`).
        nombre: "honeypot",
        campos: [
          { sel: "#tf-1-nombre", columna: "NOMBRE", valor: "SMOKE QA" },
          { sel: "#tf-1-hijo", valor: "Smoke 9 años" },
          { sel: "#tf-1-telefono", columna: "TELEFONO", valor: MARCADOR_TELEFONO },
          { sel: "#tf-1-email", columna: "EMAIL", valor: EMAIL_SMOKE },
          { sel: HP("form[data-tf-lead]:has(#tf-1-nombre)"), valor: "spam", accion: "fijar" },
        ],
        espera: "/gracias-cordoba",
        hoja: "no",
        pixel: { espera: [], prohibe: ["user_lead"] },
      },
    ],
  },
];

/** Busca una landing por su clave. */
export function landingPorClave(clave) {
  return LANDINGS.find((landing) => landing.clave === clave);
}

/**
 * Selectores de formulario que usa una entrada: el de la landing, el de su
 * continuación y los de los pasos que declaren las variantes.
 */
function formulariosDe(landing) {
  const formularios = new Set();
  const meter = (paso) => {
    if (paso?.formulario) formularios.add(paso.formulario);
  };
  meter(landing);
  meter(landing.continuacion);
  for (const variante of landing.variantes ?? []) {
    for (const paso of variante.pasos ?? []) meter(paso);
  }
  return formularios;
}

/**
 * Todos los campos que la ENTRADA de una landing declara, en cualquier paso o
 * variante.
 *
 * El arnés compara los campos reales de un formulario con lo que la entrada
 * declara de esa landing. Una variante puede dejar un campo sin rellenar a
 * propósito (`email-vacio` deja el email vacío para probar que el alta se guarda
 * igual): ese campo lo declara la landing en `campos`, así que no es un sobrante.
 * Lo que no declara NADIE en la entrada es lo que sobra.
 */
export function camposDeLaEntrada(formulario) {
  for (const landing of LANDINGS) {
    if (!formulariosDe(landing).has(formulario)) continue;
    return [
      ...(landing.campos ?? []),
      ...(landing.continuacion?.campos ?? []),
      ...(landing.variantes ?? []).flatMap((variante) => [
        ...(variante.campos ?? []),
        ...(variante.continuacion?.campos ?? []),
        ...(variante.pasos ?? []).flatMap((paso) => paso.campos ?? []),
      ]),
    ];
  }
  return [];
}

/**
 * Los campos que el arnés tiene que IGNORAR en un formulario, con su razón.
 *
 * El arnés enumera los campos reales del formulario y los compara con los
 * declarados. Lo que no es un dato del paciente pero sí está en la página
 * (type="hidden", el honeypot y el botón de envío se ignoran siempre) se
 * declara en la entrada como `integrados: [{ name, razon }]`, y el arnés los
 * exige igual: un ignorado que desaparece también es rojo.
 */
export function integradosDeFormulario(formulario) {
  for (const landing of LANDINGS) {
    if (formulariosDe(landing).has(formulario)) return landing.integrados ?? [];
  }
  return [];
}

/**
 * Dónde vive el manejador de `submit` del formulario de una entrada.
 *
 * La puerta del arnés exige la señal DEL FORMULARIO (`data-bound` sobre su
 * `HTMLFormElement`), porque la marca de página `<html data-form-bound>` la
 * enciende el listener de CUALQUIER formulario de la landing y daba por listo
 * uno que no lo estaba.
 *
 * Hay una forma de enganche que no se puede leer del formulario: el listener de
 * DOCUMENTO en fase de captura (`trinidad-fonolla/VueltaColeForm.astro`). Para
 * esas landings se declara `manejoSubmit: "documento"` con su razón, y entonces
 * la marca de página se lee sólo como DIAGNÓSTICO (explica el rojo) y la puerta
 * que queda es la isla del formulario. Por defecto es `"propio"`: exigir la
 * señal del formulario es la regla, y una entrada nueva tiene que declarar lo
 * contrario por escrito.
 */
export function manejoDeFormulario(formulario) {
  for (const landing of LANDINGS) {
    if (formulariosDe(landing).has(formulario)) return landing.manejoSubmit ?? "propio";
  }
  return "propio";
}

/**
 * Pasos del recorrido de una landing, en orden.
 *
 * El primero es el formulario de la propia landing; si la landing tiene un
 * segundo paso (`continuacion`), el primero espera esa página intermedia y el
 * segundo espera el destino final declarado en `espera`.
 */
export function pasosDe(landing) {
  // Los pasos de una landing SIEMPRE envían: el segundo paso de KP completa la
  // fila, no «avanza» a otro formulario. Se declara explícito porque el bucle de
  // recorrido distingue los dos casos, y sin esta marca el paso 1 de KP se
  // quedaba esperando un formulario que nunca aparecía.
  const primero = {
    formulario: landing.formulario,
    campos: landing.campos,
    espera: landing.continuacion ? landing.continuacion.espera : landing.espera,
    enviar: true,
  };
  if (!landing.continuacion) return [primero];
  return [
    primero,
    {
      formulario: landing.continuacion.formulario,
      campos: landing.continuacion.campos,
      espera: landing.espera,
      enviar: true,
    },
  ];
}

for (const landing of LANDINGS) {
  landing.pixel = PIXEL_POR_CLAVE[landing.clave] ?? { espera: [], prohibe: [] };
}
