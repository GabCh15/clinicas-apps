import { describe, expect, it } from "vitest";
import {
  HOST_POR_CLINICA,
  LANDINGS,
  camposDeLaEntrada,
  integradosDeFormulario,
  landingPorClave,
  pasosDe,
} from "./landings.config.mjs";
import { buscaFila, compruebaColumnas, ocultarFila } from "./hoja.mjs";
import {
  altaEnMemoria,
  codigoSalida,
  coincideEspera,
  compruebaCampos,
  esBaseLocal,
  camposEsperados,
  evaluarLanding,
  evaluarVariante,
  explicarFalloDeDestino,
  resolverBases,
  resumir,
  sustituirTelefono,
} from "./plan.mjs";
import { FUENTE_INICIAL } from "./arnes.mjs";

/**
 * Landing SINTÉTICA para las pruebas de «opcional».
 *
 * Un test no debe depender de qué campaña esté activa ese día: si mañana la
 * única landing opcional de verdad se pausa o se reactiva, la prueba de este
 * concepto tiene que seguir significando lo mismo. Sólo declara lo que
 * `resolverBases`, `evaluarLanding` y `codigoSalida` leen.
 */
function landingSintetica(extra = {}) {
  return {
    clave: "sintetica-opcional",
    clinica: "sintetica",
    ruta: "/sintetica",
    host: "https://sintetica.example",
    formulario: "#sintetica-form",
    campos: [{ sel: '#sintetica-form input[name="telefono"]', valor: "600111222" }],
    espera: "/gracias?lead_ok=1",
    hoja: { id: "hoja-sintetica-de-prueba", tab: "LEADS" },
    variantes: [],
    ...extra,
  };
}
/** Observación mínima de una landing en verde (una sola petición, un solo paso). */
function observacionVerde(extra = {}) {
  const { posts = 1, pixelEventos = [{ nombre: "user_lead", pagina: "/gracias" }], ...resto } = extra;
  return {
    status: 200,
    urlFinal: "https://kp-dental.publiparadentistas.com/gracias?lead_ok=1",
    errores: [],
    excepciones: [],
    peticiones: Array.from({ length: posts }, (_, indice) => ({
      url: "https://kp-dental.publiparadentistas.com/api/lead",
      metodo: "POST",
      status: 200,
      cuerpo: indice === 0 ? { ok: true, lead_id: "smoke-1" } : { ok: true, redirect: "/gracias?lead_ok=1" },
    })),
    pixelEventos,
    ...resto,
  };
}

describe("configuración de landings activas", () => {
  it("declara las landings con campaña viva, sin claves repetidas", () => {
    const claves = LANDINGS.map((landing) => landing.clave);
    expect(new Set(claves).size).toBe(claves.length);
    expect(claves).toEqual([
      "kp-moratalaz",
      "kp-av-asturias",
      "lahera-impl",
      "goi-estetica",
      "goi-navidad",
      "goi-imp",
      "doctor-touron-impl",
      "barbara-lizaur-impl",
      "barbara-lizaur-navidad",
      "trinidad-sonrisa",
    ]);
  });

  it("cada landing lleva host de producción, formulario, campos, destino esperado y hoja", () => {
    for (const landing of LANDINGS) {
      expect(landing.host, landing.clave).toBe(HOST_POR_CLINICA[landing.clinica]);
      expect(landing.ruta.startsWith("/"), landing.clave).toBe(true);
      expect(landing.formulario, landing.clave).toContain("#");
      expect(Array.isArray(landing.campos) && landing.campos.length > 0, landing.clave).toBe(true);
      for (const campo of landing.campos) {
        expect(typeof campo.sel, landing.clave).toBe("string");
        expect(campo.sel.length, landing.clave).toBeGreaterThan(0);
      }
      expect(landing.espera.startsWith("/"), landing.clave).toBe(true);
      expect(landing.hoja.id.length, landing.clave).toBeGreaterThan(20);
      expect(landing.hoja.tab.length, landing.clave).toBeGreaterThan(2);
    }
  });

  it("ninguna landing de la lista es opcional: Trinidad tiene campaña activa y cuenta como las demás", () => {
    const opcionales = LANDINGS.filter((landing) => landing.opcional).map((landing) => landing.clave);
    expect(opcionales).toEqual([]);
  });

  it("la busca por clave para los mensajes de error", () => {
    expect(landingPorClave("goi-estetica")?.clinica).toBe("goi");
    expect(landingPorClave("no-existe")).toBeUndefined();
  });

  it("las dos sedes de KP entran en la ÚNICA `LEADS` del estándar, y se comprueba cada campo en su columna", () => {
    for (const clave of ["kp-moratalaz", "kp-av-asturias"]) {
      const landing = landingPorClave(clave);
      expect(landing.estandar, clave).toBe(true);
      // Una sola pestaña para las dos sedes: la sede va en `DETALLE`, no en una
      // columna. Hasta el renombrado de la hoja esta pestaña no existe y el smoke
      // sale rojo: es el rojo esperado de la ventana de migración.
      expect(landing.hoja.tab, clave).toBe("LEADS");
      expect(landing.hoja.columnaId, clave).toBe("ID");
      const columnas = landing.campos.filter((campo) => campo.columna).map((campo) => campo.columna);
      expect(columnas, clave).toEqual(["NOMBRE", "TELEFONO", "EMAIL"]);
    }
  });
});

describe("pasos de una landing", () => {
  it("una landing de un paso tiene un único paso que espera su destino", () => {
    const pasos = pasosDe(landingPorClave("goi-estetica"));
    expect(pasos).toHaveLength(1);
    expect(pasos[0].formulario).toBe("#lead-form-estandar-goi-estetica");
    expect(pasos[0].espera).toBe("/gracias?lead_ok=1");
  });

  it("una landing de dos pasos espera primero su página intermedia y luego el destino final", () => {
    const pasos = pasosDe(landingPorClave("kp-moratalaz"));
    expect(pasos).toHaveLength(2);
    expect(pasos[0].espera).toBe("/moratalaz-financiacion");
    expect(pasos[1].formulario).toBe("#kp-moratalaz-financing-form");
    expect(pasos[1].espera).toBe("/gracias?lead_ok=1");
  });
});

