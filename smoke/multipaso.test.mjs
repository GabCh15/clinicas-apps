import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LANDINGS, landingPorClave, pasosDe } from "./landings.config.mjs";
import { evaluarVariante, pasosDeVariante } from "./plan.mjs";

/**
 * Asistentes multipaso: el arnés sólo sabía rellenar y enviar UN formulario, y
 * los cuestionarios de `/preguntas` esconden el submit hasta el último paso, así
 * que ninguna variante los recorría.
 *
 * Aquí se prueba la parte determinista del contrato nuevo: qué pasos declara una
 * variante, cuántas altas se esperan de ellos (sólo los pasos con
 * `enviar: true`, no todos) y qué veredicto sale de un recorrido completo. El
 * recorrido real en el navegador lo prueba el propio smoke contra la landing.
 */

const variante = (clave, nombre) => {
  const encontrada = landingPorClave(clave).variantes.find((candidata) => candidata.nombre === nombre);
  if (!encontrada) throw new Error(`no existe la variante ${clave}/${nombre}`);
  return encontrada;
};

/** Observación mínima de un recorrido de dos altas (paso 1 + cuestionario). */
function observacion(extra = {}) {
  const { posts = 2, cuerpo = { ok: true, redirect: "/gracias?lead_ok=1" }, ...resto } = extra;
  return {
    status: 200,
    urlFinal: "https://lahera-dental.publiparadentistas.com/gracias?lead_ok=1",
    errores: [],
    excepciones: [],
    peticiones: [
      { url: "/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "ld-1" } },
      ...Array.from({ length: Math.max(posts - 1, 0) }, () => ({ url: "/api/lead", metodo: "POST", status: 200, cuerpo })),
    ],
    pixelEventos: [{ nombre: "user_lead", pagina: "/gracias" }],
    error: null,
    ...resto,
  };
}

const variantesConPasos = () =>
  LANDINGS.flatMap((landing) =>
    (landing.variantes ?? [])
      .filter((candidata) => Array.isArray(candidata.pasos))
      .map((candidata) => ({ landing, variante: candidata })),
  );

describe("contrato de pasos de una variante", () => {
  it("los cuestionarios de Lahera y Trinidad se recorren con pasos declarados", () => {
    const claves = new Set(variantesConPasos().map(({ landing }) => landing.clave));
    expect(claves.has("lahera-impl")).toBe(true);
    expect(claves.has("trinidad-sonrisa")).toBe(true);
  });

  it("cada paso declara un selector visible y sus campos, y el recorrido cierra con un envío", () => {
    for (const { landing, variante: candidata } of variantesConPasos()) {
      const donde = `${landing.clave}/${candidata.nombre}`;
      const pasos = candidata.pasos;
      // Una variante cuyo destino NO se exige (`espera: null`) puede declarar UN
      // solo paso a propósito: es el caso del honeypot de una landing de dos
      // pasos, donde el paso 1 es spam, el servidor no devuelve `lead_id` y la
      // página no navega al cuestionario. Declarar el segundo paso ahí sería un
      // rojo garantizado. Si la variante sí recorre el flujo, sigue exigiendo
      // más de uno.
      const minimoDePasos = candidata.espera === null || candidata.espera === undefined ? 1 : 2;
      expect(pasos.length, donde).toBeGreaterThanOrEqual(minimoDePasos);
      for (const [indice, paso] of pasos.entries()) {
        expect(typeof paso.formulario, `${donde} paso ${indice + 1}`).toBe("string");
        expect(paso.formulario.length, `${donde} paso ${indice + 1}`).toBeGreaterThan(0);
        expect(Array.isArray(paso.campos), `${donde} paso ${indice + 1}`).toBe(true);
        for (const campo of paso.campos) {
          expect(typeof campo.sel, `${donde} paso ${indice + 1}`).toBe("string");
          expect(campo.sel.length, `${donde} paso ${indice + 1}`).toBeGreaterThan(0);
        }
        // Un paso no puede enviar y avanzar a la vez: son dos acciones distintas.
        expect(Boolean(paso.enviar) && Boolean(paso.siguiente), `${donde} paso ${indice + 1}`).toBe(false);
      }
      // Un asistente puede enviar más de una vez (paso 1 + cuestionario), pero
      // el recorrido termina enviando: si el último paso no envía, no hay alta
      // que comprobar y la variante no probaría nada.
      expect(pasos.filter((paso) => paso.enviar === true).length, `${donde}: algún paso tiene que enviar`).toBeGreaterThan(0);
      expect(pasos[pasos.length - 1].enviar, `${donde}: el último paso tiene que enviar`).toBe(true);
    }
  });

  it("el último paso hereda el destino declarado por la variante", () => {
    const pasos = pasosDeVariante(landingPorClave("lahera-impl"), variante("lahera-impl", "preguntas-califica"));
    expect(pasos[pasos.length - 1].espera).toBe("/gracias?lead_ok=1");
    const noCalifica = pasosDeVariante(landingPorClave("lahera-impl"), variante("lahera-impl", "preguntas-no-califica"));
    expect(noCalifica[noCalifica.length - 1].espera).toBe("/gracias-financiacion?lead_ok=1");
  });

  it("sólo los pasos que envían cuentan como altas esperadas", () => {
    const lahera = pasosDeVariante(landingPorClave("lahera-impl"), variante("lahera-impl", "preguntas-califica"));
    expect(lahera).toHaveLength(6);
    expect(lahera.filter((paso) => paso.enviar === true)).toHaveLength(2);

    const trinidad = pasosDeVariante(landingPorClave("trinidad-sonrisa"), variante("trinidad-sonrisa", "preguntas-califica"));
    expect(trinidad).toHaveLength(5);
    expect(trinidad.filter((paso) => paso.enviar === true)).toHaveLength(2);
  });

  it("los pasos derivados del modelo antiguo siguen siendo envíos", () => {
    const pasos = pasosDeVariante(landingPorClave("kp-moratalaz"), variante("kp-moratalaz", "email-vacio"));
    expect(pasos).toHaveLength(2);
    expect(pasos.every((paso) => paso.enviar === true)).toBe(true);
  });
});

describe("los dos lados del cuestionario", () => {
  it("Lahera: el que califica acaba en /gracias y dispara user_lead", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("lahera-impl"),
      variante("lahera-impl", "preguntas-califica"),
      observacion(),
      { hoja: { estado: "encontrada", fila: 12 } },
    );
    expect(evaluacion.causas).toEqual([]);
    expect(evaluacion.estado).toBe("verde");
  });

  it("Lahera: el que no califica acaba en /gracias-financiacion y NO dispara user_lead", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("lahera-impl"),
      variante("lahera-impl", "preguntas-no-califica"),
      observacion({ urlFinal: "/gracias-financiacion?lead_ok=1", pixelEventos: [{ nombre: "PageView" }] }),
      { hoja: { estado: "encontrada", fila: 13 } },
    );
    expect(evaluacion.causas).toEqual([]);
    expect(evaluacion.estado).toBe("verde");
  });

  it("Lahera: si el que no califica dispara user_lead, es rojo", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("lahera-impl"),
      variante("lahera-impl", "preguntas-no-califica"),
      observacion({ urlFinal: "/gracias-financiacion?lead_ok=1", pixelEventos: [{ nombre: "user_lead" }] }),
      { hoja: { estado: "encontrada", fila: 13 } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("se disparó el evento «user_lead»");
  });

  it("rojo si el cuestionario no llegó a enviar su paso final (faltan altas)", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("lahera-impl"),
      variante("lahera-impl", "preguntas-califica"),
      observacion({ posts: 1 }),
      { hoja: { estado: "encontrada", fila: 12 } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("se esperaban 2 POST a /api/lead y hubo 1");
  });

  it("Trinidad: el cuestionario que califica cierra en /gracias y convierte", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("trinidad-sonrisa"),
      variante("trinidad-sonrisa", "preguntas-califica"),
      observacion({ urlFinal: "https://trinidad-fonolla.publiparadentistas.com/gracias?lead_ok=1" }),
      { hoja: { estado: "encontrada", fila: 21 } },
    );
    expect(evaluacion.causas).toEqual([]);
    expect(evaluacion.estado).toBe("verde");
  });

  it("Trinidad: el cuestionario que no califica cierra en /gracias-cordoba y no convierte", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("trinidad-sonrisa"),
      variante("trinidad-sonrisa", "preguntas-no-califica"),
      observacion({ urlFinal: "https://trinidad-fonolla.publiparadentistas.com/gracias-cordoba/", pixelEventos: [] }),
      { hoja: { estado: "encontrada", fila: 22 } },
    );
    expect(evaluacion.causas).toEqual([]);
    expect(evaluacion.estado).toBe("verde");
  });
});

