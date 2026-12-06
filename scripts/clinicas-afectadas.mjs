#!/usr/bin/env node
/**
 * Qué clínicas hay que desplegar para un push dado.
 *
 * Lee la lista de archivos cambiados (`git diff --name-only <base>...HEAD`), por
 * stdin o por argv, y escribe en stdout las clínicas afectadas —una por línea—
 * o una de las dos respuestas globales:
 *
 *   ALL    desplegar las nueve
 *   NONE   no desplegar ninguna (el push no cambia el sitio)
 *
 * La regla de oro es asimétrica: desplegar una clínica de más cuesta unos
 * segundos; desplegar de menos deja un sitio sirviendo el build viejo, y eso no
 * se ve en ningún log. Por eso, ante **cualquier** duda —un archivo que no
 * sabemos atribuir, una página que mapea a cero o a más de una clínica, el mapa
 * de slugs ilegible— la respuesta es `ALL`.
 *
 * Sólo hay dos rutas atribuibles a una clínica:
 *
 *   src/clinics/<clínica>/**   -> esa clínica
 *   src/pages/<archivo>.astro  -> la clínica que sirve ese slug
 *
 * Todo lo demás lo comparten las nueve (`src/layouts/**`, `src/components/**`,
 * `src/pages/api/**`, `functions/**`, `package*.json`, `astro.config.mjs`…) y
 * significa `ALL`. Lo que no cambia el sitio (`tests/**`, `docs/**`,
 * `.github/**`, `.tmp/**`, `scripts/**` y cualquier `*.md`) se ignora: si el push **sólo**
 * trae eso, la respuesta es `NONE`.
 *
 * El slug se resuelve con las fuentes reales del repo, no con una copia:
 *
 *   - `SLUGS_BY_CLINIC` de `src/config/clinic.ts` (la allowlist que decide qué
 *     slug responde cada clínica);
 *   - el registro de landings de `src/landings/registry.ts`;
 *   - la convención de nombres de `src/pages`: `<slug>.astro` para la página de
 *     un slug y `<slug>-<variante>.astro` / `<variante>-<slug>.astro` para una
 *     página dedicada de ese slug (`moratalaz-financiacion.astro`). En ese
 *     último caso el nombre no basta: la página tiene que nombrar a la clínica
 *     en su gate (`if (clinic !== "<clínica>")`), que es la convención del repo.
 *
 * Las clínicas tampoco se duplican acá: se leen de `CLINICS=(…)` en
 * `scripts/deploy-vps.sh`, la lista que el despliegue usa de verdad. Si esa
 * lista no se puede leer, la respuesta es `ALL` (nunca un subconjunto).
 *
 * Uso:
 *   git diff --name-only HEAD~1 HEAD | node scripts/clinicas-afectadas.mjs
 *   node scripts/clinicas-afectadas.mjs src/clinics/goi/implantes.astro
 *
 * Sale siempre con código 0: un fallo de lectura se convierte en `ALL` y un
 * aviso por stderr, porque un script roto no puede dejar el sitio sin desplegar
 * en silencio. El diagnóstico va por stderr; stdout es sólo la respuesta.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEPLOY_SCRIPT = "scripts/deploy-vps.sh";
const CLINIC_CONFIG = "src/config/clinic.ts";
const LANDINGS = "src/landings/registry.ts";

/** Rutas que no cambian lo que sirve ninguna clínica. */
const IGNORABLES = [/^(?:tests|docs|smoke|\.github|\.tmp|scripts)\//, /\.md$/i];

function warn(mensaje) {
  process.stderr.write(`clinicas-afectadas: ${mensaje}\n`);
}

function readText(rel) {
  try {
    return readFileSync(join(ROOT, rel), "utf8");
  } catch {
    return null;
  }
}

/**
 * Quita los comentarios del fuente respetando las comillas: los textos de este
 * repo llevan `//` dentro de cadenas (`"https://…"`), así que un `sed` de
 * comentarios rompería el parseo. Los comentarios se van antes de trocear por
 * comas porque una coma dentro de un comentario no separa entradas.
 */
function quitarComentarios(texto) {
  let salida = "";
  let i = 0;
  let comilla = null;
  while (i < texto.length) {
    const ch = texto[i];
    if (comilla) {
      salida += ch;
      if (ch === "\\") {
        salida += texto[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (ch === comilla) comilla = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      comilla = ch;
      salida += ch;
      i++;
      continue;
    }
    if (ch === "/" && texto[i + 1] === "/") {
      while (i < texto.length && texto[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && texto[i + 1] === "*") {
      i += 2;
      while (i < texto.length && !(texto[i] === "*" && texto[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    salida += ch;
    i++;
  }
  return salida;
}

/** Trocea por comas de primer nivel: respeta los `[]`, `{}` y `()` anidados. */
function splitTopLevel(texto) {
  const partes = [];
  let profundidad = 0;
  let actual = "";
  for (const ch of texto) {
    if (ch === "[" || ch === "{" || ch === "(") profundidad++;
    else if (ch === "]" || ch === "}" || ch === ")") profundidad--;
    if (ch === "," && profundidad === 0) {
      partes.push(actual);
      actual = "";
      continue;
    }
    actual += ch;
  }
  partes.push(actual);
  return partes.map((p) => p.trim()).filter((p) => p !== "");
}

/** Contenido entre el primer `abre` desde `desde` y su cierre equilibrado. */
function blockAfter(texto, desde, abre, cierra) {
  if (desde < 0) return null;
  const inicio = texto.indexOf(abre, desde);
  if (inicio === -1) return null;
  let profundidad = 0;
  for (let i = inicio; i < texto.length; i++) {
    if (texto[i] === abre) profundidad++;
    else if (texto[i] === cierra) {
      profundidad--;
      if (profundidad === 0) return texto.slice(inicio + 1, i);
    }
  }
  return null;
}

/** `const NOMBRE = ["a", "b"] as const;` -> NOMBRE -> cuerpo del array. */
function parseConstArrays(texto) {
  const consts = new Map();
  const re = /const\s+([A-Za-z_$][\w$]*)\s*=\s*\[([\s\S]*?)\]\s*as\s+const\s*;/g;
  let m;
  while ((m = re.exec(texto))) consts.set(m[1], m[2]);
  return consts;
}

/**
 * Slugs de un literal de array TS. Devuelve `null` en cuanto encuentra algo que
 * no sabe leer: quien llama tiene que tratarlo como duda, nunca como «vacío».
 */
function literales(cuerpo, consts) {
  const salida = [];
  for (const bruto of splitTopLevel(cuerpo)) {
    const token = bruto.trim();
    if (token === "") continue;
    const literal = /^["'`](.*)["'`]$/s.exec(token);
    if (literal) {
      salida.push(literal[1]);
      continue;
    }
    const spread = /^\.\.\.\s*([A-Za-z_$][\w$]*)$/.exec(token);
    if (spread && consts.has(spread[1])) {
      const dentro = literales(consts.get(spread[1]), consts);
      if (dentro === null) return null;
      salida.push(...dentro);
      continue;
    }
    return null;
  }
  return salida;
}

/** `SLUGS_BY_CLINIC` -> Map(clínica -> slugs). `null` si no se puede leer entero. */
function parseSlugsByClinic(texto) {
  const cabecera = /SLUGS_BY_CLINIC\b[^=]*=\s*\{/.exec(texto);
  if (!cabecera) return null;
  const cuerpo = blockAfter(texto, cabecera.index + cabecera[0].length - 1, "{", "}");
  if (cuerpo === null) return null;
  const consts = parseConstArrays(texto);
  const mapa = new Map();
  for (const bruto of splitTopLevel(cuerpo)) {
    const entrada = bruto.trim();
    if (entrada === "") continue;
    const m = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$-]*))\s*:\s*\[([\s\S]*)\]$/.exec(entrada);
    if (!m) return null;
    const slugs = literales(m[4], consts);
    if (slugs === null) return null;
    mapa.set(m[1] ?? m[2] ?? m[3], slugs);
  }
  return mapa.size ? mapa : null;
}

/** Registro de landings -> Map(slug -> clínica). Un fallo no invalida el resto. */
function parseLandings(texto) {
  const mapa = new Map();
  const cabecera = /export\s+const\s+LANDINGS\b[^=]*=\s*\[/.exec(texto);
  if (!cabecera) return mapa;
  const cuerpo = blockAfter(texto, cabecera.index + cabecera[0].length - 1, "[", "]");
  if (cuerpo === null) return mapa;
  for (const bruto of splitTopLevel(cuerpo)) {
    const entrada = bruto;
    const slug = /(?:^|[,{\s])slug:\s*["']([^"']+)["']/.exec(entrada)?.[1];
    const clinic = /(?:^|[,{\s])clinic:\s*["']([^"']+)["']/.exec(entrada)?.[1];
    if (slug && clinic) mapa.set(slug, clinic);
  }
  return mapa;
}

/** `CLINICS=(goi …)` de `scripts/deploy-vps.sh`. `null` si no está o está vacía. */
function parseClinics(texto) {
  if (!texto) return null;
  const m = /^[ \t]*CLINICS=\(([^)]*)\)/m.exec(texto);
  if (!m) return null;
  const slugs = m[1].split(/\s+/).filter(Boolean);
  return slugs.length ? slugs : null;
}

/**
 * Contexto: la lista de clínicas desplegables y el mapa slug -> clínicas.
 * `porSlug` es `null` cuando `SLUGS_BY_CLINIC` no se pudo leer entero: en ese
 * caso ninguna página se puede atribuir y todo lo que toque `src/pages` es `ALL`.
 */
function contexto() {
  const clinics = parseClinics(readText(DEPLOY_SCRIPT));
  const clinicSource = readText(CLINIC_CONFIG);
  const landingSource = readText(LANDINGS);
  const slugs = clinicSource === null ? null : parseSlugsByClinic(quitarComentarios(clinicSource));
  const landings = landingSource === null ? new Map() : parseLandings(quitarComentarios(landingSource));
  let porSlug = null;
  if (slugs) {
    porSlug = new Map();
    for (const [clinica, lista] of slugs) {
      for (const slug of lista) {
        if (!porSlug.has(slug)) porSlug.set(slug, new Set());
        porSlug.get(slug).add(clinica);
      }
    }
  }
  return { clinics, slugs, landings, porSlug };
}

function ignorable(archivo) {
  return IGNORABLES.some((re) => re.test(archivo));
}

/**
 * Convención de nombres: clínicas de aquellos slugs conocidos que aparecen como
 * segmento completo del nombre del archivo (`<slug>-algo` / `algo-<slug>` /
 * `algo-<slug>-algo`). El nombre exacto no cuenta: ya lo resuelve el mapa.
 */
function porConvencionDeNombre(nombre, porSlug) {
  const aciertos = new Set();
  for (const [slug, clinicas] of porSlug) {
    if (slug === nombre) continue;
    const segmento =
      nombre.startsWith(`${slug}-`) ||
      nombre.endsWith(`-${slug}`) ||
      nombre.includes(`-${slug}-`);
    if (!segmento) continue;
    for (const clinica of clinicas) aciertos.add(clinica);
  }
  return aciertos;
}

/**
 * La página nombra a esa clínica en su gate (`"<clínica>"`), que es cómo el repo
 * marca «esta página sólo existe en esta clínica». Sin fichero legible o sin
 * mención, no hay atribución: duda.
 */
function paginaGateadaA(archivo, clinica) {
  const texto = readText(archivo);
  if (texto === null) return false;
  return new RegExp(`["'\`]${clinica.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`).test(texto);
}

/**
 * Clínicas que sirven `src/pages/<archivo>.astro`. `[]` significa duda → `ALL`.
 * El nombre exacto del slug manda (es la allowlist); la convención de nombres
 * sólo entra cuando el slug no está en ningún mapa.
 */
function clinicasDePagina(archivo, ctx) {
  const nombre = archivo.slice("src/pages/".length, -".astro".length);
  if (!ctx.porSlug) return [];
  const exactas = new Set(ctx.porSlug.get(nombre) ?? []);
  const landing = ctx.landings.get(nombre);
  if (landing) exactas.add(landing);
  const desplegables = [...exactas].filter((c) => ctx.clinics.includes(c));
  if (desplegables.length) return desplegables;

  const porNombre = [...porConvencionDeNombre(nombre, ctx.porSlug)].filter((c) =>
    ctx.clinics.includes(c),
  );
  if (porNombre.length !== 1) return porNombre;
  return paginaGateadaA(archivo, porNombre[0]) ? porNombre : [];
}

/**
 * Decisión para una lista de archivos cambiados.
 * `valor` es `"ALL"`, `"NONE"` o un array de slugs en el orden de `CLINICS`.
 */
function decidir(archivos, ctx) {
  if (!ctx.clinics) {
    return { valor: "ALL", motivo: `no se pudo leer CLINICS=(…) de ${DEPLOY_SCRIPT}` };
  }
  const lista = archivos.map((a) => a.trim()).filter(Boolean);
  if (lista.length === 0) {
    return { valor: "ALL", motivo: "no llegó ningún archivo cambiado" };
  }

  const clinicas = new Set();
  let atribuibles = 0;
  let compartidos = 0;

  for (const bruto of lista) {
    const archivo = bruto.replace(/^\.\//, "").replace(/\\/g, "/");
    if (ignorable(archivo)) continue;

    const bajoClinica = /^src\/clinics\/([^/]+)\//.exec(archivo);
    if (bajoClinica) {
      const clinica = bajoClinica[1];
      if (!ctx.clinics.includes(clinica)) {
        return {
          valor: "ALL",
          motivo: `${archivo} está bajo src/clinics/${clinica}, que no es una clínica desplegada`,
        };
      }
      clinicas.add(clinica);
      atribuibles++;
      continue;
    }

    if (/^src\/pages\/[^/]+\.astro$/.test(archivo)) {
      const resueltas = clinicasDePagina(archivo, ctx);
      if (resueltas.length !== 1) {
        return {
          valor: "ALL",
          motivo:
            resueltas.length === 0
              ? `${archivo} no se puede atribuir a una sola clínica`
              : `${archivo} lo sirven ${resueltas.join(", ")}`,
        };
      }
      clinicas.add(resueltas[0]);
      atribuibles++;
      continue;
    }

    compartidos++;
  }

  if (compartidos > 0) {
    return { valor: "ALL", motivo: `${compartidos} archivo(s) compartidos por las nueve clínicas` };
  }
  if (atribuibles === 0) {
    return { valor: "NONE", motivo: "el push sólo toca tests, docs, workflows o scripts" };
  }
  const ordenadas = ctx.clinics.filter((c) => clinicas.has(c));
  return { valor: ordenadas, motivo: null };
}

function usage() {
  process.stdout.write(
    [
      "Uso: node scripts/clinicas-afectadas.mjs [archivos…]",
      "",
      "Sin argumentos lee la lista de archivos cambiados por stdin",
      "(una ruta por línea). Escribe en stdout las clínicas afectadas, una por",
      "línea, o ALL (las nueve) / NONE (ninguna). El diagnóstico va por stderr.",
      "",
    ].join("\n"),
  );
}

function leerStdin() {
  try {
    return readFileSync(0, "utf8").split("\n");
  } catch {
    return [];
  }
}

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  usage();
  process.exit(0);
}

const archivos = argv.length ? argv : leerStdin();
const ctx = contexto();
const { valor, motivo } = decidir(archivos, ctx);

if (valor === "ALL" || valor === "NONE") {
  process.stdout.write(`${valor}\n`);
  warn(motivo ?? valor);
} else {
  process.stdout.write(`${valor.join("\n")}\n`);
  warn(`${valor.length} clínica(s) afectada(s): ${valor.join(", ")}`);
}
