import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { LANDINGS } from "../smoke/landings.config.mjs";

/**
 * Cobertura del smoke: ninguna página con formulario de lead puede quedarse
 * fuera del recorrido sin decirlo por escrito.
 *
 * El objetivo es no depender de la memoria de nadie. Si mañana aparece una
 * landing nueva con formulario, esta suite se pone roja hasta que tenga su
 * entrada en `smoke/landings.config.mjs`; si alguien la deja fuera a propósito,
 * la roja se apaga añadiéndola a `SIN_SMOKE` CON SU RAZÓN, y esa razón queda
 * revisable en el diff.
 *
 * CRITERIO de «página con formulario de lead»
 * -------------------------------------------
 * Se recorren las rutas de `src/pages/*.astro` (nunca `src/pages/api/`). Una
 * ruta cuenta como landing con formulario cuando su propio `.astro`, o
 * cualquiera de los parciales de `src/clinics/<clínica>/*.astro` que importa,
 * contiene alguna de estas tres marcas:
 *
 *   1. `import … from "…/components/FormLead…"` — el componente de lead real,
 *   2. `action="/api/lead"` — un `<form>` nativo al endpoint (envío sin JS),
 *   3. `fetch("/api/lead"` — un envío por JS (los cuestionarios multipaso, que
 *      no tienen `<form action>` porque el asistente controla el submit).
 *
 * Por qué así: el formulario de una landing casi nunca vive en el archivo de la
 * página. `src/pages/impl.astro` es un router fino y el formulario está en
 * `src/clinics/<clínica>/implantes.astro`; mirar sólo la página dejaría fuera
 * justo las landings que más importan. Las tres marcas juntas tampoco se
 * limitan a `FormLead*`: el cuestionario de Trinidad es un `<form
 * action="/api/lead">` y el de Lahera un `fetch("/api/lead")`, y los dos
 * escriben filas en la hoja.
 *
 * Una ruta está CUBIERTA si el smoke la abre: es la `ruta` de una landing de
 * `LANDINGS` o el destino (`espera`) de un paso o de una variante. No vale
 * declarar una ruta que no exista: las esperas se comprueban contra las
 * páginas reales del repo.
 */
const RAIZ = process.cwd();
const PAGINAS = "src/pages";
const CLINICAS = "src/clinics";