describe("los selectores de los pasos salen del repo", () => {
  const FUENTES = {
    "lahera-impl": ["src/clinics/lahera-dental/Preguntas.astro"],
    "trinidad-sonrisa": [
      "src/clinics/trinidad-fonolla/Preguntas.astro",
      "src/clinics/trinidad-fonolla/VueltaColeForm.astro",
      "src/lib/trinidad-questionnaire.ts",
    ],
  };
  const fuente = (clave) => FUENTES[clave].map((ruta) => readFileSync(ruta, "utf8")).join("\n");

  it("Lahera: cada pregunta y cada valor marcado existen en la página (no están inventados)", () => {
    const texto = fuente("lahera-impl");
    for (const { variante: candidata } of variantesConPasos().filter(({ landing }) => landing.clave === "lahera-impl")) {
      for (const paso of candidata.pasos) {
        for (const coincidencia of String(paso.formulario).matchAll(/data-question="([a-z_]+)"/g)) {
          expect(texto, `pregunta ${coincidencia[1]}`).toContain(`name: "${coincidencia[1]}"`);
        }
        for (const campo of paso.campos) {
          for (const coincidencia of campo.sel.matchAll(/value="([^"]+)"/g)) {
            expect(texto, `valor ${coincidencia[1]}`).toContain(`value: "${coincidencia[1]}"`);
          }
        }
        if (paso.boton) expect(texto, `botón ${paso.boton}`).toContain("[data-questions-submit]");
      }
    }
  });

  it("Trinidad: cada pregunta, valor y botón existen en la página o en su catálogo cerrado", () => {
    const texto = fuente("trinidad-sonrisa");
    for (const { variante: candidata } of variantesConPasos().filter(({ landing }) => landing.clave === "trinidad-sonrisa")) {
      for (const paso of candidata.pasos) {
        for (const coincidencia of String(paso.formulario).matchAll(/input\[name="([a-z]+)"\]/g)) {
          expect(texto, `pregunta ${coincidencia[1]}`).toContain(`"${coincidencia[1]}"`);
        }
        for (const campo of paso.campos) {
          for (const coincidencia of campo.sel.matchAll(/value="([^"]+)"/g)) {
            expect(texto, `valor ${coincidencia[1]}`).toContain(`value: "${coincidencia[1]}"`);
          }
        }
        if (paso.siguiente) expect(texto, `botón ${paso.siguiente}`).toContain("data-question-next");
        if (paso.boton) expect(texto, `botón ${paso.boton}`).toContain('button[type="submit"]');
      }
    }
  });
});

