import { calificaParaMeta } from "./_lib/calificacion";
import type { Env, LeadAdapter, LeadRow } from "./adapters/base";
import { isDentalaraImplantesSlug } from "./adapters/dentalara";
import { esSlugTrinidad } from "./adapters/trinidad-fonolla";
import { isBarbaraNavidad, isFadesCarmonaTwoStep, validateLead, type LeadInput } from "./_lib/validate";
import {
  DEFAULT_NOTIFY_FROM,
  DEFAULT_NOTIFY_TO,
  avisarLeadSinGuardar,
  isRecruitmentSlug,
  resolveNotifyTo,
  sendLeadNotification,
} from "./_lib/notify";
import { parsePushTokens, pushBodyFor, pushTitleFor, sendExpoPush } from "./_lib/push";
import { extractPequesAge } from "./_lib/peques";
import {
  decodeTrinidadAnswers,
  trinidadAnswersOutcome,
  trinidadQuestionsRedirect,
} from "../../src/lib/trinidad-questionnaire";

export interface LeadResponse {
  status: number;
  json: Record<string, unknown>;
}

/**
 * Añade `lead_id` a la respuesta de un alta YA guardada.
 *
 * Decisión del dueño: toda alta guardada responde con el id de su fila, para
 * que el cliente no tenga que buscarlo en `sessionStorage` ni localizar la fila
 * por teléfono. El id es el de la fila escrita: el que devolvió el adaptador y,
 * en un paso 2 que actualiza en sitio, el que traía la petición (es esa misma
 * fila). Sin id la respuesta queda exactamente como estaba: spam y fallo de
 * persistencia no lo llevan porque no hay fila, y nunca se inventa uno.
 */
export function conLeadId(
  json: Record<string, unknown>,
  id: string | null | undefined,
): Record<string, unknown> {
  return id ? { ...json, lead_id: id } : json;
}

const hits = new Map<string, number[]>();
const WINDOW_MS = 60_000;
const MAX_HITS = 20;

export function isRateLimited(key: string, now = Date.now()): boolean {
  const arr = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  arr.push(now);
  hits.set(key, arr);
  return arr.length > MAX_HITS;
}

export function clearRateLimit(): void {
  hits.clear();
}

/**
 * Página de agradecimiento SIN píxel: la visita no dispara `user_lead`.
 * Se usa cuando el lead no cumple el criterio económico de la clínica. La ruta
 * existe solo para eso, y `PixelManager` no la tiene entre sus rutas de
 * conversión, así que Meta no recibe nada.
 */

/** Sedes de KP cuyo paso 2 decide si el lead puede pagar antes de tocar el píxel. */
const SEDES_KP_PASO2 = new Set(["moratalaz", "av-asturias"]);

/**
 * Quita `lead_ok=1` de un destino sin cambiar la página.
 *
 * Para el spam del honeypot: el visitante no debe ver un error, pero Meta no
 * puede contar la conversión de un lead que nunca se guardó. La misma página de
 * gracias sin `lead_ok=1` no dispara `user_lead` y el flujo no cambia.
 */
export function sinConversion(url: string): string {
  return url
    .replace(/([?&])lead_ok=1&?/i, "$1")
    .replace(/([?&])$/, "")
    .replace(/\?&/, "?");
}

/**
 * ¿Este envío es el segundo paso de una sede de KP? Sólo entonces el criterio
 * económico decide si el lead dispara `user_lead`. Vale para las dos sedes: la
 * pregunta de financiación y el criterio son los mismos.
 */
export function sedeKpConFinanciacion(clinic: string, slug: string): boolean {
  return clinic === "kp-dental" && SEDES_KP_PASO2.has(slug);
}

/** ¿Este envío es el segundo paso de una sede de KP? */
export function esPaso2ConCalificacion(
  clinic: string,
  slug: string,
  step: number | undefined,
): boolean {
  return sedeKpConFinanciacion(clinic, slug) && step === 2;
}
export const GRACIAS_SIN_CONVERSION = "/gracias-financiacion?lead_ok=1";

/**
 * Where a vuelta-al-cole family lands when the questionnaire came back empty:
 * the thanks page that neither fires the pixel nor promises anything. It used
 * to be decided inside `/preguntas`; the server decides it now.
 */
export const TRINIDAD_EMPTY_ANSWERS_REDIRECT = "/gracias-cordoba/";

