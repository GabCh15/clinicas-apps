/**
 * UN correo por corrida del smoke, con el resultado completo.
 *
 * Antes cada alta de prueba (`?test=1`) mandaba su propio aviso a los buzones
 * internos: una corrida de ~19 altas y dos corridas por despliegue (build y
 * producción) dejaban ~99 correos que nadie lee. Decisión del dueño
 * (2026-11-12): el aviso de un lead REAL sigue siendo uno por lead, y la
 * corrida de prueba se cuenta en un solo correo con el resumen.
 *
 * Qué manda: asunto `Smoke <verde|ROJO> — <n> landings · <commit corto>` y un
 * cuerpo de texto plano, legible en el móvil, con los rojos ARRIBA, los verdes
 * abajo, las variantes de cada landing, las filas de prueba escritas (id y
 * teléfono) y la pista de limpieza.
 *
 * A quién: SOLO a los buzones internos (`DEFAULT_NOTIFY_TO`). El buzón de la
 * clínica no recibe correos de prueba nunca.
 *
 * El correo NUNCA puede hacer fallar el smoke: sin `BREVO_API_KEY`, sin red o
 * con `--sin-correo`, la corrida sigue y lo dice por pantalla.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const ARCHIVO_ENV = new URL("../.env", import.meta.url);

export const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
export const RESULTADO_TIMEOUT_MS = 10_000;

/**
 * Mismos valores que `functions/api/_lib/notify.ts` (`DEFAULT_NOTIFY_TO` y
 * `DEFAULT_NOTIFY_FROM`): el resumen sale por el mismo Brevo y desde el mismo
 * remitente que los avisos de lead. Node no puede importar el `.ts`, así que el
 * valor vive aquí y `tests/smoke-resumen.test.ts` comprueba que no divergan.
 */
export const DEFAULT_NOTIFY_TO = "gabch15@hotmail.com,Seguimiento.leads@creativebrainly.com";
export const DEFAULT_NOTIFY_FROM = "lead@publiparadentistas.com";

/** La clave de Brevo: primero el entorno y, si no está, el `.env` del repo. */
export function leerApiKey(env = process.env, { archivoEnv = ARCHIVO_ENV } = {}) {
  const delEntorno = String(env.BREVO_API_KEY ?? "").trim();
  if (delEntorno) return delEntorno;
  try {
    const linea = readFileSync(archivoEnv, "utf8")
      .split(/\r?\n/)
      .find((fila) => fila.startsWith("BREVO_API_KEY="));
    if (!linea) return null;
    const valor = linea.slice("BREVO_API_KEY=".length).trim().replace(/^"|"$/g, "");
    return valor.length > 0 ? valor : null;
  } catch {
    // Sin `.env` no hay clave: la corrida sigue sin correo.
    return null;
  }
}

/** Commit corto de la corrida (`git rev-parse --short HEAD`), o `null`. */
export function commitCorto(raiz = process.cwd()) {
  const salida = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: raiz,
    encoding: "utf8",
  });
  const commit = String(salida.stdout ?? "").trim();
  return salida.status === 0 && commit.length > 0 ? commit : null;
}

/** Etiqueta de un resultado: `verde`, `rojo` o el mismo con `(opcional)`. */
function etiqueta(evaluacion) {
  const estado = evaluacion?.estado === "rojo" ? "rojo" : "verde";
  return evaluacion?.opcional ? `${estado} (opcional)` : estado;
}

/**
 * Agrupa los resultados evaluados por landing y pone delante las que tienen
 * algo en rojo. Una landing con una variante roja cuenta como roja: el correo
 * se lee de un vistazo, no hay que buscar el problema entre las verdes.
 */
export function agruparPorLanding(resultados) {
  const grupos = [];
  const porClave = new Map();
  for (const entrada of resultados ?? []) {
    const clave = entrada?.landing?.clave ?? "(sin clave)";
    let grupo = porClave.get(clave);
    if (!grupo) {
      grupo = { landing: entrada.landing, entradas: [], rojo: false };
      porClave.set(clave, grupo);
      grupos.push(grupo);
    }
    grupo.entradas.push(entrada);
    if (entrada?.evaluacion?.estado === "rojo") grupo.rojo = true;
  }
  const rojas = grupos.filter((grupo) => grupo.rojo);
  const verdes = grupos.filter((grupo) => !grupo.rojo);
  return [...rojas, ...verdes];
}

/** Las líneas de una landing: su camino feliz y, debajo, cada variante. */
function lineasDeGrupo(grupo) {
  const { landing, entradas } = grupo;
  const lineas = [];
  const feliz = entradas.find((entrada) => !entrada.variante);
  const variantes = entradas.filter((entrada) => entrada.variante);
  const estado = feliz ? etiqueta(feliz.evaluacion) : variantes.length > 0 ? etiqueta(variantes[0].evaluacion) : "sin resultado";
  lineas.push(`${landing.clave} · ${landing.clinica} ${landing.ruta} · ${estado}`);
  for (const causa of feliz?.evaluacion?.causas ?? []) lineas.push(`  · ${causa}`);
  for (const entrada of variantes) {
    lineas.push(`  · variante «${entrada.variante.nombre}» · ${etiqueta(entrada.evaluacion)}`);
    for (const causa of entrada.evaluacion?.causas ?? []) lineas.push(`    · ${causa}`);
  }
  return lineas;
}