describe("resolverBases · bases por clínica", () => {
  it("sin argumentos usa el host de producción de todas las landings, Trinidad incluida", () => {
    const { seleccion, errores } = resolverBases(LANDINGS, []);
    expect(errores).toEqual([]);
    expect(seleccion).toHaveLength(LANDINGS.length);
    expect(seleccion.every((item) => item.base === HOST_POR_CLINICA[item.landing.clinica])).toBe(true);
    expect(seleccion.some((item) => item.landing.clave === "trinidad-sonrisa")).toBe(true);
  });

  it("--local apunta todas las landings al servidor de desarrollo", () => {
    const { seleccion, errores } = resolverBases(LANDINGS, ["--local"]);
    expect(errores).toEqual([]);
    expect(seleccion.every((item) => item.base === "http://localhost:4321")).toBe(true);
  });

  it("--url-<clave> cambia sólo esa landing", () => {
    const { seleccion } = resolverBases(LANDINGS, ["--url-goi-estetica=http://127.0.0.1:5000"]);
    const goi = seleccion.find((item) => item.landing.clave === "goi-estetica");
    expect(goi.base).toBe("http://127.0.0.1:5000");
    expect(seleccion.filter((item) => item.base === HOST_POR_CLINICA[item.landing.clinica])).toHaveLength(LANDINGS.length - 1);
  });

  it("--local se combina con --url-<clave>: el override gana", () => {
    const { seleccion } = resolverBases(LANDINGS, ["--local", "--url-kp-moratalaz=http://localhost:5001"]);
    expect(seleccion.find((item) => item.landing.clave === "kp-moratalaz").base).toBe("http://localhost:5001");
    expect(seleccion.find((item) => item.landing.clave === "kp-av-asturias").base).toBe("http://localhost:4321");
  });

  it("un argumento suelto filtra por clave o por clínica", () => {
    expect(resolverBases(LANDINGS, ["kp-dental"]).seleccion.map((item) => item.landing.clave)).toEqual([
      "kp-moratalaz",
      "kp-av-asturias",
    ]);
    expect(resolverBases(LANDINGS, ["goi-estetica"]).seleccion.map((item) => item.landing.clave)).toEqual([
      "goi-estetica",
    ]);
  });

  it("--opcionales añade sólo las entradas opcionales de verdad (caso sintético)", () => {
    const sinteticas = [
      landingSintetica({ clave: "sintetica-obligatoria" }),
      landingSintetica({
        clave: "sintetica-opcional",
        opcional: true,
        razonOpcional: "campaña pausada desde enero; la landing no está en uso",
      }),
    ];
    const sinFlag = resolverBases(sinteticas, []).seleccion.map((item) => item.landing.clave);
    expect(sinFlag).toEqual(["sintetica-obligatoria"]);
    const conFlag = resolverBases(sinteticas, ["--opcionales"]).seleccion.map((item) => item.landing.clave);
    expect(conFlag).toEqual(["sintetica-obligatoria", "sintetica-opcional"]);
  });

  it("un filtro desconocido es un error, no una lista vacía en silencio", () => {
    const { errores } = resolverBases(LANDINGS, ["landing-inventada"]);
    expect(errores).toHaveLength(1);
    expect(errores[0]).toContain("landing-inventada");
  });

  it("--url-<clave> de una landing inexistente es un error que nombra la clave", () => {
    const { errores } = resolverBases(LANDINGS, ["--url-inventada=http://localhost:4321"]);
    expect(errores).toHaveLength(1);
    expect(errores[0]).toContain("inventada");
  });
});

describe("coincideEspera · destino declarado, no «página de gracias» fija", () => {
  const casos = [
    ["https://x/gracias?lead_ok=1", "/gracias?lead_ok=1", true],
    ["https://x/gracias?lead_ok=1&fbclid=abc", "/gracias?lead_ok=1", true],
    ["https://x/gracias", "/gracias?lead_ok=1", false],
    ["https://x/gracias?lead_ok=0", "/gracias?lead_ok=1", false],
    ["https://x/preguntas?lead_id=abc123", "/preguntas?lead_id=", true],
    ["https://x/preguntas", "/preguntas?lead_id=", false],
    ["https://x/preguntas/", "/preguntas?lead_id=", false],
    ["https://x/gracias-cordoba/", "/gracias-cordoba/", true],
    ["https://x/gracias-cordoba", "/gracias-cordoba/", true],
    ["https://x/moratalaz-financiacion", "/moratalaz-financiacion", true],
    ["https://x/av-asturias-financiacion", "/moratalaz-financiacion", false],
  ];

  it.each(casos)("%s frente a %s → %s", (urlFinal, espera, esperado) => {
    expect(coincideEspera(urlFinal, espera)).toBe(esperado);
  });
});