/**
 * Trinidad no usa /gracias-financiacion: esa es la página de KP. Compartir una
 * ruta de página entre clínicas termina mostrando la oferta de otra
 * («cuotas» en una clínica de Córdoba) y, peor, disparando el píxel de KP
 * desde un formulario ajeno. Cada clínica tiene la suya.
 */
export const TRINIDAD_SIN_CONVERSION = TRINIDAD_EMPTY_ANSWERS_REDIRECT;

export function redirectFor(clinic: string, edad?: string, slug?: string, hijo?: string): string {
  // CONVENCIÓN lead_ok (todas las clínicas): todo redirect hacia una ruta de
  // conversión (/gracias, /gracias-reclutamiento) DEBE llevar `?lead_ok=1`.
  // Esa query es la única señal que PixelManager usa para disparar el evento;
  // una ruta de conversión directa sin query NO dispara a propósito (anti
  // re-disparo en recargas / visitas directas). sessionStorage queda SOLO
  // para `lead_fired`.
  // Kids age filter: 6 or less → alternate thanks page WITHOUT conversion
  // event (Meta does not learn from these leads); 7+ → normal flow.
  // Consolidación 2026-09-29: sanchez 7+ → /gracias; sanchez ≤6 (cualquier
  // slug) → /gracias-vuelta-peques. Dentalara and default intact.
  if (clinic === "sanchez-arranz" && edad === "6-o-menos") {
    return "/gracias-vuelta-peques";
  }
  if (clinic === "sanchez-arranz") return "/gracias?lead_ok=1";
  // GOI /peques: el lead siempre se persiste primero. Los menores de 8 van
  // a un gracias informativo sin señal de conversión; 8 exactos y mayores
  // siguen el gracias normal con lead_ok=1.
  if (clinic === "goi" && slug === "peques") {
    const age = extractPequesAge(hijo);
    if (age !== undefined && age < 8) return "/gracias-peques";
  }
  // Dentalara: la landing de implantes es de UN paso y cierra en el /gracias
  // compartido (misma página de gracias con su propia tarjeta). El
  // reclutamiento conserva su gracias propia: su paso 2 sigue siendo 2 pasos.
  if (clinic === "dentalara") {
    return isDentalaraImplantesSlug(slug) ? "/gracias?lead_ok=1" : "/gracias-reclutamiento?lead_ok=1";
  }
  return "/gracias?lead_ok=1";
}