/** Las filas de prueba que escribió la corrida, con id y teléfono. */
function lineasDeFilas(resultados) {
  const lineas = [];
  for (const { landing, variante, leadId, telefono, hoja } of resultados ?? []) {
    if (!leadId && !telefono) continue;
    const donde = variante ? `${landing.clave} · variante «${variante.nombre}»` : landing.clave;
    const enLaHoja = hoja?.estado === "encontrada";
    const partes = [donde];
    partes.push(`lead_id ${leadId ?? "(sin id)"}`);
    partes.push(`teléfono ${telefono ?? "(sin teléfono)"}`);
    if (!enLaHoja) partes.push(`no verificada en la hoja (${hoja?.motivo ?? "sin credenciales"})`);
    lineas.push(partes.join(" · "));
  }
  return lineas;
}

/**
 * Asunto y cuerpo del resumen.
 *
 * `veredicto` es el de la corrida entera (`verde` / `ROJO`, de `codigoSalida`);
 * `commit` el hash corto, si se pudo leer.
 */
export function construirResumen({ resultados = [], veredicto = "verde", commit = null } = {}) {
  const grupos = agruparPorLanding(resultados);
  const landings = grupos.length;
  const rojas = grupos.filter((grupo) => grupo.rojo);
  const verdes = grupos.filter((grupo) => !grupo.rojo);
  const obligatorias = (resultados ?? []).filter((entrada) => !entrada?.landing?.opcional).length;
  const estado = veredicto === "ROJO" ? "ROJO" : "verde";
  const asunto = `Smoke ${estado} — ${landings} landings · ${commit ?? "sin-commit"}`;

  const lineas = [];
  lineas.push(asunto);
  lineas.push(
    `${rojas.length} en rojo · ${verdes.length} en verde${obligatorias > 0 ? ` · ${obligatorias} obligatoria(s)` : ""}`,
  );
  if (rojas.length > 0) {
    // Lo que está mal, en las primeras líneas: el correo se lee en el móvil.
    lineas.push("");
    lineas.push(`ROJO (${rojas.length})`);
    lineas.push("──────────");
    for (const grupo of rojas) lineas.push(...lineasDeGrupo(grupo));
  }
  lineas.push("");
  lineas.push(`VERDE (${verdes.length})`);
  lineas.push("───────────");
  if (verdes.length === 0) lineas.push("(ninguna)");
  for (const grupo of verdes) lineas.push(...lineasDeGrupo(grupo));

  const filas = lineasDeFilas(resultados);
  lineas.push("");
  lineas.push(`FILAS DE PRUEBA ESCRITAS (${filas.length})`);
  lineas.push("────────────────────────────");
  if (filas.length === 0) lineas.push("(ninguna: esta corrida no llegó a escribir fila)");
  for (const fila of filas) lineas.push(fila);
  lineas.push("");
  lineas.push("Limpieza: npm run smoke:limpiar (o: npm run smoke:limpiar -- --telefono=<teléfono>)");
  lineas.push("Correo de resumen del smoke: los avisos de un lead real siguen llegando uno por lead.");

  return { asunto, texto: lineas.join("\n"), landings, rojas: rojas.length, verdes: verdes.length };
}

/** Destinos internos, uno por entrada: el buzón de la clínica nunca recibe. */
function destinatarios(to) {
  return String(to ?? DEFAULT_NOTIFY_TO)
    .split(",")
    .map((email) => email.trim())
    .filter((email) => email.length > 0);
}

/**
 * Envía el resumen por el Brevo del proyecto. Nunca lanza: devuelve
 * `{ enviado, motivo }` y el llamador decide qué decir por pantalla.
 */
export async function enviarResumenCorrida({
  resultados = [],
  veredicto = "verde",
  commit = null,
  fetchFn,
  env = process.env,
  archivoEnv = ARCHIVO_ENV,
  to = DEFAULT_NOTIFY_TO,
  from = DEFAULT_NOTIFY_FROM,
  timeoutMs = RESULTADO_TIMEOUT_MS,
  textoExtra = "",
} = {}) {
  const apiKey = leerApiKey(env, { archivoEnv });
  if (!apiKey) return { enviado: false, motivo: "sin BREVO_API_KEY" };
  const fn = fetchFn ?? (typeof globalThis.fetch === "function" ? globalThis.fetch : undefined);
  if (!fn) return { enviado: false, motivo: "sin fetch" };

  const { asunto, texto } = construirResumen({ resultados, veredicto, commit });
  const cuerpoTexto = textoExtra ? `${texto}\n\n${textoExtra}` : texto;
  const destinos = destinatarios(to);
  if (destinos.length === 0) return { enviado: false, motivo: "sin destinatarios" };

  const cuerpo = JSON.stringify({
    sender: { email: from },
    to: destinos.map((email) => ({ email })),
    subject: asunto,
    textContent: cuerpoTexto,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fn(BREVO_ENDPOINT, {
      method: "POST",
      // Brevo autentica con `api-key`, no con Bearer.
      headers: { "api-key": apiKey, "Content-Type": "application/json" },
      body: cuerpo,
      signal: controller.signal,
    });
    if (res?.status !== 201) return { enviado: false, motivo: `Brevo respondió ${res?.status ?? "(sin respuesta)"}` };
    return { enviado: true, asunto };
  } catch (error) {
    return { enviado: false, motivo: String(error?.message ?? error) };
  } finally {
    clearTimeout(timer);
  }
}