describe("pasos de una landing (no de una variante)", () => {
  // Regresión real: al añadir el asistente multipaso, el bucle de recorrido
  // empezó a tratar el paso 1 de KP como «sólo avanzar» y se quedó esperando un
  // formulario que nunca aparecía. La puerta de despliegue lo frenó; estos tests
  // existen para que se caiga antes, sin navegador.
  it("todos los pasos de una landing envían: ninguno se queda esperando al siguiente", () => {
    for (const landing of LANDINGS) {
      for (const [indice, paso] of pasosDe(landing).entries()) {
        expect(paso.enviar, `${landing.clave} paso ${indice + 1}`).toBe(true);
      }
    }
  });

  it("una landing con continuación declara sus dos formularios y ambos envían", () => {
    const kp = landingPorClave("kp-moratalaz");
    const pasos = pasosDe(kp);
    expect(pasos).toHaveLength(2);
    expect(pasos[0].formulario).toBe(kp.formulario);
    expect(pasos[1].formulario).toBe(kp.continuacion.formulario);
    expect(pasos[0].espera).toBe(kp.continuacion.espera);
    expect(pasos[1].espera).toBe(kp.espera);
  });

  it("una landing sin continuación devuelve un solo paso que envía", () => {
    const pasos = pasosDe(landingPorClave("goi-estetica"));
    expect(pasos).toHaveLength(1);
    expect(pasos[0].enviar).toBe(true);
  });
});