const MARCAS_FORMULARIO = [
  /import\s+[^;]*from\s+"[^"]*components\/FormLead[^"]*"/,
  /action="\/api\/lead"/,
  /fetch\("\/api\/lead"/,
];

/**
 * Páginas con formulario de lead que HOY no tienen entrada en el smoke, con la
 * razón escrita. No es una lista de cómodo: cada entrada se puede discutir en
 * el diff, y la suite comprueba que ninguna sobra (una ruta que ya no existe, o
 * que ya está cubierta, es roja igual que una que falta).
 */
export const SIN_SMOKE: Array<{ ruta: string; razon: string }> = [
  {
    ruta: "/alineadores",
    razon:
      "Reutiliza la landing de estética de GOI con otro slug y no tiene campaña viva; el smoke sólo recorre las landings con campaña.",
  },
  {
    ruta: "/carmona",
    razon: "Landing de fades con preguntas de financiación; fades no tiene campaña viva en el smoke.",
  },
  {
    ruta: "/jornada-impl-octubre",
    razon: "Landing de una jornada puntual de octubre de doctor-touron, ya pasada; su lead no es el flujo continuo.",
  },
  {
    ruta: "/navidad",
    razon: "Campaña de Navidad de barbara-lizaur, fuera de temporada; su segundo paso es /navidad-preguntas.",
  },
  {
    ruta: "/navidad-preguntas",
    razon: "Segundo paso (cuestionario) de la campaña de Navidad de barbara-lizaur, fuera de temporada.",
  },
  {
    ruta: "/peques",
    razon:
      "Landing de GOI para la vuelta al cole de los peques; esa campaña está cerrada y su gracias (/gracias-peques) no convierte.",
  },
  {
    ruta: "/profesion",
    razon: "Capta profesionales (dentistas) para KP, no pacientes; su lead no es el de las landings clínicas.",
  },
  {
    ruta: "/profesiones-moratalaz",
    razon: "Igual que /profesion: captación de profesionales de KP, sin campaña de pacientes.",
  },
  {
    ruta: "/reclutamiento-comercial",
    razon: "Reclutamiento de dentalara: el lead es una candidatura, no un paciente.",
  },
  {
    ruta: "/reclutamiento-tcae",
    razon: "Reclutamiento de dentalara: el lead es una candidatura, no un paciente.",
  },
  {
    ruta: "/vuelta-cole",
    razon:
      "Campaña de vuelta al cole de sanchez-arranz, fuera de temporada. Además su variante de edad «6 o menos» queda fuera a propósito (ver VARIANTES_SIN_SMOKE).",
  },
  {
    ruta: "/[slug]",
    razon:
      "Ruta comodín: con la allowlist cerrada de slugs sólo responde 404, así que no hay landing que recorrer.",
  },
  {
    ruta: "/gracias-2",
    razon:
      "Gracias de KP para el contacto guardado antes de abandonar el segundo paso; hoy el paso 1 de KP no navega ahí.",
  },
  {
    ruta: "/gracias-peques",
    razon:
      "Gracias informativa de GOI /peques para menores de 8 años, sin conversión; esa campaña está cerrada.",
  },
  {
    ruta: "/gracias-reclutamiento",
    razon: "Gracias del reclutamiento (dentalara y sanchez-arranz), no de una landing de pacientes.",
  },
  {
    ruta: "/gracias-trinidad-fonolla",
    razon:
      "Página mínima de trinidad-fonolla para observar el píxel sin copy clínico; el flujo real del paciente cierra en /gracias.",
  },
  {
    ruta: "/gracias-vuelta-peques",
    razon:
      "Gracias de sanchez-arranz para la edad «6 o menos». Queda fuera a propósito: el dueño dice que ese flujo no se usa y probablemente se limpie.",
  },
];

/**
 * Variantes que se dejan fuera a propósito, con su razón.
 *
 * Se declaran aparte porque una variante no es una ruta: el smoke puede recorrer
 * la landing y aun así no recorrer uno de sus caminos.
 */
export const VARIANTES_SIN_SMOKE: Array<{ clinica: string; ruta: string; variante: string; razon: string }> = [
  {
    clinica: "sanchez-arranz",
    ruta: "/vuelta-cole",
    variante: "edad-6-o-menos",
    razon:
      "La variante de edad «6 o menos» queda fuera a propósito: el dueño dice que ese flujo no se usa y probablemente se limpie. Cubrirlo daría por bueno un camino destinado a desaparecer.",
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

function rutaDePagina(archivo: string): string {
  const nombre = archivo.replace(/\.astro$/, "");
  return nombre === "index" ? "/" : `/${nombre}`;
}

/** Página y parciales de clínica que monta, en rutas relativas al repo. */
function fuentesDeLaPagina(archivo: string): string[] {
  const fuentes = [archivo];
  for (const coincidencia of leer(archivo).matchAll(/from\s+"(\.[^"]+\.astro)"/g)) {
    const destino = relative(RAIZ, resolve(RAIZ, dirname(archivo), coincidencia[1])).replace(/\\/g, "/");
    if (!destino.startsWith(`${CLINICAS}/`)) continue;
    fuentes.push(destino);
  }
  return fuentes;
}

function montaFormularioDeLead(archivo: string): boolean {
  return fuentesDeLaPagina(archivo).some((fuente) =>
    MARCAS_FORMULARIO.some((marca) => marca.test(leer(fuente))),
  );
}

/** Rutas de `src/pages` (sin la API), con su archivo. */
function paginas(): Array<{ ruta: string; archivo: string }> {
  return readdirSync(join(RAIZ, PAGINAS), { withFileTypes: true })
    .filter((entrada) => entrada.isFile() && entrada.name.endsWith(".astro"))
    .map((entrada) => {
      const archivo = `${PAGINAS}/${entrada.name}`;
      return { ruta: rutaDePagina(entrada.name), archivo };
    })
    .sort((a, b) => a.ruta.localeCompare(b.ruta));
}

/** Páginas con formulario de lead según el criterio del encabezado. */
function landingsConFormulario(): Array<{ ruta: string; archivo: string }> {
  return paginas().filter(({ archivo }) => montaFormularioDeLead(archivo));
}

function sinConsulta(ruta: string): string {
  const limpia = String(ruta).split("?")[0];
  return limpia.length > 1 ? limpia.replace(/\/+$/, "") : limpia;
}

/** Rutas que el smoke abre de verdad: la landing y cada destino esperado. */
function rutasCubiertasPorElSmoke(): Set<string> {
  const cubiertas = new Set<string>();
  for (const landing of LANDINGS as any[]) {
    cubiertas.add(sinConsulta(landing.ruta));
    const esperas: unknown[] = [landing.espera, landing.continuacion?.espera];
    for (const variante of landing.variantes ?? []) {
      esperas.push(variante.espera);
      for (const paso of variante.pasos ?? []) esperas.push(paso.espera, paso.ruta);
    }
    for (const espera of esperas) {
      if (typeof espera === "string" && espera.startsWith("/")) cubiertas.add(sinConsulta(espera));
    }
  }
  return cubiertas;
}

/**
 * Destinos del embudo que hay en el repo: páginas de gracias y los
 * cuestionarios de segundo paso. El criterio es el nombre del archivo
 * (`gracias…` o `…preguntas`), que es como están nombrados hoy.
 */
function destinosDelRepo(): Array<{ ruta: string; archivo: string }> {
  return paginas().filter(({ archivo }) => /^(gracias.*|.*preguntas)\.astro$/.test(archivo.split("/").pop()!));
}

describe("cobertura del smoke · landings con formulario de lead", () => {
  const detectadas = landingsConFormulario();
  const cubiertas = rutasCubiertasPorElSmoke();
  const declaradasSinSmoke = new Map(SIN_SMOKE.map((entrada) => [sinConsulta(entrada.ruta), entrada]));

  it("detecta las landings con formulario que hoy existen (si no, el criterio no mira nada)", () => {
    const rutas = detectadas.map((pagina) => pagina.ruta);
    // Las siete landings con campaña del smoke, más las que se quedan fuera.
    expect(rutas).toContain("/impl");
    expect(rutas).toContain("/moratalaz");
    expect(rutas).toContain("/av-asturias");
    expect(rutas).toContain("/estetica");
    expect(rutas).toContain("/preguntas");
    expect(rutas.length).toBeGreaterThanOrEqual(10);
  });

  it("cada página con formulario está en el smoke o en SIN_SMOKE con su razón", () => {
    const sinCubrir = detectadas
      .filter(({ ruta }) => !cubiertas.has(ruta) && !declaradasSinSmoke.has(ruta))
      .map(({ ruta, archivo }) => `${archivo} (ruta ${ruta})`);
    expect(
      sinCubrir,
      "landing con formulario de lead sin entrada en smoke/landings.config.mjs: añade su landing al smoke (con su ruta) o su entrada en SIN_SMOKE con la razón",
    ).toEqual([]);
  });

  it("SIN_SMOKE no tiene entradas de más: cada ruta existe y no está ya cubierta", () => {
    const rutasReales = new Set(paginas().map((pagina) => pagina.ruta));
    for (const entrada of SIN_SMOKE) {
      expect(rutasReales.has(entrada.ruta), `SIN_SMOKE nombra una ruta que no existe: ${entrada.ruta}`).toBe(true);
      expect(cubiertas.has(entrada.ruta), `SIN_SMOKE nombra una ruta ya cubierta por el smoke: ${entrada.ruta}`).toBe(
        false,
      );
    }
  });

  it("cada entrada de SIN_SMOKE lleva una razón escrita, no un hueco", () => {
    for (const entrada of SIN_SMOKE) {
      expect(entrada.razon.trim().length, entrada.ruta).toBeGreaterThan(30);
    }
    const rutas = SIN_SMOKE.map((entrada) => entrada.ruta);
    expect(new Set(rutas).size, "SIN_SMOKE no puede repetir rutas").toBe(rutas.length);
  });

  it("la variante de edad «6 o menos» queda documentada fuera, no cubierta por accidente", () => {
    const declarada = VARIANTES_SIN_SMOKE.find((entrada) => entrada.variante === "edad-6-o-menos");
    expect(declarada, "falta la entrada que documenta la variante de edad «6 o menos»").toBeDefined();
    expect(declarada!.razon).toContain("6 o menos");
    // Si mañana alguien la cubre, la entrada tiene que desaparecer en el mismo diff.
    for (const entrada of VARIANTES_SIN_SMOKE) {
      const landing = (LANDINGS as any[]).find((candidata) => candidata.clinica === entrada.clinica && candidata.ruta === entrada.ruta);
      if (!landing) continue;
      const variantes = (landing.variantes ?? []).map((variante: { nombre: string }) => variante.nombre);
      expect(variantes, `${entrada.clinica}${entrada.ruta} ya declara la variante ${entrada.variante}`).not.toContain(
        entrada.variante,
      );
    }
  });
});

describe("cobertura del smoke · destinos de gracias", () => {
  const destinos = destinosDelRepo();
  const cubiertas = rutasCubiertasPorElSmoke();
  const declaradasSinSmoke = new Set(SIN_SMOKE.map((entrada) => sinConsulta(entrada.ruta)));

  it("encuentra los destinos reales del repo", () => {
    const rutas = destinos.map((destino) => destino.ruta);
    for (const ruta of ["/gracias", "/gracias-financiacion", "/gracias-cordoba", "/preguntas", "/gracias-vuelta-peques"]) {
      expect(rutas).toContain(ruta);
    }
  });

  it("cada destino es el final de un paso del smoke o está en SIN_SMOKE con su razón", () => {
    const sinCubrir = destinos
      .filter(({ ruta }) => !cubiertas.has(ruta) && !declaradasSinSmoke.has(ruta))
      .map(({ ruta, archivo }) => `${archivo} (ruta ${ruta})`);
    expect(
      sinCubrir,
      "destino de gracias que nadie recorre: decláralo como `espera` de una variante del smoke o en SIN_SMOKE con la razón",
    ).toEqual([]);
  });

  it("ninguna espera del smoke apunta a una ruta que no existe (nada inventado)", () => {
    const rutasReales = new Set(paginas().map((pagina) => pagina.ruta));
    const inventadas: string[] = [];
    for (const landing of LANDINGS as any[]) {
      const esperas: unknown[] = [landing.espera, landing.continuacion?.espera];
      for (const variante of landing.variantes ?? []) {
        esperas.push(variante.espera);
        for (const paso of variante.pasos ?? []) esperas.push(paso.espera);
      }
      for (const espera of esperas) {
        if (typeof espera !== "string" || !espera.startsWith("/")) continue;
        const ruta = sinConsulta(espera);
        if (rutasReales.has(ruta) || existe(`${PAGINAS}${ruta}.astro`)) continue;
        inventadas.push(`${landing.clave}: ${espera}`);
      }
    }
    expect(inventadas).toEqual([]);
  });
});

/**
 * El estándar de una entrada del smoke: no basta con que exista. Una landing
 * entra completa o el arnés no puede probar lo que de verdad importa —dónde
 * aterriza el alta, qué eventos dispara y en qué columna cae cada campo—.
 *
 * Nació de dos fallos reales: el honeypot disparaba `user_lead` en ocho
 * clínicas, y la fila de Lahera se escribía una columna a la derecha con el
 * cuestionario devolviendo 404. Los dos habrían salido en la primera corrida si
 * la entrada hubiera declarado el píxel y la columna de cada campo.
 */
// Su formulario no marca estado de envío y su smoke pasa igual: el arnés espera
// el POST, no el botón. Se documenta en vez de fingir una etiqueta.
const ENVIO_SIN_ETIQUETA: Record<string, string> = {
  "trinidad-sonrisa":
    "el formulario de Trinidad no cambia el botón mientras envía; el arnés espera la respuesta del POST",
};

describe("estándar del smoke · una landing entra completa", () => {
  const CAMPOS_DEL_ALTA: Record<string, string> = {
    nombre: "NOMBRE",
    telefono: "TELEFONO",
    email: "EMAIL",
  };

  it("cada landing declara dónde envía, qué espera y en qué hoja cae", () => {
    for (const landing of LANDINGS as any[]) {
      expect(landing.espera, `${landing.clave}: sin destino declarado`).toBeTruthy();
      if (!ENVIO_SIN_ETIQUETA[landing.clave]) {
        expect(landing.envio?.etiqueta, `${landing.clave}: sin estado de envío`).toBeTruthy();
      }
      expect(landing.hoja?.id, `${landing.clave}: sin hoja`).toBeTruthy();
      expect(landing.hoja?.tab, `${landing.clave}: sin pestaña`).toBeTruthy();
    }
  });

  it("cada landing dice si está en el estándar, y las del estándar declaran la columna de cada campo", () => {
    for (const landing of LANDINGS as any[]) {
      expect(typeof landing.estandar, `${landing.clave}: tiene que declarar estandar: true|false`).toBe("boolean");
      for (const campo of landing.campos ?? []) {
        const nombre = /name="([^"]+)"|-(nombre|telefono|email)$/.exec(String(campo.sel ?? ""));
        const clave = nombre?.[1] ?? nombre?.[2] ?? "";
        const columna = CAMPOS_DEL_ALTA[clave];
        if (!columna) continue;
        if (landing.estandar === true) {
          // En el estándar sí: es lo que hace que una fila corrida sea rojo.
          expect(campo.columna, `${landing.clave}: «${campo.sel}» tiene que declarar columna`).toBe(columna);
        } else {
          // Fuera del estándar no se adapta nada: se migrará a la `LEADS` única
          // y mientras tanto el smoke comprueba la fila, no la columna.
          expect(campo.columna, `${landing.clave}: fuera del estándar no declara columna`).toBeUndefined();
        }
      }
    }
  });

  it("las landings del estándar identifican la fila por su columna ID", () => {
    for (const landing of LANDINGS as any[]) {
      if (landing.estandar !== true) {
        expect(landing.hoja?.columnaId, `${landing.clave}: fuera del estándar, sin columna de ID`).toBeUndefined();
        continue;
      }
      expect(landing.hoja?.columnaId, `${landing.clave}: el estándar identifica la fila por su ID`).toBe("ID");
    }
  });

  it("cada landing declara qué eventos del píxel espera y cuáles prohíbe", () => {
    for (const landing of LANDINGS as any[]) {
      expect(Array.isArray(landing.pixel?.espera), `${landing.clave}: sin pixel.espera`).toBe(true);
      expect(Array.isArray(landing.pixel?.prohibe), `${landing.clave}: sin pixel.prohibe`).toBe(true);
    }
  });

  it("el honeypot se prueba en todas: es el spam que ya llegó a las hojas", () => {
    for (const landing of LANDINGS as any[]) {
      const nombres = (landing.variantes ?? []).map((variante: any) => variante.nombre);
      expect(nombres, `${landing.clave}: sin variante de honeypot`).toContain("honeypot");
    }
  });
});