describe("evaluarLanding · las cinco condiciones de un smoke en verde", () => {
  const landing = landingPorClave("kp-moratalaz");

  it("verde con HTTP 200, destino, cero errores, POST con lead_id y fila no verificable", () => {
    // kp-moratalaz son dos pasos: contacto + financiación.
    const resultado = evaluarLanding(landing, observacionVerde({ posts: 2 }), {
      hoja: { estado: "no-verificable", motivo: "sin GOOGLE_SA_JSON" },
    });
    expect(resultado.estado).toBe("verde");
    expect(resultado.causas).toEqual([]);
    expect(resultado.notas.join(" ")).toContain("sin GOOGLE_SA_JSON");
  });

  it("rojo si el documento no responde 200", () => {
    const resultado = evaluarLanding(landing, observacionVerde({ status: 404, posts: 2 }), {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("404");
  });

  it("rojo si la redirección no lleva al destino declarado", () => {
    const resultado = evaluarLanding(landing, observacionVerde({ urlFinal: "https://x/moratalaz" }), {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain(landing.espera);
  });

  it("rojo si la consola registra un error, con el mensaje exacto", () => {
    const resultado = evaluarLanding(landing, observacionVerde({ errores: ["ReferenceError: leadId is not defined"], posts: 2 }), {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("ReferenceError: leadId is not defined");
  });

  it("rojo si la página lanza una excepción no capturada", () => {
    const resultado = evaluarLanding(landing, observacionVerde({ excepciones: ["TypeError en el submit"], posts: 2 }), {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("TypeError en el submit");
  });

  it("rojo si ninguna respuesta trae lead_id", () => {
    const observacion = observacionVerde({ posts: 2 });
    observacion.peticiones[0].cuerpo = { ok: true };
    const resultado = evaluarLanding(landing, observacion, {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("lead_id");
  });

  it("rojo si /api/lead responde con error", () => {
    const observacion = observacionVerde({ posts: 2 });
    observacion.peticiones[0].status = 500;
    const resultado = evaluarLanding(landing, observacion, {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("500");
  });

  it("rojo si el número de peticiones no es el de los pasos declarados", () => {
    const resultado = evaluarLanding(landing, observacionVerde(), {});
    expect(resultado.causas.join(" ")).toContain("2");
  });

  it("rojo si la fila no aparece en la hoja cuando hay credenciales", () => {
    const resultado = evaluarLanding(landing, observacionVerde({ posts: 2 }), {
      hoja: { estado: "ausente", motivo: "no está el ID" },
    });
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("hoja");
  });

  it("rojo si el arnés no pudo completar el recorrido, con su causa", () => {
    const resultado = evaluarLanding(landing, observacionVerde({ fallo: "campo no encontrado: #kp-lead-moratalaz-hero-nombre" }), {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas[0]).toContain("#kp-lead-moratalaz-hero-nombre");
  });

  it("una opcional con su razón escrita se marca roja sin dejar de ser opcional", () => {
    const pausada = landingSintetica({
      opcional: true,
      razonOpcional: "campaña pausada desde enero; la landing no está en uso",
    });
    const resultado = evaluarLanding(pausada, observacionVerde({ status: 500 }), {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.opcional).toBe(true);
  });

  it("marcar «opcional» sin razón escrita no exime: sigue contando como obligatoria", () => {
    const sinRazon = landingSintetica({ opcional: true });
    const resultado = evaluarLanding(sinRazon, observacionVerde({ status: 500 }), {});
    expect(resultado.estado).toBe("rojo");
    expect(resultado.opcional).toBe(false);
    expect(codigoSalida([{ landing: sinRazon, evaluacion: resultado }])).toBe(1);
  });
});

describe("sustituirTelefono · cada corrida usa un teléfono propio", () => {
  it("cambia el marcador por el teléfono de la corrida", () => {
    const campos = [{ sel: "#tel", valor: "{{TELEFONO}}" }, { sel: "#nombre", valor: "SMOKE QA" }];
    const resueltos = sustituirTelefono(campos, "600123456");
    expect(resueltos[0].valor).toBe("600123456");
    expect(resueltos[1].valor).toBe("SMOKE QA");
  });

  it("no muta la configuración original", () => {
    const campos = [{ sel: "#tel", valor: "{{TELEFONO}}" }];
    sustituirTelefono(campos, "600123456");
    expect(campos[0].valor).toBe("{{TELEFONO}}");
  });
});

describe("evaluarLanding · identidad del alta", () => {
  const landing = landingPorClave("kp-moratalaz");
  const sinId = () => {
    const observacion = observacionVerde({ posts: 2 });
    for (const post of observacion.peticiones) post.cuerpo = { ok: true, redirect: "/gracias?lead_ok=1" };
    return observacion;
  };

  it("en producción, sin lead_id pero con la fila localizada, el alta está identificada", () => {
    const resultado = evaluarLanding(landing, sinId(), { hoja: { estado: "encontrada", fila: 9 }, local: false });
    expect(resultado.estado).toBe("verde");
    expect(resultado.notas.join(" ")).toContain("fila 9");
  });

  it("en producción, sin lead_id y sin poder leer la hoja, se anota (Q2B)", () => {
    const resultado = evaluarLanding(landing, sinId(), {
      hoja: { estado: "no-verificable", motivo: "sin credenciales" },
      local: false,
    });
    expect(resultado.estado).toBe("verde");
    expect(resultado.notas.join(" ")).toContain("sin credenciales");
  });
});

describe("evaluarLanding · el envío no se duplica", () => {
  const landing = landingPorClave("kp-moratalaz");
  const conEnvio = (envio) => observacionVerde({ posts: 2, envio });

  it("verde si el botón queda deshabilitado, con aria-busy y «Enviando…», y el segundo intento no abre otro POST", () => {
    const resultado = evaluarLanding(
      landing,
      conEnvio({
        boton: { deshabilitado: true, ariaBusy: "true", etiqueta: "Enviando…" },
        altasAntes: 1,
        altasDespues: 1,
      }),
      {},
    );
    expect(resultado.causas).toEqual([]);
    expect(resultado.estado).toBe("verde");
  });

  it("rojo si el botón no se deshabilita mientras envía", () => {
    const resultado = evaluarLanding(
      landing,
      conEnvio({ boton: { deshabilitado: false, ariaBusy: "true", etiqueta: "Enviando…" }, altasAntes: 1, altasDespues: 1 }),
      {},
    );
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("no se deshabilita");
  });

  it("rojo si no marca aria-busy cuando la landing lo declara", () => {
    const resultado = evaluarLanding(
      landing,
      conEnvio({ boton: { deshabilitado: true, ariaBusy: null, etiqueta: "Enviando…" }, altasAntes: 1, altasDespues: 1 }),
      {},
    );
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("aria-busy");
  });

  it("rojo si la etiqueta del botón no es la declarada", () => {
    const resultado = evaluarLanding(
      landing,
      conEnvio({ boton: { deshabilitado: true, ariaBusy: "true", etiqueta: "Enviar" }, altasAntes: 1, altasDespues: 1 }),
      {},
    );
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("Enviando…");
  });

  it("rojo si el segundo intento abre otra alta", () => {
    const resultado = evaluarLanding(
      landing,
      conEnvio({
        boton: { deshabilitado: true, ariaBusy: "true", etiqueta: "Enviando…" },
        altasAntes: 1,
        altasDespues: 2,
      }),
      {},
    );
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("segundo clic");
  });
});

describe("esBaseLocal · contra qué se está corriendo", () => {
  it("localhost y 127.0.0.1 son local", () => {
    expect(esBaseLocal("http://localhost:4321")).toBe(true);
    expect(esBaseLocal("http://127.0.0.1:5000")).toBe(true);
  });

  it("el host de producción no es local", () => {
    expect(esBaseLocal("https://kp-dental.publiparadentistas.com")).toBe(false);
  });
});

describe("evaluarLanding · el id de la fila en local", () => {
  const landing = landingPorClave("kp-moratalaz");
  const sinId = () => {
    const observacion = observacionVerde({ posts: 2 });
    for (const post of observacion.peticiones) post.cuerpo = { ok: true, redirect: "/gracias?lead_ok=1" };
    return observacion;
  };

  it("en local el mock del backend no da id: se anota, no se da por roto", () => {
    const resultado = evaluarLanding(landing, sinId(), { local: true });
    expect(resultado.estado).toBe("verde");
    expect(resultado.notas.join(" ")).toContain("lead_id");
  });

  it("en producción, sin id, es rojo", () => {
    const resultado = evaluarLanding(landing, sinId(), { local: false });
    expect(resultado.estado).toBe("rojo");
    expect(resultado.causas.join(" ")).toContain("lead_id");
  });
});

describe("explicarFalloDeDestino · el rojo dice qué pasó, no sólo dónde acabó", () => {
  const ESPERA = "/gracias?lead_ok=1";
  const EN_FINANCIACION = "https://kp-dental.publiparadentistas.com/moratalaz-financiacion";
  const alta = (extra = {}) =>
    ({
      url: "/api/lead",
      metodo: "POST",
      status: 200,
      cuerpo: { ok: true, redirect: ESPERA, lead_id: "kp-1" },
      ...extra,
    });

  it("nombra el destino declarado y la URL final: el destino se sigue exigiendo", () => {
    const texto = explicarFalloDeDestino({ espera: ESPERA, urlFinal: EN_FINANCIACION, peticiones: [alta()] });
    expect(texto).toContain(ESPERA);
    expect(texto).toContain(EN_FINANCIACION);
  });

  it("un POST rechazado se nombra con su código y con el error que devolvió el servidor", () => {
    const texto = explicarFalloDeDestino({
      espera: ESPERA,
      urlFinal: EN_FINANCIACION,
      peticiones: [alta({ status: 502, cuerpo: { ok: false, error: "sheets_unavailable" } })],
    });
    expect(texto).toContain("respondió 502");
    expect(texto).toContain("sheets_unavailable");
  });

  it("un 200 con ok:false también se distingue de «no navegó»", () => {
    const texto = explicarFalloDeDestino({
      espera: ESPERA,
      urlFinal: EN_FINANCIACION,
      peticiones: [alta({ cuerpo: { ok: false, error: "requiere_consentimiento" } })],
    });
    expect(texto).toContain("ok:false");
    expect(texto).toContain("requiere_consentimiento");
  });

  it("si el servidor pidió otro destino, se dice cuál", () => {
    const texto = explicarFalloDeDestino({
      espera: ESPERA,
      urlFinal: EN_FINANCIACION,
      peticiones: [alta({ cuerpo: { ok: true, redirect: "/gracias-financiacion?lead_ok=1" } })],
    });
    expect(texto).toContain("/gracias-financiacion?lead_ok=1");
    expect(texto).toContain("no es el destino declarado");
  });

  it("un alta correcta que no navegó se dice tal cual, sin inventar una causa", () => {
    const texto = explicarFalloDeDestino({ espera: ESPERA, urlFinal: EN_FINANCIACION, peticiones: [alta()] });
    expect(texto).toContain("respondió ok");
    expect(texto).toContain("no navegó");
  });

  it("sin ninguna petición lo dice, y añade el envío nativo cuando los campos viajaron en la URL", () => {
    const sinPeticion = explicarFalloDeDestino({ espera: ESPERA, urlFinal: EN_FINANCIACION, peticiones: [] });
    expect(sinPeticion).toContain("no salió ninguna petición a /api/lead");
    const nativo = explicarFalloDeDestino({
      espera: ESPERA,
      urlFinal: `${EN_FINANCIACION}?objetivo=recuperar&forma_pago=pago-unico`,
      peticiones: [],
      envioNativo: true,
    });
    expect(nativo).toContain("envío nativo");
    expect(nativo).toContain("forma_pago=pago-unico");
  });

  it("incluye el mensaje que el formulario muestra al usuario", () => {
    const texto = explicarFalloDeDestino({
      espera: ESPERA,
      urlFinal: EN_FINANCIACION,
      peticiones: [alta({ status: 400, cuerpo: { ok: false, error: "invalid_phone" } })],
      alerta: "Revisa el teléfono: usa solo números (6 a 15 dígitos).",
    });
    expect(texto).toContain("Revisa el teléfono");
  });
});

describe("el hook que se instala en cada documento", () => {
  it("compila: un error de sintaxis aquí dejaría el arnés ciego y todas las landings en rojo", () => {
    expect(() => new Function(FUENTE_INICIAL)).not.toThrow();
  });

  it("instala el estado antes de que corra cualquier script de la página", () => {
    expect(FUENTE_INICIAL).toContain("window.__egoSmoke = estado");
    expect(FUENTE_INICIAL).toContain("console.error = function");
    expect(FUENTE_INICIAL).toContain('addEventListener("unhandledrejection"');
    expect(FUENTE_INICIAL).toContain("window.fetch = async function");
  });
});

describe("altaEnMemoria · la hoja sólo se puede verificar si el alta fue real", () => {
  it("detecta el mock del backend (SHEETS_MOCK=1 o desarrollo sin credenciales)", () => {
    expect(altaEnMemoria([{ url: "/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "x", mock: true } }])).toBe(true);
  });

  it("un alta real no es mock", () => {
    expect(altaEnMemoria([{ url: "/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "x" } }])).toBe(false);
  });

  it("una respuesta que no es de /api/lead no cuenta", () => {
    expect(altaEnMemoria([{ url: "/api/otra", metodo: "POST", status: 200, cuerpo: { mock: true } }])).toBe(false);
  });
});

describe("resumen y código de salida", () => {
  const verde = () =>
    evaluarLanding(landingPorClave("goi-estetica"), observacionVerde({ urlFinal: "/gracias?lead_ok=1" }), {
      hoja: { estado: "encontrada", fila: 42 },
    });

  it("el resumen nombra cada landing con su estado y la fila de prueba para limpiarla a mano", () => {
    const lineas = resumir([
      { landing: landingPorClave("goi-estetica"), evaluacion: verde(), leadId: "smoke-1", telefono: "600111222" },
    ]);
    const texto = lineas.join("\n");
    expect(texto).toContain("goi-estetica");
    expect(texto).toContain("verde");
    expect(texto).toContain("smoke-1");
    expect(texto).toContain("600111222");
  });

  it("no anuncia fila de prueba cuando no se escribió ninguna (local o mock)", () => {
    const evaluacion = evaluarLanding(landingPorClave("goi-estetica"), observacionVerde({ urlFinal: "/gracias?lead_ok=1" }), {
      hoja: { estado: "no-verificable", motivo: "corrida local" },
    });
    const texto = resumir([{ landing: landingPorClave("goi-estetica"), evaluacion, leadId: null, telefono: "600111222" }]).join("\n");
    expect(texto).not.toContain("fila de prueba");
  });

  it("si hubo id pero no se escribió fila (local), habla de alta y no de fila", () => {
    const evaluacion = evaluarLanding(landingPorClave("lahera-impl"), observacionVerde({ urlFinal: "/preguntas?lead_id=abc" }), {
      hoja: { estado: "no-verificable", motivo: "corrida local" },
    });
    const texto = resumir([{ landing: landingPorClave("lahera-impl"), evaluacion, leadId: "ld-q-1", telefono: "600111222" }]).join("\n");
    expect(texto).toContain("alta de prueba");
    expect(texto).toContain("ld-q-1");
    expect(texto).not.toContain("fila de prueba");
  });

  it("sale con 0 cuando todo está verde", () => {
    expect(codigoSalida([{ landing: landingPorClave("goi-estetica"), evaluacion: verde() }])).toBe(0);
  });

  it("sale con 1 cuando una landing obligatoria está roja", () => {
    const rojo = evaluarLanding(landingPorClave("goi-estetica"), observacionVerde({ status: 500 }), {});
    expect(codigoSalida([{ landing: landingPorClave("goi-estetica"), evaluacion: rojo }])).toBe(1);
  });

  it("sale con 0 cuando la única roja es una opcional con su razón escrita (caso sintético)", () => {
    const pausada = landingSintetica({
      opcional: true,
      razonOpcional: "campaña pausada desde enero; la landing no está en uso",
    });
    const rojoOpcional = evaluarLanding(pausada, observacionVerde({ status: 500 }), {});
    expect(codigoSalida([{ landing: pausada, evaluacion: rojoOpcional }])).toBe(0);
  });

  it("sale con 1 si Trinidad se rompe: ya no es opcional", () => {
    const trinidad = landingPorClave("trinidad-sonrisa");
    const rojo = evaluarLanding(trinidad, observacionVerde({ status: 500 }), {});
    expect(rojo.estado).toBe("rojo");
    expect(rojo.opcional).toBe(false);
    expect(codigoSalida([{ landing: trinidad, evaluacion: rojo }])).toBe(1);
  });

  it("el resumen no marca «(opcional)» a Trinidad, que cuenta como obligatoria", () => {
    const trinidad = landingPorClave("trinidad-sonrisa");
    const evaluacion = evaluarLanding(
      trinidad,
      observacionVerde({ urlFinal: "/preguntas?lead_id=ld-t-1", pixelEventos: [] }),
      { hoja: { estado: "no-verificable", motivo: "sin credenciales" } },
    );
    expect(evaluacion.estado).toBe("verde");
    const texto = resumir([{ landing: trinidad, evaluacion }]).join("\n");
    expect(texto).toContain("trinidad-sonrisa");
    expect(texto).toContain(" · verde");
    expect(texto).not.toContain("(opcional)");
  });

  describe("píxel de Meta", () => {
    it("es rojo si la landing debía convertir y no disparó user_lead", () => {
      const evaluacion = evaluarLanding(
        landingPorClave("goi-estetica"),
        observacionVerde({ pixelEventos: [{ nombre: "PageView", pagina: "/gracias" }] }),
        {},
      );
      expect(evaluacion.estado).toBe("rojo");
      expect(evaluacion.causas.join(" ")).toContain("no se disparó el evento «user_lead»");
      expect(evaluacion.causas.join(" ")).toContain("disparó: PageView");
    });

    it("es rojo si disparó un evento que la landing prohíbe", () => {
      const evaluacion = evaluarLanding(
        landingPorClave("trinidad-sonrisa"),
        observacionVerde({ pixelEventos: [{ nombre: "user_lead", pagina: "/preguntas" }] }),
        {},
      );
      expect(evaluacion.estado).toBe("rojo");
      expect(evaluacion.causas.join(" ")).toContain("se disparó el evento «user_lead» del píxel y no debía");
    });

    it("es verde cuando el evento esperado está y el prohibido no", () => {
      const evaluacion = evaluarLanding(
        landingPorClave("goi-estetica"),
        observacionVerde({ pixelEventos: [{ nombre: "PageView", pagina: "/gracias" }, { nombre: "user_lead", pagina: "/gracias" }] }),
        {},
      );
      expect(evaluacion.estado).toBe("verde");
      expect(evaluacion.notas.join(" ")).toContain("píxel: user_lead");
    });

    it("acepta la marca con nombres sueltos, no sólo objetos", () => {
      const evaluacion = evaluarLanding(
        landingPorClave("goi-estetica"),
        observacionVerde({ pixelEventos: ["user_lead"] }),
        {},
      );
      expect(evaluacion.estado).toBe("verde");
    });

    it("una landing sin eventos exigidos no se queja aunque no dispare nada", () => {
      const evaluacion = evaluarLanding(
        landingPorClave("lahera-impl"),
        observacionVerde({ urlFinal: "/preguntas?lead_id=ld-q-1", pixelEventos: [] }),
        {},
      );
      expect(evaluacion.estado).toBe("verde");
    });
  });
});

describe("la fila de la hoja · cada campo en SU columna", () => {
  const CABECERA = ["ID", "SLUG", "FECHA", "NOMBRE", "TELEFONO", "EMAIL"];
  const CAMPOS = [
    { sel: 'input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
    { sel: 'input[name="telefono"]', columna: "TELEFONO", valor: "+34 600 111 222" },
    { sel: 'input[name="email"]', columna: "EMAIL", valor: "smoke@example.com" },
  ];
  const fila = (nombre, telefono, email) => ["ld-1", "impl", "06/12/2026 02:15", nombre, telefono, email];

  it("una fila alineada pasa", () => {
    expect(
      compruebaColumnas({
        cabecera: CABECERA,
        valores: fila("SMOKE QA", "+34 600 111 222", "smoke@example.com"),
        campos: CAMPOS,
      }),
    ).toEqual([]);
  });

  it("una fila corrida una columna se denuncia, aunque la fila exista", () => {
    // El caso real de Lahera: el :append escribió la fila entera en B en vez de A.
    const corrida = ["", "ld-1", "impl", "06/12/2026 02:15", "SMOKE QA", "+34 600 111 222"];
    const fallos = compruebaColumnas({ cabecera: CABECERA, valores: corrida, campos: CAMPOS });
    expect(fallos.length).toBeGreaterThan(0);
    expect(fallos.join(" ")).toContain("NOMBRE");
  });

  it("el teléfono se compara sin prefijo ni formato", () => {
    expect(
      compruebaColumnas({
        cabecera: CABECERA,
        valores: fila("SMOKE QA", "600111222", "smoke@example.com"),
        campos: CAMPOS,
      }),
    ).toEqual([]);
  });

  it("si la hoja no tiene la columna, se dice cuál falta", () => {
    const fallos = compruebaColumnas({
      cabecera: ["ID", "SLUG", "NOMBRE", "TELEFONO"],
      valores: ["ld-1", "impl", "SMOKE QA", "600111222"],
      campos: CAMPOS,
    });
    expect(fallos).toHaveLength(1);
    expect(fallos[0]).toContain("EMAIL");
  });

  it("un campo sin columna declarada no inventa comprobación", () => {
    expect(
      compruebaColumnas({
        cabecera: CABECERA,
        valores: fila("SMOKE QA", "600111222", ""),
        campos: [{ sel: 'input[name="hijo"]', valor: "Smoke 9 años" }],
      }),
    ).toEqual([]);
  });

  it("la variante REEMPLAZA los campos del alta: si no declara el email, no se exige", () => {
    // Es el caso de `email-vacio`: la variante no rellena el email a propósito.
    const landing = {
      campos: [
        { sel: 'input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" },
        { sel: 'input[name="email"]', columna: "EMAIL", valor: "smoke@example.com" },
      ],
    };
    const variante = { campos: [{ sel: 'input[name="nombre"]', columna: "NOMBRE", valor: "SMOKE QA" }] };
    expect(camposEsperados(landing, variante).map((campo) => campo.columna)).toEqual(["NOMBRE"]);
  });

  it("el teléfono de prueba se compara con el móvil real de la corrida, no con el marcador", () => {
    const landing = {
      campos: [{ sel: 'input[name="telefono"]', columna: "TELEFONO", valor: "{{TELEFONO}}" }],
    };
    expect(camposEsperados(landing, null, "+34 600 385 484")[0].valor).toBe("+34 600 385 484");
    expect(
      compruebaColumnas({
        cabecera: ["TELEFONO"],
        valores: ["+34 600 385 484"],
        campos: camposEsperados(landing, null, "600385484"),
      }),
    ).toEqual([]);
  });

  it("la variante manda sobre la landing cuando repite el selector", () => {
    const landing = { campos: [{ sel: 'input[name="email"]', columna: "EMAIL", valor: "smoke@example.com" }] };
    const variante = { campos: [{ sel: 'input[name="email"]', columna: "EMAIL", valor: "" }] };
    expect(camposEsperados(landing, variante)).toEqual([{ sel: 'input[name="email"]', columna: "EMAIL", valor: "" }]);
    expect(
      compruebaColumnas({
        cabecera: CABECERA,
        valores: fila("SMOKE QA", "600111222", ""),
        campos: camposEsperados(landing, variante),
      }),
    ).toEqual([]);
  });
});

/*
 * S6 · la fila de prueba no se queda a la vista de la clínica.
 *
 * El smoke escribe filas «SMOKE QA» en la hoja REAL y la limpieza las borra en
 * la corrida siguiente: mientras tanto, la clínica las ve en su cola de trabajo.
 * El arnés las oculta en cuanto comprueba que están escritas, y ocultar no
 * cambia nada de lo que el smoke comprueba (la fila sigue existiendo y se sigue
 * leyendo por columna).
 */
describe("las filas de prueba se ocultan en cuanto se escriben", () => {
  const HOJA = { id: "1rx9kyOhd6Rv8gg_BVhO3S5zvN95HYpCjwMK6C3nOE4U", tab: "LEADS" };
  const GID = 1684738129;

  /**
   * Doble de Sheets: metadatos (título → sheetId) y `spreadsheets:batchUpdate`.
   * `ocultarFalla` responde 403 al ocultado, como un permiso que no llega.
   */
  function dobleDeSheets({ ocultarFalla = false } = {}) {
    const peticiones = [];
    const fetchFn = async (url, init = {}) => {
      peticiones.push({
        url: String(url),
        metodo: init.method ?? "GET",
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (String(url).includes("fields=")) {
        return Response.json({ sheets: [{ properties: { title: HOJA.tab, sheetId: GID } }] });
      }
      if (ocultarFalla) return new Response("forbidden", { status: 403 });
      return Response.json({ spreadsheetId: HOJA.id, replies: [{}] });
    };
    const ocultados = () =>
      peticiones.filter((peticion) =>
        (peticion.body?.requests ?? []).some((peticion) => peticion.updateDimensionProperties),
      );
    return { fetchFn, peticiones, ocultados };
  }

  it("oculta la fila con el sheetId REAL de la pestaña, no con uno inventado", async () => {
    const doble = dobleDeSheets();

    const resultado = await ocultarFila({ token: "tok", hoja: HOJA, fila: 47, fetchFn: doble.fetchFn });

    expect(resultado.estado).toBe("oculta");
    const [peticion] = doble.ocultados();
    expect(peticion.url).toContain(":batchUpdate");
    const rango = peticion.body.requests[0].updateDimensionProperties;
    expect(rango.range).toEqual({ sheetId: GID, dimension: "ROWS", startIndex: 46, endIndex: 47 });
    // `hiddenByUser` viaja en `properties` (es un campo de DimensionProperties)
    // y `fields` acota la actualización a esa sola propiedad: nada de formato.
    expect(rango.properties).toEqual({ hiddenByUser: true });
    expect(rango.fields).toBe("hiddenByUser");
  });

  it("una petición de ocultar por cada fila escrita; los títulos se leen una sola vez", async () => {
    const doble = dobleDeSheets();
    const gids = new Map();

    for (const fila of [12, 13, 14]) {
      await ocultarFila({ token: "tok", hoja: HOJA, fila, fetchFn: doble.fetchFn, gids });
    }

    expect(doble.ocultados()).toHaveLength(3);
    expect(doble.peticiones.filter((peticion) => peticion.url.includes("fields="))).toHaveLength(1);
    // Cada fila se oculta por su índice: la 12 no tapa la 14.
    expect(
      doble.ocultados().map((peticion) => peticion.body.requests[0].updateDimensionProperties.range.startIndex),
    ).toEqual([11, 12, 13]);
  });

  it("si el ocultado falla, se avisa y la corrida sigue: la fila se verifica igual", async () => {
    const doble = dobleDeSheets({ ocultarFalla: true });

    const resultado = await ocultarFila({ token: "tok", hoja: HOJA, fila: 8, fetchFn: doble.fetchFn });

    expect(resultado.estado).toBe("no-oculta");
    expect(resultado.motivo).toContain("403");
  });

  it("sin token de escritura tampoco es un fallo de la landing: se dice y se sigue", async () => {
    const doble = dobleDeSheets();

    const resultado = await ocultarFila({ token: undefined, hoja: HOJA, fila: 8, fetchFn: doble.fetchFn });

    expect(resultado.estado).toBe("no-oculta");
    expect(resultado.motivo).toContain("sin token");
    expect(doble.ocultados()).toHaveLength(0);
  });

  it("una fila que no está en la hoja no se oculta (no hay nada que tapar)", async () => {
    const doble = dobleDeSheets();

    const resultado = await ocultarFila({ token: "tok", hoja: { id: HOJA.id, tab: "OTRA" }, fila: 3, fetchFn: doble.fetchFn });

    expect(resultado.estado).toBe("no-oculta");
    expect(resultado.motivo).toContain("OTRA");
    expect(doble.ocultados()).toHaveLength(0);
  });

  it("el veredicto no cambia: fila encontrada y oculta sigue en verde, con la nota", () => {
    const encontrada = { estado: "encontrada", fila: 47, ocultado: { estado: "oculta" } };
    const evaluacion = evaluarLanding(landingPorClave("goi-estetica"), observacionVerde(), { hoja: encontrada });
    expect(evaluacion.estado).toBe("verde");
    expect(evaluacion.notas.join(" ")).toContain("oculta");
  });

  it("un ocultado fallido se avisa en las notas y NO cambia el veredicto", () => {
    const encontrada = {
      estado: "encontrada",
      fila: 47,
      ocultado: { estado: "no-oculta", motivo: "Sheets respondió HTTP 403 al ocultar" },
    };
    const evaluacion = evaluarLanding(landingPorClave("goi-estetica"), observacionVerde(), { hoja: encontrada });
    expect(evaluacion.estado).toBe("verde");
    expect(evaluacion.causas).toEqual([]);
    expect(evaluacion.notas.join(" ")).toContain("no se pudo ocultar");
    expect(evaluacion.notas.join(" ")).toContain("403");
  });

  it("también las variantes: la fila de una variante se oculta sin tocar su veredicto", () => {
    const landing = landingPorClave("goi-estetica");
    const variante = landing.variantes[0];
    const encontrada = { estado: "encontrada", fila: 12, ocultado: { estado: "oculta" } };
    const evaluacion = evaluarVariante(landing, variante, observacionVerde(), { hoja: encontrada, telefono: "600111222" });
    expect(evaluacion.estado).toBe("verde");
    expect(evaluacion.notas.join(" ")).toContain("oculta");
  });
});

describe("la fila se identifica por su ID, no por estar en cualquier celda", () => {
  const FILAS = [
    ["ID", "SLUG", "FECHA", "NOMBRE", "TELEFONO"],
    ["ld-1", "impl", "06/12/2026 02:15", "Ana", "600111222"],
    ["", "ld-2", "impl", "06/12/2026 02:20", "Luis"],
  ];

  it("con el ID en su columna, la fila se encuentra", () => {
    expect(buscaFila(FILAS, { leadId: "ld-1", columnaId: "ID" })).toMatchObject({
      estado: "encontrada",
      fila: 2,
      por: "lead_id",
    });
  });

  it("si el ID está en otra columna, la fila está corrida y se dice cuál es su columna", () => {
    // El caso real de GOI: el ID caía bajo SLUG.
    const corrida = buscaFila(FILAS, { leadId: "ld-2", columnaId: "ID" });
    expect(corrida.estado).toBe("corrida");
    expect(corrida.fila).toBe(3);
    expect(corrida.motivo).toContain("«ID»");
  });

  it("sin columna de ID declarada NO se busca en cualquier celda: es no verificable", () => {
    // El atajo viejo convertía una fila corrida en verde. Ahora la ausencia de
    // `columnaId` se dice y no se finge una comprobación que no existe.
    const resultado = buscaFila(FILAS, { leadId: "ld-2" });
    expect(resultado.estado).toBe("no-verificable");
    expect(resultado.motivo).toContain("columnaId");
  });
});

/**
 * Sincronización de campos: lo que la entrada DECLARA frente a lo que el
 * formulario ES, en las dos direcciones.
 *
 * Nació del otro lado del respaldo de existencia: una entrada puede declarar un
 * campo que ya no está, o la landing puede ganar un campo que nadie declaró y el
 * smoke seguiría en verde. Los dos casos son el mismo fallo —el config y la
 * página cuentan historias distintas— y los dos frenan el despliegue.
 *
 * `presentes` son los nombres de los campos de DATO visibles que el arnés
 * enumera en la página; `todos`, todos los nombres del formulario (incluidos los
 * ocultos), que es donde se comprueba que un ignorado declarado sigue existiendo.
 */
describe("compruebaCampos · lo declarado y lo que la landing es, en las dos direcciones", () => {
  const FORM = "#form-de-prueba";
  const declarado = (name, extra = {}) => ({ sel: `${FORM} input[name="${name}"]`, name, existe: true, ...extra });
  const base = {
    formulario: FORM,
    declarados: [declarado("nombre"), declarado("telefono")],
    presentes: ["nombre", "telefono"],
    todos: ["nombre", "telefono", "hp"],
    integrados: [],
  };

  it("si el formulario es el declarado, no hay ninguna causa", () => {
    expect(compruebaCampos(base)).toEqual([]);
  });

  it("un campo declarado que ya no existe es rojo, con su sel y su name", () => {
    const causas = compruebaCampos({
      ...base,
      declarados: [
        declarado("nombre"),
        declarado("telefono"),
        { sel: `${FORM} input[name="email"]`, name: "email", existe: false },
      ],
    });
    const texto = causas.join(" ");
    expect(texto).toContain(`${FORM} input[name="email"]`);
    expect(texto).toContain('name "email"');
  });

  it("un campo declarado por su id (sin name en el selector) que falta se nombra con su sel", () => {
    const causas = compruebaCampos({
      ...base,
      declarados: [{ sel: "#tf-1-nombre", name: null, existe: false }],
      presentes: [],
    });
    expect(causas.join(" ")).toContain("#tf-1-nombre");
  });

  it("un campo presente que la entrada no declara es rojo, y dice el name que sobra", () => {
    const causas = compruebaCampos({ ...base, presentes: ["nombre", "telefono", "cupon"] });
    expect(causas).toHaveLength(1);
    expect(causas[0]).toContain('"cupon"');
    expect(causas[0]).toContain("sobra");
  });

  it("un campo ignorado y declarado en la entrada no es un sobrante", () => {
    const causas = compruebaCampos({
      ...base,
      presentes: ["nombre", "telefono", "cupon"],
      todos: [...base.todos, "cupon"],
      integrados: [{ name: "cupon", razon: "lo añade una integración de descuentos" }],
    });
    expect(causas).toEqual([]);
  });

  it("un ignorado que desaparece del formulario también es rojo", () => {
    const causas = compruebaCampos({
      ...base,
      integrados: [{ name: "cupon", razon: "lo añade una integración de descuentos" }],
    });
    const texto = causas.join(" ");
    expect(texto).toContain('"cupon"');
    expect(texto).toContain("integrados");
  });

  it("un ignorado sin razón escrita no vale: el config no puede ignorar a ciegas", () => {
    const causas = compruebaCampos({
      ...base,
      todos: [...base.todos, "cupon"],
      integrados: [{ name: "cupon" }],
    });
    expect(causas.join(" ")).toContain("razón");
  });

  it("el honeypot no es un dato del paciente: se escribe a ciegas y no se exige ni sobra", () => {
    // Declarado con `accion: "fijar"` y sin `name` resuelto (vive en un
    // contenedor oculto): no aparece en los visibles y aun así no es un rojo.
    const causas = compruebaCampos({
      ...base,
      declarados: [...base.declarados, { sel: `${FORM} input[name="hp"]`, name: null, existe: false, accion: "fijar" }],
    });
    expect(causas).toEqual([]);
  });

  it("un campo que la entrada declara en otra variante no es un sobrante", () => {
    // `email-vacio` deja el email sin rellenar a propósito: el campo está en el
    // formulario y lo declara la landing, así que no sobra. En este paso no se
    // exige (`exige: false`), pero cuenta como declarado.
    const causas = compruebaCampos({
      ...base,
      declarados: [
        ...base.declarados,
        { sel: `${FORM} input[name="email"]`, name: "email", existe: true, exige: false },
      ],
      presentes: ["nombre", "telefono", "email"],
      todos: [...base.todos, "email"],
    });
    expect(causas).toEqual([]);
  });

  it("los campos del paso 2 se comprueban con los nombres de su propio formulario", () => {
    const causas = compruebaCampos({
      formulario: "#navidad-questions",
      declarados: [declarado("forma_pago"), declarado("objetivo")],
      presentes: ["forma_pago", "objetivo"],
      todos: ["forma_pago", "objetivo"],
    });
    expect(causas).toEqual([]);
  });
});

/**
 * El rojo del destino tiene que nombrar las dos rutas: la que el flujo declara y
 * la que la landing alcanzó. «La URL final no es la esperada» obligaba a abrir el
 * config para saber qué se esperaba.
 */
describe("el rojo del destino nombra las dos rutas", () => {
  it("en la landing: «el flujo declara /preguntas y la landing llevó a /preguntas2»", () => {
    const landing = landingSintetica({ ruta: "/impl", espera: "/preguntas?lead_id=" });
    const observacion = observacionVerde({ urlFinal: "https://sintetica.example/preguntas2?lead_id=abc" });
    const texto = evaluarLanding(landing, observacion, {}).causas.join(" ");
    expect(texto).toContain("el flujo declara /preguntas?lead_id=");
    expect(texto).toContain("la landing llevó a https://sintetica.example/preguntas2?lead_id=abc");
  });

  it("en una variante, con su prefijo y sin perder el destino declarado", () => {
    const landing = landingPorClave("lahera-impl");
    const variante = landing.variantes.find((candidata) => candidata.nombre === "preguntas-califica");
    const observacion = observacionVerde({ urlFinal: "https://lahera-dental.publiparadentistas.com/preguntas2" });
    const texto = evaluarVariante(landing, variante, observacion, {}).causas.join(" ");
    expect(texto).toContain(`el flujo declara ${variante.espera}`);
    expect(texto).toContain("la landing llevó a https://lahera-dental.publiparadentistas.com/preguntas2");
  });

  it("cuando el recorrido no llega, el arnés también nombra las dos", () => {
    const texto = explicarFalloDeDestino({
      espera: "/preguntas?lead_id=",
      urlFinal: "https://x.example/preguntas2?lead_id=abc",
      peticiones: [],
    });
    expect(texto).toContain("el flujo declara /preguntas?lead_id=");
    expect(texto).toContain("la landing llevó a https://x.example/preguntas2?lead_id=abc");
  });
});

describe("camposDeLaEntrada · lo que la entrada declara, en cualquier paso o variante", () => {
  it("incluye los campos que sólo declara una variante (el email de `email-vacio`)", () => {
    const landing = landingPorClave("goi-estetica");
    const variante = landing.variantes.find((candidata) => candidata.nombre === "email-vacio");
    const declaraEmail = (campos) => campos.some((campo) => /name="email"/.test(String(campo.sel ?? "")));
    expect(declaraEmail(variante.campos)).toBe(false);
    expect(declaraEmail(camposDeLaEntrada(landing.formulario))).toBe(true);
  });

  it("incluye los campos de la continuación y de los pasos de las variantes", () => {
    const landing = landingPorClave("kp-moratalaz");
    const sels = camposDeLaEntrada(landing.formulario).map((campo) => campo.sel);
    expect(sels).toContain('#kp-lead-moratalaz-hero-form input[name="nombre"]');
    expect(sels.some((sel) => String(sel).includes('name="forma_pago"'))).toBe(true);
  });

  it("un formulario que no es de ninguna entrada no declara nada", () => {
    expect(camposDeLaEntrada("#formulario-que-no-existe")).toEqual([]);
  });
});

describe("integradosDeFormulario · cada formulario de la entrada conoce sus ignorados", () => {
  it("los formularios de una landing resuelven a los ignorados que esa entrada declara", () => {
    for (const landing of LANDINGS) {
      const formularios = new Set([
        landing.formulario,
        landing.continuacion?.formulario,
        ...(landing.variantes ?? []).flatMap((variante) => (variante.pasos ?? []).map((paso) => paso.formulario)),
      ]);
      for (const formulario of formularios) {
        if (!formulario) continue;
        expect(integradosDeFormulario(formulario), `${landing.clave}: ${formulario}`).toEqual(landing.integrados ?? []);
      }
    }
  });

  it("un formulario que no es de ninguna landing no ignora nada", () => {
    expect(integradosDeFormulario("#formulario-que-no-existe")).toEqual([]);
  });
});