export async function handleLeadRequest(
  body: LeadInput,
  env: Env,
  adapter: LeadAdapter,
  opts: { ip?: string; fetchFn?: typeof fetch } = {},
): Promise<LeadResponse> {
  if (opts.ip && isRateLimited(opts.ip)) return { status: 429, json: { ok: false, error: "rate_limited" } };
  const v = validateLead(body);
  if (!v.ok) return { status: 400, json: { ok: false, error: v.error } };
  const isTrinidadVueltaCole =
    v.row.clinic === "trinidad-fonolla" && esSlugTrinidad(v.row.slug);
  if (v.spam) {
    // Un bot no debe ver un error, pero Meta tampoco puede contar la conversión
    // de un lead que nunca se guardó: la página de gracias sin `lead_ok=1` no
    // dispara `user_lead`. Antes el spam convertía en las ocho clínicas que no
    // tienen página propia de no-conversión (Trinidad sí la tenía).
    const destino = isTrinidadVueltaCole
      ? TRINIDAD_SIN_CONVERSION
      : sinConversion(redirectFor(body.clinic, body.edad, body.slug, body.hijo));
    return { status: 200, json: { ok: true, redirect: destino } };
  }
  const row: LeadRow = v.row;
  // Corrida del smoke (`?test=1&smoke=1`): la fila y el píxel siguen igual, el
  // aviso no sale. Ya viene exigida la pareja `test` + `smoke` en `validateLead`.
  const smoke = v.smoke;
  const isNavidad = isBarbaraNavidad(row.clinic, row.slug);
  const isLaheraImpl = row.clinic === "lahera-dental" && row.slug === "impl";
  const isLaheraQuestions = isLaheraImpl && row.step === 2 && Boolean(row.lead_id);
  if (isLaheraQuestions) {
    const objective = row.situacion?.split(" · ", 1)[0];
    if (!row.forma_pago && objective !== "Prefiere quedarse aquí") {
      return { status: 400, json: { ok: false, error: "invalid_forma_pago" } };
    }
    if (row.forma_pago === "mensualidades" && (!row.nomina || !row.cuota_mensual)) {
      return { status: 400, json: { ok: false, error: !row.nomina ? "invalid_nomina" : "invalid_cuota_mensual" } };
    }
    if (row.forma_pago !== "mensualidades") {
      delete row.nomina;
      delete row.cuota_mensual;
    }
  }
  // Errores con código útil en vez de 500 genérico:
  // - lead_not_found → 404 (paso 2 con ID desconocido)
  // - fallos upstream de Google (red, permisos, tab) → 502 con el código.
  //   Los códigos sheets_* pueden traer sufijo de diagnóstico
  //   (`sheets_append_failed:403:PERMISSION_DENIED`) — el prefijo decide.
  // - misconfig del servidor (SHEET_ID_*, GOOGLE_SA_JSON) → 500 con el código
  const isSheetsUpstream = (code: string): boolean => code.startsWith("sheets_");
  let mocked = false;
  let persistedId: string | null = null;
  try {
    const pres = await adapter.persistLead(row, env);
    if (typeof pres === "object" && pres !== null) {
      mocked = pres.mocked === true;
      if (typeof pres.id === "string" && pres.id.length > 0) persistedId = pres.id;
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : "";
    // El lead NO puede desaparecer cuando la hoja falla: antes de responder se
    // deja la copia de emergencia (log con marcador + correo interno). Nunca
    // lanza y nunca cambia la respuesta.
    // Sin BREVO_API_KEY o con SHEETS_MOCK=1 queda solo el log, que ya es copia.
    // En smoke no se avisa de nada, ni siquiera de este fallo: la corrida no
    // puede gastar cuota de Brevo ni dejar un rastro de error esperado.
    if (!smoke) await avisarLeadSinGuardar(env, row, body.clinic, code, opts.fetchFn);
    if (code === "lead_not_found") {
      return { status: 404, json: { ok: false, error: "lead_not_found" } };
    }
    if (isSheetsUpstream(code)) {
      return { status: 502, json: { ok: false, error: code } };
    }
    if (code.startsWith("missing SHEET_ID_") || code === "missing GOOGLE_SA_JSON" || code === "invalid GOOGLE_SA_JSON") {
      return { status: 500, json: { ok: false, error: code } };
    }
    // Fallo sin código clasificado: el paciente no ve un error y Meta no cuenta
    // la conversión de un lead que no se guardó. Mismo criterio que el spam:
    // la misma página de gracias, SIN `lead_ok=1`. Si el destino natural ya
    // venía sin `lead_ok=1` (Trinidad), se deja tal cual.
    const destinoFallo = isTrinidadVueltaCole
      ? TRINIDAD_SIN_CONVERSION
      : sinConversion(
          redirectFor(body.clinic, body.edad, row.slug ?? body.slug, row.hijo ?? body.hijo),
        );
    return { status: 200, json: { ok: true, redirect: destinoFallo } };
  }
  // El formulario progresivo que sí queda (Fades Carmona) guarda primero el
  // contacto y devuelve su ID estable; el segundo paso completa horario y
  // situación sobre esa misma fila. Las landings de KP ya NO pasan por aquí:
  // se guardan y se avisan en la misma petición (S20).
  if (isFadesCarmonaTwoStep(body.clinic, row.slug ?? body.slug) && (row.step ?? 1) === 1) {
    const leadId = persistedId ?? row.lead_id;
    if (!leadId) return { status: 500, json: { ok: false, error: "missing_lead_id" } };
    return { status: 200, json: mocked ? { ok: true, lead_id: leadId, mock: true } : { ok: true, lead_id: leadId } };
  }
  // Reclutamiento dentalara en 2 pasos: paso 1 devuelve el ID para el
  // hidden+sessionStorage del form; paso 2 redirige al gracias compartido.
  // La landing de implantes NO entra aquí: es un solo paso y responde con
  // `redirect` como el resto de clínicas.
  // `mock: true` solo aparece cuando el adapter resolvió en memoria (dev sin
  // credenciales o SHEETS_MOCK=1): el form lo ignora, pero en DevTools deja
  // claro que NADA llegó al Sheet real (diagnóstico del "200 sin fila").
  if (
    body.clinic === "dentalara" &&
    (row.step ?? 1) === 1 &&
    !isDentalaraImplantesSlug(row.slug ?? body.slug)
  ) {
    return { status: 200, json: mocked ? { ok: true, lead_id: row.lead_id, mock: true } : { ok: true, lead_id: row.lead_id } };
  }
  // Trinidad Fonollá, vuelta al cole: el cuestionario es un flujo de DOS pasos
  // que ahora se guarda de verdad.
  //
  // - Paso 1: la fila nace en `LEADS` y el id de ESA fila viaja en el redirect
  //   (y en el JSON): es la única continuidad. Antes era una cookie de 30
  //   minutos y, cuando expiraba, las respuestas se perdían en silencio.
  // - Paso 2: el cuestionario completa la MISMA fila con `lead_id` y el
  //   SERVIDOR decide el gracias (antes lo decidía la página, que calculaba el
  //   resultado en el navegador, borraba la cookie y redirigía sin enviar nada).
  if (isTrinidadVueltaCole) {
    if ((row.step ?? 1) === 2) {
      // `validateLead` ya rechazó un cuerpo fuera del catálogo cerrado.
      const answers = decodeTrinidadAnswers(row.situacion);
      const outcome = answers ? trinidadAnswersOutcome(answers) : "omitido";
      const questionsRedirect =
        outcome === "principal"
          ? redirectFor(body.clinic, body.edad, row.slug ?? body.slug, row.hijo ?? body.hijo)
          : outcome === "alternativa"
            ? TRINIDAD_SIN_CONVERSION
            : TRINIDAD_EMPTY_ANSWERS_REDIRECT;
      return { status: 200, json: conLeadId({ ok: true, redirect: questionsRedirect }, persistedId ?? row.lead_id) };
    }
    if (!persistedId) return { status: 500, json: { ok: false, error: "missing_lead_id" } };
    const questionsRedirect = trinidadQuestionsRedirect(persistedId);
    // Un aviso por lead: el cuestionario es la continuación del mismo paciente.
    await notifyLead(env, row, body.clinic, questionsRedirect, opts.fetchFn, smoke);
    return { status: 200, json: { ok: true, redirect: questionsRedirect, lead_id: persistedId } };
  }
  // Peques (6-o-menos): el redirect lleva el ID estable (?id= uuid,
  // col A de LEADS_EDAD_TEMPRANA) para que el mini-form de cumple
  // actualice esa misma fila vía /api/peque-cumple. Sin PII en la URL:
  // el ID es opaco (mismo patrón que lead_id de Dentalara). Si el
  // adapter no devolvió ID (defensivo: siempre lo devuelve), redirect
  // sin ?id= y el mini-form cae al modo legacy (localStorage + éxito,
  // sin POST).
  let redirect = redirectFor(body.clinic, body.edad, row.slug ?? body.slug, row.hijo ?? body.hijo);
  if (isLaheraQuestions) {
    const cannotVisit = row.situacion?.endsWith(" · Carlet: No puedo acercarme");
    const questionsRedirect = !cannotVisit && calificaParaMeta(row) ? redirect : GRACIAS_SIN_CONVERSION;
    // Paso 2: la fila que se acaba de completar es la que trajo el `lead_id`
    // (el adaptador la actualiza en sitio y puede no devolver el id).
    return {
      status: 200,
      json: conLeadId({ ok: true, redirect: questionsRedirect }, persistedId ?? row.lead_id),
    };
  }
  if (isLaheraImpl && row.step === 1) {
    if (!persistedId) return { status: 500, json: { ok: false, error: "missing_lead_id" } };
    await notifyLead(env, row, body.clinic, redirect, opts.fetchFn, smoke);
    return { status: 200, json: { ok: true, lead_id: persistedId } };
  }
  // Paso 2 de KP: el lead se guarda siempre, pero `user_lead` solo debe contar
  // cuando puede pagarlo. Quien no califica aterriza en una página de
  // agradecimiento que no incluye el píxel, así que Meta no recibe la señal.
  // La regla es de las dos sedes: la pregunta de financiación es la misma y el
  // criterio económico también.
  const esPaso2Kp = esPaso2ConCalificacion(
    body.clinic,
    row.slug ?? body.slug ?? "",
    row.step,
  );
  if ((esPaso2Kp || (isNavidad && row.step === 2)) && !calificaParaMeta(row)) {
    redirect = GRACIAS_SIN_CONVERSION;
  }
  if (isNavidad) {
    // Paso 2: devuelve el id de la fila que completó, aunque la petición no lo
    // trajera (el adaptador la resolvió por su cuenta).
    if (row.step === 2) {
      return { status: 200, json: conLeadId({ ok: true, redirect }, persistedId ?? row.lead_id) };
    }
    if (!persistedId) return { status: 500, json: { ok: false, error: "missing_lead_id" } };
    const questionsPath = "/navidad-preguntas";
    await notifyLead(env, row, body.clinic, questionsPath, opts.fetchFn, smoke);
    return { status: 200, json: { ok: true, lead_id: persistedId, redirect: questionsPath } };
  }
  const isPeques =
    body.clinic === "sanchez-arranz" &&
    body.edad === "6-o-menos" &&
    redirect === "/gracias-vuelta-peques";
  if (isPeques && persistedId) {
    const finalRedirect = `${redirect}?id=${encodeURIComponent(persistedId)}`;
    await notifyLead(env, row, body.clinic, finalRedirect, opts.fetchFn, smoke);
    return { status: 200, json: conLeadId({ ok: true, redirect: finalRedirect }, persistedId) };
  }
  // Un aviso por lead, no dos. El paso 2 de KP sólo completa la fila que ya
  // existe: la clínica recibió el contacto en el paso 1 y el asunto es el
  // mismo, así que el segundo email parece un duplicado.
  if (avisarPorLead(body.clinic, row.slug ?? body.slug ?? "", row.step)) {
    if (esReenvioReciente(body.clinic, row.slug ?? body.slug ?? "", row.telefono, row.nombre)) {
      // Segundo envío del mismo formulario en minutos: la fila se guarda (la
      // clínica la verá) pero no se repite el aviso.
    } else {
      await notifyLead(env, row, body.clinic, redirect, opts.fetchFn, smoke);
    }
  }
  // KP en dos pasos: el paso 1 guarda el contacto, avisa como siempre y
  // devuelve el ID de esa fila; el paso 2 lo reenvía para completarla. Vale
  // para cualquier sede con financiación, no sólo Moratalaz.
  const esPaso1Kp =
    sedeKpConFinanciacion(body.clinic, row.slug ?? body.slug ?? "") && (row.step ?? 1) === 1;
  if (esPaso1Kp) {
    const leadId = persistedId ?? row.lead_id ?? "";
    return { status: 200, json: leadId ? { ok: true, redirect, lead_id: leadId } : { ok: true, redirect } };
  }
  // Camino general de una landing: si la fila se guardó, su id viaja en la
  // respuesta. En el paso 2 de una sede de KP el adaptador completa la fila en
  // sitio y el id válido es el que trajo la petición: es la misma fila.
  const idDeLaFila = esPaso2Kp ? persistedId ?? row.lead_id : persistedId;
  return { status: 200, json: conLeadId({ ok: true, redirect }, idDeLaFila) };
}

/**
 * ¿Este paso manda el email de la clínica?
 *
 * Regla: un aviso por lead. El paso 2 de una sede con financiación sólo completa
 * la fila que el paso 1 ya avisó, y llegaba con el mismo asunto, así que la
 * clínica veía dos correos del mismo paciente.
 */
export function avisarPorLead(clinic: string, slug: string, step: number | undefined): boolean {
  return !esPaso2ConCalificacion(clinic, slug, step);
}

/**
 * Reenvíos seguidos del mismo formulario: un solo aviso.
 *
 * El paciente puede volver atrás o recargar y enviar dos veces (pasó de verdad:
 * dos altas separadas 67 segundos). En la hoja quedan dos filas y está bien —la
 * clínica las ve—; lo que no queremos es un segundo email con el mismo asunto,
 * que se lee como un duplicado y hace dudar del aviso.
 *
 * Esta memoria vive en el proceso y caduca: basta porque cada clínica corre en su
 * propio servicio y un reenvío real ocurre en segundos, no en horas.
 */
const REENVIO_MS = 10 * 60 * 1000;
const avisosRecientes = new Map<string, number>();

export function esReenvioReciente(
  clinic: string,
  slug: string,
  telefono: string | undefined,
  nombre: string | undefined,
  ahora: number = Date.now(),
): boolean {
  const crudo = String(telefono ?? "").replace(/\D/g, "");
  // `+34 600 111 222` y `600111222` son el mismo teléfono: sin esto, el reenvío
  // con prefijo pasaba por un paciente distinto y el aviso se duplicaba.
  const tel = crudo.length > 9 && crudo.startsWith("34") ? crudo.slice(2) : crudo;
  const nom = String(nombre ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (!tel || !nom) return false;
  for (const [clave, cuando] of avisosRecientes) {
    if (ahora - cuando > REENVIO_MS) avisosRecientes.delete(clave);
  }
  // La sede forma parte de la clave: las dos de KP son destinos distintos, y un
  // paciente que se apunta a una no debe silenciar el aviso de la otra.
  const clave = `${clinic}|${slug}|${tel}|${nom}`;
  const previo = avisosRecientes.get(clave);
  avisosRecientes.set(clave, ahora);
  return typeof previo === "number" && ahora - previo <= REENVIO_MS;
}

/** Sólo para tests: olvida los reenvíos vistos. */
export function olvidarReenvios(): void {
  avisosRecientes.clear();
}

/**
 * Avisos tras lead COMPLETADO (ok:true con redirect, post-persist).
 * - Email Brevo (si hay BREVO_API_KEY).
 * - Push Expo (si hay EXPO_PUSH_TOKENS con tokens válidos).
 * No cubre: spam, 4xx/5xx, ni paso 1 dentalara (sin redirect).
 * Las landings de sede de KP sí llegan aquí en su único paso (S20).
 * Ningún aviso rompe la captura: fallos = skip silencioso.
 */
async function notifyLead(
  env: Env,
  row: LeadRow,
  clinic: string,
  redirect: string,
  fetchFn?: typeof fetch,
  smoke = false,
): Promise<void> {
  // Corrida del smoke (`?test=1&smoke=1`): nada de Brevo y nada de push. No es
  // un fallo de aviso, así que NO se registra `lead_notify_failed`; queda una
  // línea informativa para que el silencio no parezca un aviso perdido.
  if (smoke) {
    console.warn(`lead_notify_skipped:smoke:${clinic}`);
    return;
  }
  // Corrida local o e2e (SHEETS_MOCK=1): mismo espíritu que en los adapters
  // ("stub local/de desarrollo, no toca el mundo exterior"). Sin esto, un dev
  // o un e2e con la BREVO_API_KEY real le manda correos de prueba al cliente:
  // pasó el 2026-10-22 con 9 avisos a info@clinicasanchezarranz.com.
  if (env.SHEETS_MOCK === "1") return;
  const fn = fetchFn ?? (typeof globalThis.fetch === "function" ? globalThis.fetch : undefined);
  if (!fn) return;
  // Email (ruta existente, intacta).
  try {
    const apiKey = env.BREVO_API_KEY;
    if (apiKey) {
      const from = DEFAULT_NOTIFY_FROM;
      // Destinatarios: lo declarado por la clínica + el env global (ver notify.ts).
      // Los leads de PRUEBA (test_in_prod) van SOLO a los buzones internos:
      // un test nunca debe llegarle al cliente.
      // Recruitment leads are hiring leads: the clinic mailbox is the patient
      // inbox, so they go internal-only too.
      const to =
        row.test || isRecruitmentSlug(row.slug)
          ? DEFAULT_NOTIFY_TO
          : resolveNotifyTo(clinic);
      // Paso 2 de Moratalaz = el mismo lead completando la financiación: la
      // fila se actualiza en la hoja y NO se manda un segundo aviso por el mismo
      // paciente (decisión del dueño). Otros flujos con paso 2 —reclutamiento—
      // sí avisan: ahí el segundo paso es un alta nueva, no una ampliación.
      const esFinanciacionMoratalaz =
        row.step === 2 && row.clinic === "kp-dental" && row.slug === "moratalaz";
      const sent = esFinanciacionMoratalaz
        ? { sent: true as const }
        : await sendLeadNotification({ fetchFn: fn, apiKey, from, to, row, clinic, redirect });
      if (!sent.sent) console.warn(`lead_notify_failed:${clinic}`);
    } else {
      // Sin clave no hay aviso: que quede en los logs de Pages, no en silencio.
      console.warn(`lead_notify_skipped_no_brevo_key:${clinic}`);
    }
  } catch (err) {
    // El email nunca rompe la captura del lead, pero sí deja rastro.
    console.warn(`lead_notify_error:${clinic}`, err);
  }
  // Push Expo MVP: fan-out a tokens de prueba vía env.
  // Sin EXPO_PUSH_TOKENS = skip silencioso (tests existentes intactos).
  try {
    const tokens = parsePushTokens(env.EXPO_PUSH_TOKENS);
    if (tokens.length === 0) return;
    await sendExpoPush({
      fetchFn: fn,
      tokens,
      title: pushTitleFor(row, clinic),
      body: pushBodyFor(row),
      data: { clinic, slug: row.slug ?? null, nombre: row.nombre, telefono: row.telefono, redirect },
      channelId: "leads",
    });
  } catch {
    // El push nunca rompe la captura del lead.
  }
}
