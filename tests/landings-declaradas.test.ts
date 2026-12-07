import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { LANDINGS } from "../smoke/landings.config.mjs";

/**
 * Respaldo de EXISTENCIA: una landing que existe y nadie declaró se pone roja
 * aunque nadie haya cambiado nada.
 *
 * `tests/smoke-cobertura.test.ts` vigila las landings de las campañas ACTIVAS
 * de Meta: mira lo que ya está declarado y comprueba que esté completo. El
 * agujero que queda es el de antes de la campaña: una ruta nueva en
 * `src/pages` —o una pieza de landing nueva en `src/clinics`— que nadie mete
 * en `smoke/landings.config.mjs` porque todavía no tiene campaña. Eso no lo ve
 * ninguna otra suite, así que tiene que verlo ésta.
 *
 * CÓMO SE DESCUBRE (no hay heurística de "parece una landing"):
 *
 *   - Candidatas a ruta: TODOS los `src/pages/*.astro` de primer nivel (nunca
 *     `src/pages/api/`). un archivo = una ruta pública.
 *   - Candidatas a pieza: TODOS los `src/clinics/<clínica>/*.astro`, menos
 *     `_template` (es andamiaje: se copia y se rellena).
 *
 * Cada candidata cae en EXACTAMENTE uno de estos dos sitios:
 *
 *   1. la `ruta` de una entrada de `LANDINGS` en `smoke/landings.config.mjs`;
 *   2. `RUTAS_FUERA` / `PIEZAS_FUERA`, aquí abajo, con `razonExclusion`
 *      escrita y —esto es lo importante— VERIFICABLE: cada tipo de exclusión
 *      tiene una prueba que comprueba que la página es de verdad lo que su
 *      razón dice (una página de gracias no monta formulario, una retirada
 *      devuelve 404, un paso del embudo lo recorre el smoke como `espera`, una
 *      landing sin campaña sí tiene formulario...).
 *
 * No se deriva nada del nombre en tiempo de ejecución: si mañana aparece
 * `/promo-navidad.astro`, no "se parece" a una página de gracias y por tanto
 * es candidata; se pone roja hasta que alguien escriba si es landing (y la
 * declare) o por qué no lo es (la excluya con su razón). Esa lista cerrada es
 * el punto: una ruta nueva no puede colarse por no parecerse a nada.
 *
 * Las dos landings retiradas que viven en `old/` no entran: aquí sólo se
 * recorren `src/pages` y `src/clinics`.
 */
const RAIZ = process.cwd();
const PAGINAS = "src/pages";
const CLINICAS = "src/clinics";

/**
 * Marcas de «esta página monta un formulario de lead». Es el MISMO criterio
 * que `tests/smoke-cobertura.test.ts` (no se inventa otro): sirve para
 * verificar que una ruta excluida como «no es landing» de verdad no capta, y
 * que una excluida como «landing sin campaña» sí capta. Nunca para decidir la
 * lista: la lista es explícita.
 */
