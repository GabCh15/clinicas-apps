import { describe, expect, it } from "vitest";
import {
  armarLotes,
  armarPrompt,
  clasificarIAFetch,
  clasificarPorReglas,
  hashTexto,
  parsearRespuestaIA,
  resolverContactados,
} from "../metricas/contactados.mjs";

/**
 * Fixtures SINTÉTICOS: ids, textos y teléfonos inventados. Ningún dato real
 * de pacientes entra al repo.
 */

const normalizarSimple = (texto) =>
  String(texto ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

describe("metricas/contactados · reglas deterministas (S4)", () => {
  it("marca contactado ante una señal de conversación real y devuelve evidencia literal recortada", () => {
    const lead = {
      id: "C1",
      intentos: [
        "09/12 10:15 - Llamo y ME CUENTA que quiere operarse",
        "Se le llama y habla con la paciente; coge cita",
      ],
      observaciones: "-",
    };
    const resultado = clasificarPorReglas(lead);
    expect(resultado.veredicto).toBe("contactado");
    expect(resultado.evidencia).toBeTruthy();
    expect(resultado.evidencia.length).toBeLessThanOrEqual(120);
    expect(lead.intentos.join("\n")).toContain(resultado.evidencia);
    expect(typeof resultado.regla).toBe("string");
  });

  it("reconoce señales sucias con acentos, mayúsculas, fechas y abreviaturas", () => {
    const textos = [
      "08/12 09:30 LLAMO Y QUEDA EN DEVOLVER LA LLAMADA",
      "ReAgEnDa la cita para el jueves",
      "Pide presupuesto de implantes",
      "Nos dice que lo consulta con la familia",
      "Le llamo y manda el presupuesto por whatsapp",
    ];
    for (const [indice, texto] of textos.entries()) {
      const resultado = clasificarPorReglas({
        id: `S${indice}`,
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto).toBe("contactado");
      expect(resultado.evidencia).toBe(texto);
    }
  });

  it("marca no_contactado sólo si TODAS las celdas con contenido son de no-contacto", () => {
    const resultado = clasificarPorReglas({
      id: "N1",
      intentos: ["No contesta", "Buzón de voz", "-"],
      observaciones: "Móvil apagado (número equivocado)",
    });
    expect(resultado.veredicto).toBe("no_contactado");
    expect(typeof resultado.evidencia === "string" || resultado.evidencia === null).toBe(true);

    const mixto = clasificarPorReglas({
      id: "N2",
      intentos: ["No contesta", "Pendiente de revisar"],
      observaciones: "",
    });
    expect(mixto.veredicto).toBe("dudoso");
  });

  it("no confunde agradecimientos/negaciones con conversación real", () => {
    const casos = [
      ["LLAMO Y NO ATIENDE", "no_contactado"],
      ["llamo y no contesta", "no_contactado"],
      ["LLAMO Y CAE EL CONTESTADOR", "no_contactado"],
      ["no coge cita", "contactado"],
      ["coge cita el 17/11", "contactado"],
      ["llamo y dice que le llame luego", "contactado"],
      ["17/11 - 18:10 (devuelve la llamada)", "contactado"],
    ];
    for (const [texto, esperado] of casos) {
      const resultado = clasificarPorReglas({
        id: "F1",
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto, texto).toBe(esperado);
    }
  });

  it("marca contactado 'no coge cita' y 'no coge la cita' con evidencia literal", () => {
    for (const texto of ["vive muy lejos y no coge cita", "14/11 no coge la cita"]) {
      const resultado = clasificarPorReglas({
        id: "R1",
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto, texto).toBe("contactado");
      expect(resultado.evidencia).toBe(texto);
    }
  });

  it("marca contactado 'no quiere' con o sin objeto de decisión", () => {
    for (const texto of [
      "no quiere",
      "no quiere cita",
      "no quiere presupuesto",
      "no quiere operación",
      "no quiere tratamiento",
    ]) {
      const resultado = clasificarPorReglas({
        id: "R2",
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto, texto).toBe("contactado");
      expect(resultado.evidencia).toBe(texto);
    }
  });

  it("marca contactado los demás rechazos explícitos de cita o presupuesto", () => {
    for (const texto of [
      "no agenda",
      "no acepta",
      "no le interesa",
      "no, no le interesa",
      "dice que no",
      "dijo que no",
      "rechaza la propuesta",
    ]) {
      const resultado = clasificarPorReglas({
        id: "R3",
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto, texto).toBe("contactado");
      expect(resultado.evidencia).toBe(texto);
    }
  });

  it("marca contactado las cancelaciones avisadas", () => {
    for (const texto of [
      "canceló la cita",
      "cancela la cita",
      "cancela por whatsapp",
    ]) {
      const resultado = clasificarPorReglas({
        id: "R4",
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto, texto).toBe("contactado");
      expect(resultado.evidencia).toBe(texto);
    }
  });

  it("mantiene contactado 'reagenda' y 'coge cita'", () => {
    for (const texto of ["reagenda", "reagenda la cita", "coge cita el 17/11"]) {
      const resultado = clasificarPorReglas({
        id: "R5",
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto, texto).toBe("contactado");
    }
  });

  it("sigue marcando no_contactado cuando sólo no atienden el teléfono", () => {
    for (const texto of [
      "LLAMO Y NO ATIENDE",
      "LLAMO Y CAE EL CONTESTADOR",
      "no coge el telefono",
      "no contesta",
      "no responde",
      "no coge",
      "no coge la llamada",
    ]) {
      const resultado = clasificarPorReglas({
        id: "R6",
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto, texto).toBe("no_contactado");
    }
  });

  it("el rechazo explícito prevalece sobre una frase de no-contacto en la misma celda", () => {
    const resultado = clasificarPorReglas({
      id: "R7",
      intentos: ["no contesta al móvil y luego no coge cita"],
      observaciones: null,
    });
    expect(resultado.veredicto).toBe("contactado");
  });

  it("la ventana de negación no anula 'coge cita' pero sí 'coge el telefono'", () => {
    expect(
      clasificarPorReglas({ id: "R8", intentos: ["no coge cita"], observaciones: null })
        .veredicto,
    ).toBe("contactado");
    expect(
      clasificarPorReglas({
        id: "R8b",
        intentos: ["no coge el telefono"],
        observaciones: null,
      }).veredicto,
    ).toBe("no_contactado");
    expect(
      clasificarPorReglas({ id: "R8c", intentos: ["coge cita el 17/11"], observaciones: null })
        .veredicto,
    ).toBe("contactado");
    expect(
      clasificarPorReglas({ id: "R8d", intentos: ["coge el telefono y habla"], observaciones: null })
        .veredicto,
    ).toBe("contactado");
  });

  it("devuelve evidencia literal recortada del rechazo en celdas largas", () => {
    const texto =
      "Se llama al paciente y se le explican las opciones del tratamiento durante varios minutos por teléfono, " +
      "el paciente comenta que está muy ocupado y que no quiere cita por ahora";
    const resultado = clasificarPorReglas({
      id: "R9",
      intentos: [texto],
      observaciones: null,
    });
    expect(resultado.veredicto).toBe("contactado");
    expect(resultado.evidencia.length).toBeLessThanOrEqual(120);
    expect(texto).toContain(resultado.evidencia);
  });

  it("resolverContactados cuenta el rechazo explícito como contactado por regla", async () => {
    const { resultados, counts } = await resolverContactados(
      [
        {
          id: "R10",
          intentos: ["vive muy lejos y no coge cita"],
          observaciones: null,
        },
      ],
      {},
    );
    expect(resultados.get("R10")).toMatchObject({
      veredicto: "contactado",
      metodo: "regla",
    });
    expect(counts).toEqual({ contactados: 1, noContactados: 0, dudosos: 0 });
  });

  it("marca contactado por resultado (agendado/compró/cita/importes) aunque no haya texto", () => {
    const casos: Array<[Record<string, unknown>, string]> = [
      [{ agendado: "Sí" }, "¿AGENDADO?=Sí"],
      [{ agendado: 1 }, "¿AGENDADO?=Sí"],
      [{ compro: "Sí" }, "¿COMPRÓ?=Sí"],
      [{ cita: "2026-12-20" }, "FECHA CITA=2026-12-20"],
      [{ presupuesto: 500 }, "PRESUPUESTO (€)=500"],
      [{ aceptado: 1200 }, "ACEPTADO (€)=1200"],
      [{ facturado: 900 }, "FACTURACIÓN (€)=900"],
    ];
    for (const [campos, esperado] of casos) {
      const resultado = clasificarPorReglas({
        id: "RC1",
        intentos: [],
        observaciones: null,
        ...campos,
      });
      expect(resultado.veredicto, esperado).toBe("contactado");
      expect(resultado.regla, esperado).toBe("resultado");
      expect(resultado.evidencia, esperado).toBe(`resultado: ${esperado}`);
    }
  });

  it("marca contactado por resultado aunque el texto diga no contesta", () => {
    const resultado = clasificarPorReglas({
      id: "RC2",
      intentos: ["No contesta", "Buzón de voz"],
      observaciones: null,
      agendado: "Sí",
    });
    expect(resultado.veredicto).toBe("contactado");
    expect(resultado.regla).toBe("resultado");
    expect(resultado.evidencia).toBe("resultado: ¿AGENDADO?=Sí");
  });

  it("deja dudoso un lead sin texto y sin resultado de contacto", () => {
    const resultado = clasificarPorReglas({
      id: "RC3",
      intentos: [],
      observaciones: null,
      agendado: "No",
      compro: null,
      cita: null,
      presupuesto: 0,
      aceptado: 0,
      facturado: 0,
    });
    expect(resultado.veredicto).toBe("dudoso");
  });

  it("reconoce la negación 'tampoco/ni/nunca/jamás' y no la cuenta como contacto", () => {
    const casos = [
      "finalmente no vino a su cita y tampoco cogio el telefono",
      "ni cogio el telefono",
      "nunca cogio el telefono",
      "jamas cogio el telefono",
    ];
    for (const texto of casos) {
      const resultado = clasificarPorReglas({
        id: "TN1",
        intentos: [texto],
        observaciones: null,
      });
      expect(resultado.veredicto, texto).toBe("no_contactado");
    }
  });

  it("deja dudoso cuando no hay celdas con contenido o no hay señal suficiente", () => {
    expect(
      clasificarPorReglas({ id: "D1", intentos: [], observaciones: "-" }).veredicto,
    ).toBe("dudoso");
    expect(
      clasificarPorReglas({
        id: "D2",
        intentos: ["09/12 10:00: llamada realizada"],
        observaciones: "Pendiente",
      }).veredicto,
    ).toBe("dudoso");
  });
});

describe("metricas/contactados · lotes y prompt", () => {
  it("parte los dudosos en lotes del tamaño pedido", () => {
    const dudosos = Array.from({ length: 60 }, (_, i) => ({
      id: `L${i + 1}`,
      intentos: [`texto sintético ${i + 1}`],
      observaciones: null,
    }));
    const lotes = armarLotes(dudosos, 25);
    expect(lotes.map((lote) => lote.length)).toEqual([25, 25, 10]);
    expect(armarLotes([], 25)).toEqual([]);
  });

  it("arma un prompt en español con los textos por id y el JSON forzado", () => {
    const lote = [
      { id: "P1", intentos: ["No contesta al teléfono"], observaciones: null },
      { id: "P2", intentos: ["Habla y coge cita"], observaciones: "Nota sintética" },
    ];
    const prompt = armarPrompt(lote);
    expect(prompt).toContain("P1");
    expect(prompt).toContain("No contesta al teléfono");
    expect(prompt).toContain("P2");
    expect(prompt).toContain("Habla y coge cita");
    expect(prompt).toContain("Nota sintética");
    expect(prompt).toContain('{' + '"resultados":[');
    expect(prompt).toContain('"contactado":true|false');
    expect(prompt).toContain('"evidencia"');
    expect(prompt).toMatch(/contactado:\s*false/i);
    expect(prompt).toMatch(/evidencia/i);
  });
});

describe("metricas/contactados · validación dura de la respuesta IA", () => {
  const textosPorId = {
    A: ["Habla con la paciente y agenda cita"],
    B: ["No contesta al móvil"],
    C: ["Buzón de voz"],
  };

  it("acepta evidencia literal normalizada y descarta evidencia inventada como dudoso", () => {
    const respuesta = {
      resultados: [
        {
          id: "A",
          contactado: true,
          evidencia: "  HABLA   con la paciente ",
        },
        {
          id: "B",
          contactado: true,
          evidencia: "quiere operarse mañana",
        },
        {
          id: "C",
          contactado: false,
          evidencia: "Buzón de voz",
        },
      ],
    };
    const parsed = parsearRespuestaIA(respuesta, textosPorId);
    expect(parsed.get("A")).toMatchObject({ veredicto: "contactado" });
    expect(parsed.get("B")).toMatchObject({ veredicto: "dudoso" });
    expect(parsed.get("C")).toMatchObject({ veredicto: "no_contactado", evidencia: "Buzón de voz" });
  });

  it("si contactado:false sin evidencia devuelve no_contactado con evidencia vacía", () => {
    const parsed = parsearRespuestaIA(
      { resultados: [{ id: "C", contactado: false, evidencia: "" }] },
      textosPorId,
    );
    expect(parsed.get("C")).toEqual({ veredicto: "no_contactado", evidencia: "" });
  });

  it("si contactado:true sin evidencia literal queda dudoso", () => {
    const parsed = parsearRespuestaIA(
      { resultados: [{ id: "A", contactado: true, evidencia: "" }] },
      textosPorId,
    );
    expect(parsed.get("A")).toMatchObject({ veredicto: "dudoso" });
  });
});

describe("metricas/contactados · resolver con caché, lotes y override", () => {
  const leadContactado = {
    id: "R1",
    intentos: ["Habla con la paciente y coge cita"],
    observaciones: null,
  };
  const leadNoContactado = {
    id: "R2",
    intentos: ["No contesta", "Buzón de voz"],
    observaciones: null,
  };
  const leadDudoso = {
    id: "R3",
    intentos: ["Llamada realizada sin más detalle"],
    observaciones: null,
  };
  const leads = [leadContactado, leadNoContactado, leadDudoso];

  it("sin clasificarIA deja los dudosos como dudoso y cuenta los veredictos", async () => {
    const { resultados, counts } = await resolverContactados(leads, {});
    expect(resultados.get("R1")).toMatchObject({
      veredicto: "contactado",
      metodo: "regla",
      textoHash: hashTexto(leadContactado),
    });
    expect(resultados.get("R2")).toMatchObject({
      veredicto: "no_contactado",
      metodo: "regla",
    });
    expect(resultados.get("R3")).toMatchObject({ veredicto: "dudoso" });
    expect(counts).toEqual({ contactados: 1, noContactados: 1, dudosos: 1 });
  });

  it("manda la función de IA para los dudosos y valida su evidencia", async () => {
    let llamadas = 0;
    const clasificarIA = async (lote) => {
      llamadas += 1;
      expect(lote.map((l) => l.id)).toEqual(["R3"]);
      return {
        resultados: [
          {
            id: "R3",
            contactado: true,
            evidencia: "Llamada realizada sin más detalle",
          },
        ],
      };
    };
    const { resultados, counts } = await resolverContactados(leads, { clasificarIA });
    expect(llamadas).toBe(1);
    expect(resultados.get("R3")).toMatchObject({
      veredicto: "contactado",
      metodo: "ia",
    });
    expect(counts).toEqual({ contactados: 2, noContactados: 1, dudosos: 0 });
  });

  it("manda la respuesta de IA inventada a dudoso", async () => {
    const clasificarIA = async () => ({
      resultados: [
        { id: "R3", contactado: true, evidencia: "frase que no está en el lead" },
      ],
    });
    const { resultados, counts } = await resolverContactados(leads, { clasificarIA });
    expect(resultados.get("R3")).toMatchObject({ veredicto: "dudoso" });
    expect(counts).toEqual({ contactados: 1, noContactados: 1, dudosos: 1 });
  });

  it("reutiliza el veredicto cacheado si el hash del texto no cambia y recalcula si cambia", async () => {
    const cache = new Map();
    let llamadas = 0;
    const clasificarIA = async (lote) => {
      llamadas += 1;
      return {
        resultados: lote.map((lead) => ({
          id: lead.id,
          contactado: false,
          evidencia: "",
        })),
      };
    };

    const primera = await resolverContactados(leads, { cache, clasificarIA });
    expect(llamadas).toBe(1);
    expect(primera.resultados.get("R3").veredicto).toBe("no_contactado");
    expect(cache.has("R3")).toBe(true);
    expect(cache.get("R1").metodo).toBe("regla");

    const segunda = await resolverContactados(leads, {
      cache,
      clasificarIA: async () => {
        throw new Error("no debe llamar a la IA con caché válida");
      },
    });
    expect(segunda.resultados.get("R1")).toMatchObject({
      veredicto: "contactado",
      metodo: "cache",
    });
    expect(segunda.resultados.get("R3")).toMatchObject({
      veredicto: "no_contactado",
      metodo: "cache",
    });

    const leadCambiado = {
      ...leadDudoso,
      intentos: ["Nueva gestión pendiente de revisar"],
    };
    expect(hashTexto(leadCambiado)).not.toBe(hashTexto(leadDudoso));
    const tercera = await resolverContactados(
      [leadContactado, leadNoContactado, leadCambiado],
      { cache, clasificarIA },
    );
    expect(llamadas).toBe(2);
    expect(tercera.resultados.get("R3").veredicto).toBe("no_contactado");
    expect(tercera.resultados.get("R3").metodo).toBe("ia");
  });

  it("el override manual manda siempre y no llama a reglas, caché ni IA", async () => {
    const cache = new Map([
      [
        "R1",
        {
          textoHash: hashTexto(leadContactado),
          veredicto: "contactado",
          evidencia: "Habla con la paciente y coge cita",
          metodo: "regla",
        },
      ],
    ]);
    const overrides = new Map([["R1", "no_contactado"]]);
    let llamadas = 0;
    const { resultados, counts } = await resolverContactados(leads, {
      cache,
      overrides,
      clasificarIA: async () => {
        llamadas += 1;
        return { resultados: [] };
      },
    });
    expect(resultados.get("R1")).toMatchObject({
      veredicto: "no_contactado",
      metodo: "manual",
    });
    expect(counts.contactados).toBe(0);
    expect(llamadas).toBe(1); // sólo por el dudoso R3, nunca por R1
  });
});

describe("metricas/contactados · leads sin ID (regresión contactados)", () => {
  it("cuenta y distingue leads sin ID usando clave estable", async () => {
    const leadContactado = {
      id: null,
      telefono: "600000301",
      fecha: "2026-12-10",
      nombre: "Persona Sin Id Uno",
      intentos: ["Habla con la paciente y coge cita"],
      observaciones: null,
    };
    const leadNoContactado = {
      id: null,
      telefono: "600000302",
      fecha: "2026-12-11",
      nombre: "Persona Sin Id Dos",
      intentos: ["No contesta", "Buzón de voz"],
      observaciones: null,
    };
    const { resultados, counts } = await resolverContactados(
      [leadContactado, leadNoContactado],
      {},
    );
    expect(counts).toEqual({ contactados: 1, noContactados: 1, dudosos: 0 });
    expect(resultados.size).toBe(2);
    const claves = [...resultados.keys()];
    expect(claves.every((clave) => typeof clave === "string" && clave.length > 0)).toBe(true);
    expect(new Set(claves).size).toBe(2);
    expect(claves).not.toContain("undefined");
    expect(claves).not.toContain("null");
  });

  it("no cuenta como contactado un lead sin clave alguna", async () => {
    const { resultados, counts } = await resolverContactados(
      [{ id: null, intentos: ["Habla con la paciente y coge cita"], observaciones: null }],
      {},
    );
    expect(resultados.size).toBe(0);
    expect(counts).toEqual({ contactados: 0, noContactados: 0, dudosos: 0 });
  });
});

describe("metricas/contactados · adaptador OpenAI-compatible", () => {
  it("hace POST con Bearer, parsea choices[0].message.content y limpia fences ```json", async () => {
    const llamadas = [];
    const fetchFalso = async (url, opciones) => {
      llamadas.push({ url, opciones });
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content:
                    '```json\n{"resultados":[{"id":"F1","contactado":true,"evidencia":"Habla con la paciente"}]}\n```',
                },
              },
            ],
          };
        },
      };
    };

    const clasificar = clasificarIAFetch({
      url: "https://llm.example.test/v1/chat/completions",
      apiKey: "clave-sintetica",
      modelo: "modelo-sintetico",
      temperature: 0,
      fetch: fetchFalso,
    });

    const lote = [
      { id: "F1", intentos: ["Habla con la paciente"], observaciones: null },
    ];
    const respuesta = await clasificar(lote);

    expect(llamadas).toHaveLength(1);
    expect(llamadas[0].url).toBe("https://llm.example.test/v1/chat/completions");
    expect(llamadas[0].opciones.method).toBe("POST");
    expect(llamadas[0].opciones.headers.Authorization).toBe("Bearer clave-sintetica");
    expect(llamadas[0].opciones.headers["Content-Type"]).toBe("application/json");
    const body = JSON.parse(llamadas[0].opciones.body);
    expect(body.model).toBe("modelo-sintetico");
    expect(body.temperature).toBe(0);
    expect(body.messages[0].content).toContain("F1");
    expect(respuesta).toEqual({
      resultados: [
        { id: "F1", contactado: true, evidencia: "Habla con la paciente" },
      ],
    });
  });
});

describe("metricas/contactados · reintentos del clasificador IA", () => {
  const lote = [{ id: "F1", intentos: ["Habla con la paciente"], observaciones: null }];
  const cuerpoOk = {
    choices: [
      {
        message: {
          content: JSON.stringify({
            resultados: [
              { id: "F1", contactado: true, evidencia: "Habla con la paciente" },
            ],
          }),
        },
      },
    ],
  };
  const respuestaHttp = (status: number, cuerpo: unknown = {}, headers: Record<string, string> = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (nombre: string) => headers[String(nombre).toLowerCase()] ?? null,
    },
    async json() {
      return cuerpo;
    },
  });
  const preparar = (respuestas: unknown[]) => {
    const llamadas: unknown[] = [];
    const esperas: number[] = [];
    const clasificar = clasificarIAFetch({
      url: "https://llm.example.test/v1/chat/completions",
      apiKey: "clave-sintetica",
      modelo: "modelo-sintetico",
      aleatorio: () => 0,
      dormir: async (ms: number) => {
        esperas.push(ms);
      },
      fetch: async (url: string, opciones: unknown) => {
        llamadas.push({ url, opciones });
        const siguiente = respuestas[llamadas.length - 1];
        if (!siguiente) throw new Error("fetch inesperado");
        return siguiente;
      },
    });
    return { clasificar, llamadas, esperas };
  };

  it("reintenta 429 dos veces con esperas 1s/2s y devuelve el resultado al tercer intento", async () => {
    const { clasificar, llamadas, esperas } = preparar([
      respuestaHttp(429, { error: { code: 429 } }),
      respuestaHttp(429, { error: { code: 429 } }),
      respuestaHttp(200, cuerpoOk),
    ]);

    const salida = await clasificar(lote);

    expect(llamadas).toHaveLength(3);
    expect(esperas).toEqual([1000, 2000]);
    expect(salida.resultados[0]).toMatchObject({ id: "F1", contactado: true });
  });

  it("respeta Retry-After en segundos en lugar del backoff", async () => {
    const { clasificar, llamadas, esperas } = preparar([
      respuestaHttp(429, { error: { code: 429 } }, { "retry-after": "7" }),
      respuestaHttp(200, cuerpoOk),
    ]);

    await clasificar(lote);

    expect(llamadas).toHaveLength(2);
    expect(esperas).toEqual([7000]);
  });

  it("reintenta errores 5xx", async () => {
    const { clasificar, llamadas, esperas } = preparar([
      respuestaHttp(500, { error: "fallo temporal" }),
      respuestaHttp(200, cuerpoOk),
    ]);

    await clasificar(lote);

    expect(llamadas).toHaveLength(2);
    expect(esperas).toEqual([1000]);
  });

  it("no reintenta 4xx distintos de 429", async () => {
    for (const status of [400, 401, 403]) {
      const { clasificar, llamadas, esperas } = preparar([
        respuestaHttp(status, { error: "no autorizado" }),
      ]);

      await expect(clasificar(lote)).rejects.toThrow(`respondió ${status}`);
      expect(llamadas).toHaveLength(1);
      expect(esperas).toEqual([]);
    }
  });
});

describe("metricas/contactados · hash de texto", () => {
  it("ignora acentos, mayúsculas y espacios repetidos, pero cambia con el contenido", () => {
    const a = {
      id: "H1",
      intentos: ["Llamo  y  HABLA con la paciente"],
      observaciones: "-",
    };
    const b = {
      id: "H1",
      intentos: ["llamo y habla con la paciente"],
      observaciones: "",
    };
    const c = {
      id: "H1",
      intentos: ["llamo y NO habla con la paciente"],
      observaciones: "",
    };
    expect(hashTexto(a)).toBe(hashTexto(b));
    expect(hashTexto(a)).not.toBe(hashTexto(c));
    expect(normalizarSimple("Buzón")).toBe("buzon");
  });
});