const MARCAS_FORMULARIO = [
  /import\s+[^;]*from\s+"[^"]*components\/FormLead[^"]*"/,
  /action="\/api\/lead"/,
  /fetch\("\/api\/lead"/,
];

type TipoDeRuta =
  | "raiz"
  | "comodin"
  | "gracias"
  | "legal"
  | "404"
  | "paso"
  | "panel"
  | "landing-sin-smoke";

/**
 * Rutas de `src/pages` que NO son una landing de entrada, con la razón escrita
 * y el tipo que la hace verificable. La lista es cerrada a propósito: una ruta
 * que no esté aquí y no esté declarada en `landings.config.mjs` es roja.
 */
export const RUTAS_FUERA: Array<{ ruta: string; tipo: TipoDeRuta; razonExclusion: string }> = [
  {
    ruta: "/",
    tipo: "raiz",
    razonExclusion:
      "Raíz de la clínica: perfil con identidad, NAP y enlace a /privacidad, sin formulario de lead y sin campaña que apunte aquí.",
  },
  {
    ruta: "/[slug]",
    tipo: "comodin",
    razonExclusion:
      "Ruta comodín: con la allowlist cerrada de src/config/clinic.ts sólo responde 404, así que no hay landing que recorrer.",
  },
  {
    ruta: "/gracias",
    tipo: "gracias",
    razonExclusion:
      "Página de gracias: la alcanza el alta como destino (espera) del smoke; no tiene formulario ni es una landing de entrada.",
  },
  {
    ruta: "/gracias-2",
    tipo: "gracias",
    razonExclusion:
      "Gracias de KP para el contacto guardado antes de abandonar el segundo paso; no capta, la recorre el smoke como espera.",
  },
  {
    ruta: "/gracias-cordoba",
    tipo: "gracias",
    razonExclusion:
      "Gracias de Trinidad para el cuestionario que no convierte; es destino del smoke y no tiene formulario de lead.",
  },
  {
    ruta: "/gracias-financiacion",
    tipo: "gracias",
    razonExclusion:
      "Gracias sin píxel del lead que no califica para Meta; la alcanza el smoke como espera y no capta datos.",
  },
  {
    ruta: "/gracias-peques",
    tipo: "gracias",
    razonExclusion:
      "Gracias informativa de /peques para menores de 8 años, de una campaña cerrada; no tiene formulario de lead.",
  },
  {
    ruta: "/gracias-trinidad-fonolla",
    tipo: "gracias",
    razonExclusion:
      "Página de gracias mínima de Trinidad que sólo dispara el píxel para observarlo; no tiene formulario de lead.",
  },
  {
    ruta: "/privacidad",
    tipo: "legal",
    razonExclusion:
      "Página legal pública (Meta exige una política de privacidad accesible en todo despliegue); no capta datos.",
  },
  {
    ruta: "/implantes",
    tipo: "404",
    razonExclusion:
      "Ruta retirada a propósito: devuelve 404 para que no queden dos URLs sirviendo la landing de implantes (/impl).",
  },
  {
    ruta: "/jornada-implantes-octubre",
    tipo: "404",
    razonExclusion:
      "Ruta retirada a propósito desde 2026-11-19: devuelve 404 sin redirección porque la jornada vive en /jornada-impl-octubre.",
  },
  {
    ruta: "/vecino",
    tipo: "404",
    razonExclusion:
      "Ruta retirada a propósito: la Navidad de GOI se movió a /navidad y /vecino devuelve 404 sin redirección.",
  },
  {
    ruta: "/preguntas",
    tipo: "paso",
    razonExclusion:
      "Cuestionario de segundo paso de Lahera y Trinidad: se entra con el ?lead_id= de un alta previa, no es una landing de entrada.",
  },
  {
    ruta: "/navidad-preguntas",
    tipo: "paso",
    razonExclusion:
      "Cuestionario de segundo paso de la Navidad de barbara-lizaur: se entra desde /navidad con el contacto ya guardado.",
  },
  {
    ruta: "/moratalaz-financiacion",
    tipo: "paso",
    razonExclusion:
      "Paso 2 de financiación de KP Moratalaz: completa la fila del alta por lead_id; el smoke la recorre como continuacion.",
  },
  {
    ruta: "/av-asturias-financiacion",
    tipo: "paso",
    razonExclusion:
      "Paso 2 de financiación de KP Av. de Asturias: completa la fila del alta por lead_id; el smoke la recorre como continuacion.",
  },
  {
    ruta: "/blind",
    tipo: "panel",
    razonExclusion:
      "Catálogo de persianas de barbara-lizaur (maqueta fuera del flujo clínico): no tiene formulario de lead ni campaña.",
  },
  {
    ruta: "/alineadores",
    tipo: "landing-sin-smoke",
    razonExclusion:
      "Landing de GOI que reutiliza el diseño de /estetica con otro slug; hoy no tiene campaña viva, así que no está en landings.config.mjs.",
  },
  {
    ruta: "/carmona",
    tipo: "landing-sin-smoke",
    razonExclusion:
      "Landing de fades con formulario y preguntas de financiación; fades no tiene campaña viva en el smoke, así que no está declarada.",
  },
  {
    ruta: "/jornada-impl-octubre",
    tipo: "landing-sin-smoke",
    razonExclusion:
      "Landing de la jornada puntual de octubre de doctor-touron, ya pasada; su lead no es el flujo continuo del smoke.",
  },
  {
    ruta: "/peques",
    tipo: "landing-sin-smoke",
    razonExclusion:
      "Landing de GOI para la vuelta al cole de los peques; la campaña está cerrada y su gracias (/gracias-peques) no convierte.",
  },
  {
    ruta: "/profesion",
    tipo: "landing-sin-smoke",
    razonExclusion:
      "Captación de profesionales (dentistas) de KP, no de pacientes; no tiene campaña de pacientes ni entrada en el smoke.",
  },
  {
    ruta: "/profesiones-moratalaz",
    tipo: "landing-sin-smoke",
    razonExclusion:
      "Igual que /profesion: capta profesionales de KP Moratalaz, no pacientes; sin campaña de pacientes, no está declarada.",
  },
];

/**
 * Piezas de `src/clinics` que ninguna página monta y que se dejan fuera a
 * propósito, con su razón. Una pieza huérfana y no listada es roja.
 */
export const PIEZAS_FUERA: Array<{ archivo: string; razonExclusion: string }> = [
  {
    archivo: "src/clinics/barbara-lizaur/vuelta-cole.astro",
    razonExclusion:
      "Pieza de la campaña de vuelta al cole de barbara-lizaur: ninguna página la monta desde que la campaña viva es la de Trinidad (/sonrisa).",
  },
  {
    archivo: "src/clinics/doctor-touron/vuelta-cole.astro",
    razonExclusion:
      "Pieza de la campaña de vuelta al cole de doctor-touron: ninguna página la monta; la campaña viva de vuelta al cole es la de Trinidad (/sonrisa).",
  },
  {
    archivo: "src/clinics/fades/vuelta-cole.astro",
    razonExclusion:
      "Pieza de la campaña de vuelta al cole de fades: ninguna página la monta; fades no tiene campaña de vuelta al cole viva hoy.",
  },
];

function leer(relativo: string): string {
  return readFileSync(join(RAIZ, relativo), "utf8");
}

function existe(relativo: string): boolean {
  try {
    leer(relativo);
    return true;
  } catch {
    return false;
  }
}

function sinConsulta(ruta: string): string {
  const limpia = String(ruta).split("?")[0];
  return limpia.length > 1 ? limpia.replace(/\/+$/, "") : limpia;
}

function rutaDePagina(archivo: string): string {
  const nombre = archivo.replace(/\.astro$/, "");
  return nombre === "index" ? "/" : `/${nombre}`;
}

/** Rutas públicas reales: un `.astro` de primer nivel de `src/pages` = una ruta. */
function rutasDePagina(): Array<{ ruta: string; archivo: string }> {
  return readdirSync(join(RAIZ, PAGINAS), { withFileTypes: true })
    .filter((entrada) => entrada.isFile() && entrada.name.endsWith(".astro"))
    .map((entrada) => ({ ruta: rutaDePagina(entrada.name), archivo: `${PAGINAS}/${entrada.name}` }))
    .sort((a, b) => a.ruta.localeCompare(b.ruta));
}

/** Piezas de landing de `src/clinics`, menos `_template` (andamiaje a propósito). */
function piezasDeClinica(): string[] {
  const piezas: string[] = [];
  for (const entrada of readdirSync(join(RAIZ, CLINICAS), { withFileTypes: true })) {
    if (!entrada.isDirectory() || entrada.name === "_template") continue;
    for (const archivo of readdirSync(join(RAIZ, CLINICAS, entrada.name))) {
      if (archivo.endsWith(".astro")) piezas.push(`${CLINICAS}/${entrada.name}/${archivo}`);
    }
  }
  return piezas.sort();
}

/**
 * Piezas de `src/clinics` que monta una página, siguiendo los imports de
 * parciales en parciales (Trinidad: /sonrisa → vuelta-cole → VueltaColeDrawer
 * → VueltaColeForm). Una pieza que no se alcanza desde ninguna página no es
 * una landing: es una ruta olvidada.
 */
function piezasQueMonta(archivoDePagina: string): Set<string> {
  const vistas = new Set<string>();
  const cola = [archivoDePagina];
  while (cola.length > 0) {
    const actual = cola.pop()!;
    for (const coincidencia of leer(actual).matchAll(/from\s+"(\.[^"]+\.astro)"/g)) {
      const destino = relative(RAIZ, resolve(RAIZ, dirname(actual), coincidencia[1])).replace(/\\/g, "/");
      if (!destino.startsWith(`${CLINICAS}/`)) continue;
      if (vistas.has(destino)) continue;
      vistas.add(destino);
      cola.push(destino);
    }
  }
  return vistas;
}

/** ¿La página (o la pieza de clínica que monta) tiene formulario de lead? */
function montaFormularioDeLead(archivo: string): boolean {
  return [archivo, ...piezasQueMonta(archivo)].some((fuente) =>
    MARCAS_FORMULARIO.some((marca) => marca.test(leer(fuente))),
  );
}

function rutasDeclaradas(): Set<string> {
  return new Set((LANDINGS as any[]).map((landing) => sinConsulta(landing.ruta)));
}

/** Rutas que el smoke abre: la landing y cada destino esperado de sus pasos. */
function destinosDelSmoke(): Set<string> {
  const destinos = new Set<string>();
  for (const landing of LANDINGS as any[]) {
    const esperas: unknown[] = [landing.espera, landing.continuacion?.espera];
    for (const variante of landing.variantes ?? []) {
      esperas.push(variante.espera);
      for (const paso of variante.pasos ?? []) esperas.push(paso.espera, paso.ruta);
    }
    for (const espera of esperas) {
      if (typeof espera === "string" && espera.startsWith("/")) destinos.add(sinConsulta(espera));
    }
  }
  return destinos;
}

/** El mensaje del rojo dice qué hacer: declararla o excluirla con razón. */
export function mensajeDeRutaNoDeclarada(ruta: string): string {
  return `la ruta ${ruta} existe y no está declarada en smoke/landings.config.mjs; o la declaras (LANDINGS) o la excluyes en RUTAS_FUERA con su razónExclusion`;
}

/**
 * Núcleo de la comprobación, puro: qué rutas no están ni declaradas ni
 * excluidas. Se exporta para poder simular una ruta nueva sin crear archivos.
 */
export function rutasSinDeclarar(
  rutas: string[],
  declaradas: Set<string>,
  excluidas: Set<string>,
): string[] {
  return rutas.filter((ruta) => !declaradas.has(ruta) && !excluidas.has(ruta)).sort();
}

describe("landings declaradas · ninguna ruta de landing se queda sin declarar", () => {
  const paginas = rutasDePagina();
  const declaradas = rutasDeclaradas();
  const destinos = destinosDelSmoke();
  const excluidas = new Set(RUTAS_FUERA.map((entrada) => entrada.ruta));

  it("encuentra las rutas reales del repo (si no, el criterio no mira nada)", () => {
    const rutas = paginas.map((pagina) => pagina.ruta);
    for (const ruta of ["/", "/[slug]", "/impl", "/moratalaz", "/gracias", "/privacidad"]) {
      expect(rutas, `el descubrimiento no ve ${ruta}`).toContain(ruta);
    }
    expect(rutas.length, "se esperaban las ~29 rutas públicas de src/pages").toBeGreaterThanOrEqual(25);
    expect(piezasDeClinica().length, "se esperaban las piezas de src/clinics").toBeGreaterThanOrEqual(15);
  });

  it("cada ruta publicada está declarada en landings.config.mjs o excluida con razónExclusion", () => {
    const sinClasificar = rutasSinDeclarar(
      paginas.map((pagina) => pagina.ruta),
      declaradas,
      excluidas,
    ).map(mensajeDeRutaNoDeclarada);
    expect(sinClasificar).toEqual([]);
  });

  it("una ruta nueva sin declarar se pone roja, aunque no se parezca a nada", () => {
    // Simula lo que pasaría con un `src/pages/promo-temporal.astro`: el listado
    // real del repo más esa ruta. No se crea ningún archivo.
    const simuladas = [...paginas.map((pagina) => pagina.ruta), "/promo-temporal"];
    expect(rutasSinDeclarar(simuladas, declaradas, excluidas)).toEqual(["/promo-temporal"]);
    expect(mensajeDeRutaNoDeclarada("/promo-temporal")).toContain(
      "no está declarada en smoke/landings.config.mjs",
    );
    expect(mensajeDeRutaNoDeclarada("/promo-temporal")).toContain("razónExclusion");
  });

  it("cada ruta declarada en el smoke existe de verdad en src/pages", () => {
    const rutasReales = new Set(paginas.map((pagina) => pagina.ruta));
    const inventadas = [...declaradas].filter((ruta) => !rutasReales.has(ruta));
    expect(inventadas, "LANDINGS declara una ruta que no existe en src/pages").toEqual([]);
  });

  it("ninguna exclusión sobra: existe, no está declarada, no se repite y lleva razón escrita", () => {
    const rutasReales = new Set(paginas.map((pagina) => pagina.ruta));
    for (const entrada of RUTAS_FUERA) {
      expect(rutasReales.has(entrada.ruta), `RUTAS_FUERA nombra una ruta que no existe: ${entrada.ruta}`).toBe(
        true,
      );
      expect(declaradas.has(entrada.ruta), `RUTAS_FUERA nombra una ruta ya declarada: ${entrada.ruta}`).toBe(
        false,
      );
      expect(
        entrada.razonExclusion.trim().length,
        `la exclusión de ${entrada.ruta} necesita una razón escrita, no un hueco`,
      ).toBeGreaterThan(30);
    }
    const rutas = RUTAS_FUERA.map((entrada) => entrada.ruta);
    expect(new Set(rutas).size, "RUTAS_FUERA no puede repetir rutas").toBe(rutas.length);
  });

  it("cada exclusión dice la verdad: su tipo se comprueba en la página real", () => {
    const archivoDe = new Map(paginas.map((pagina) => [pagina.ruta, pagina.archivo]));
    const mentiras: string[] = [];
    for (const entrada of RUTAS_FUERA) {
      const archivo = archivoDe.get(entrada.ruta)!;
      const fuente = leer(archivo);
      const capta = montaFormularioDeLead(archivo);
      const cumple = (() => {
        switch (entrada.tipo) {
          case "raiz":
            return entrada.ruta === "/" && !capta;
          case "comodin":
            return entrada.ruta.includes("[") && /Astro\.params/.test(fuente);
          case "gracias":
            return entrada.ruta.startsWith("/gracias") && !capta;
          case "legal":
            return entrada.ruta === "/privacidad" && !capta;
          case "404":
            return /return new Response\("Not found", \{ status: 404 \}\)/.test(fuente) && !capta;
          case "paso":
            // No es una landing de entrada: el smoke llega a ella como destino.
            return destinos.has(entrada.ruta);
          case "panel":
            return !capta;
          case "landing-sin-smoke":
            // Sí es una landing (tiene formulario), sólo que sin campaña viva.
            return capta && !declaradas.has(entrada.ruta);
        }
      })();
      if (!cumple) mentiras.push(`${entrada.ruta} (${entrada.tipo})`);
    }
    expect(mentiras, "una exclusión de RUTAS_FUERA no es lo que su tipo y su razón dicen").toEqual([]);
  });

  it("cada pieza de src/clinics la monta una página o está excluida con razón", () => {
    const montadas = new Set<string>();
    for (const pagina of paginas) {
      for (const pieza of piezasQueMonta(pagina.archivo)) montadas.add(pieza);
    }
    const fuera = new Set(PIEZAS_FUERA.map((entrada) => entrada.archivo));
    const huerfanas = piezasDeClinica()
      .filter((pieza) => !montadas.has(pieza))
      .filter((pieza) => !fuera.has(pieza))
      .map(
        (pieza) =>
          `la pieza ${pieza} existe y no la monta ninguna página; o la montas en una landing declarada o la excluyes en PIEZAS_FUERA con su razónExclusion`,
      );
    expect(huerfanas).toEqual([]);
  });

  it("PIEZAS_FUERA no tiene entradas de más: cada pieza existe, está huérfana y lleva razón", () => {
    const montadas = new Set<string>();
    for (const pagina of paginas) {
      for (const pieza of piezasQueMonta(pagina.archivo)) montadas.add(pieza);
    }
    const reales = new Set(piezasDeClinica());
    for (const entrada of PIEZAS_FUERA) {
      expect(reales.has(entrada.archivo), `PIEZAS_FUERA nombra una pieza que no existe: ${entrada.archivo}`).toBe(
        true,
      );
      expect(
        montadas.has(entrada.archivo),
        `PIEZAS_FUERA nombra una pieza que ya monta una página: ${entrada.archivo}`,
      ).toBe(false);
      expect(
        entrada.razonExclusion.trim().length,
        `la exclusión de ${entrada.archivo} necesita una razón escrita, no un hueco`,
      ).toBeGreaterThan(30);
      expect(existe(entrada.archivo), entrada.archivo).toBe(true);
    }
    const archivos = PIEZAS_FUERA.map((entrada) => entrada.archivo);
    expect(new Set(archivos).size, "PIEZAS_FUERA no puede repetir piezas").toBe(archivos.length);
  });
});
