import { describe, expect, it } from "vitest";
import { LANDINGS, landingPorClave } from "./landings.config.mjs";
import {
  codigoSalida,
  evaluarVariante,
  pasosDeVariante,
  resumir,
  telefonosDeCorrida,
} from "./plan.mjs";

/** Observación mínima de una variante, con lo que cada caso cambia. */
function observacion(extra = {}) {
  const { posts = 1, ...resto } = extra;
  return {
    status: 200,
    urlFinal: "https://kp-dental.publiparadentistas.com/gracias?lead_ok=1",
    errores: [],
    excepciones: [],
    peticiones: Array.from({ length: posts }, () => ({
      url: "https://kp-dental.publiparadentistas.com/api/lead",
      metodo: "POST",
      status: 200,
      cuerpo: { ok: true, redirect: "/gracias?lead_ok=1" },
    })),
    pixelEventos: [{ nombre: "user_lead", pagina: "/gracias" }],
    error: null,
    ...resto,
  };
}

const variante = (clave, nombre) =>
  landingPorClave(clave).variantes.find((candidata) => candidata.nombre === nombre);

describe("variantes declaradas en la configuración", () => {
  it("cada landing declara variantes con nombre propio y sin repetir", () => {
    for (const landing of LANDINGS) {
      const nombres = (landing.variantes ?? []).map((v) => v.nombre);
      expect(new Set(nombres).size, landing.clave).toBe(nombres.length);
      for (const nombre of nombres) expect(nombre.trim().length, landing.clave).toBeGreaterThan(2);
    }
  });

  it("cada variante declara destino (ruta o null), si debe escribir fila, píxel y campos con selector", () => {
    for (const landing of LANDINGS) {
      for (const v of landing.variantes ?? []) {
        const donde = `${landing.clave}/${v.nombre}`;
        expect(v.espera === null || String(v.espera).startsWith("/"), donde).toBe(true);
        expect(["si", "no"], donde).toContain(v.hoja);
        expect(Array.isArray(v.pixel?.espera), donde).toBe(true);
        expect(Array.isArray(v.pixel?.prohibe), donde).toBe(true);
        for (const campo of [...(v.campos ?? []), ...(v.continuacion?.campos ?? [])]) {
          expect(typeof campo.sel, donde).toBe("string");
          expect(campo.sel.length, donde).toBeGreaterThan(0);
        }
      }
    }
  });

  it("el honeypot se declara en las landings que de verdad tienen el campo oculto", () => {
    const conHoneypot = LANDINGS.filter((landing) =>
      (landing.variantes ?? []).some((v) => v.nombre === "honeypot"),
    ).map((landing) => landing.clave);
    expect(conHoneypot).toEqual([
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
    for (const landing of LANDINGS) {
      const honeypot = (landing.variantes ?? []).find((v) => v.nombre === "honeypot");
      if (!honeypot) continue;
      expect(honeypot.hoja, landing.clave).toBe("no");
      expect(honeypot.pixel.prohibe, landing.clave).toContain("user_lead");
      expect(honeypot.campos.some((campo) => campo.accion === "fijar"), landing.clave).toBe(true);
    }
  });

  it("las dos sedes de KP prueban la financiación que no califica para Meta", () => {
    for (const clave of ["kp-moratalaz", "kp-av-asturias"]) {
      const noCalifica = variante(clave, "financiacion-no-califica");
      expect(noCalifica.espera, clave).toBe("/gracias-financiacion?lead_ok=1");
      expect(noCalifica.hoja, clave).toBe("si");
      expect(noCalifica.pixel.prohibe, clave).toContain("user_lead");
      expect(noCalifica.continuacion.campos.some((c) => c.sel.includes('value="ahora-no"'))).toBe(true);
    }
  });
});

describe("pasosDeVariante", () => {
  it("sustituye los campos del primer paso y deja los del segundo intactos si no los declara", () => {
    const landing = landingPorClave("kp-moratalaz");
    const pasos = pasosDeVariante(landing, variante("kp-moratalaz", "email-vacio"));
    expect(pasos).toHaveLength(2);
    expect(pasos[0].campos.some((campo) => campo.sel.includes('name="email"'))).toBe(false);
    expect(pasos[1].campos).toEqual(landing.continuacion.campos);
    expect(pasos[0].espera).toBe("/moratalaz-financiacion");
    expect(pasos[1].espera).toBe("/gracias?lead_ok=1");
  });

  it("sustituye los campos del segundo paso cuando la variante los declara", () => {
    const pasos = pasosDeVariante(landingPorClave("kp-moratalaz"), variante("kp-moratalaz", "financiacion-no-califica"));
    expect(pasos[1].campos.some((campo) => campo.sel.includes('value="ahora-no"'))).toBe(true);
    expect(pasos[1].espera).toBe("/gracias-financiacion?lead_ok=1");
  });

  it("espera null en el último paso significa que la variante no exige destino", () => {
    const pasos = pasosDeVariante(landingPorClave("goi-estetica"), variante("goi-estetica", "honeypot"));
    expect(pasos).toHaveLength(1);
    expect(pasos[0].espera).toBeNull();
  });
});

describe("telefonosDeCorrida · un teléfono por envío", () => {
  it("da un teléfono distinto al camino feliz y a cada variante, todos de 9 dígitos", () => {
    const landing = landingPorClave("kp-moratalaz");
    const mapa = telefonosDeCorrida([landing], 123456);
    const todos = [mapa[landing.clave].base, ...Object.values(mapa[landing.clave].variantes)];
    expect(todos).toHaveLength(1 + landing.variantes.length);
    expect(new Set(todos).size).toBe(todos.length);
    for (const telefono of todos) expect(telefono).toMatch(/^600\d{6}$/);
  });

  it("es determinista: la misma semilla da los mismos teléfonos", () => {
    expect(telefonosDeCorrida(LANDINGS, 42)).toEqual(telefonosDeCorrida(LANDINGS, 42));
  });
});

describe("evaluarVariante · cada variante contra su propio resultado esperado", () => {
  it("verde: el honeypot de Trinidad acaba en /gracias-cordoba, sin fila y sin píxel", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("trinidad-sonrisa"),
      variante("trinidad-sonrisa", "honeypot"),
      observacion({ urlFinal: "/gracias-cordoba/", pixelEventos: [{ nombre: "PageView" }] }),
      { hoja: { estado: "ausente" } },
    );
    expect(evaluacion.causas).toEqual([]);
    expect(evaluacion.estado).toBe("verde");
    expect(evaluacion.notas.join(" ")).toContain("no escribió fila");
  });

  it("rojo: el honeypot de una landing que sí dispara user_lead, con la variante en la causa", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("lahera-impl"),
      variante("lahera-impl", "honeypot"),
      observacion({ urlFinal: "/gracias?lead_ok=1", pixelEventos: [{ nombre: "user_lead" }] }),
      { hoja: { estado: "ausente" } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("variante «honeypot»");
    expect(evaluacion.causas.join(" ")).toContain("se disparó el evento «user_lead»");
  });

  it("rojo: si la variante que no debía escribir fila la escribió", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("trinidad-sonrisa"),
      variante("trinidad-sonrisa", "honeypot"),
      observacion({ urlFinal: "/gracias-cordoba/", pixelEventos: [] }),
      { hoja: { estado: "encontrada", fila: 77 } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("escribió la fila 77");
  });

  it("verde: la financiación que no califica guarda la fila y no convierte", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "financiacion-no-califica"),
      observacion({
        posts: 2,
        urlFinal: "/gracias-financiacion?lead_ok=1",
        pixelEventos: [{ nombre: "PageView" }],
        peticiones: [
          { url: "/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "ld-1" } },
          { url: "/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, redirect: "/gracias-financiacion?lead_ok=1" } },
        ],
      }),
      { hoja: { estado: "encontrada", fila: 12 } },
    );
    expect(evaluacion.causas).toEqual([]);
    expect(evaluacion.estado).toBe("verde");
  });

  it("rojo: la financiación que no califica disparó user_lead igualmente", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "financiacion-no-califica"),
      observacion({
        posts: 2,
        urlFinal: "/gracias?lead_ok=1",
        pixelEventos: [{ nombre: "user_lead" }],
        peticiones: [
          { url: "/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, lead_id: "ld-1" } },
          { url: "/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true, redirect: "/gracias?lead_ok=1" } },
        ],
      }),
      { hoja: { estado: "encontrada", fila: 12 } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("no es la esperada por la variante");
    expect(evaluacion.causas.join(" ")).toContain("se disparó el evento «user_lead»");
  });

  it("rojo: el email vacío no escribió la fila que sí debía", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("goi-estetica"),
      variante("goi-estetica", "email-vacio"),
      observacion({ urlFinal: "/gracias?lead_ok=1" }),
      { hoja: { estado: "ausente", motivo: "no hay fila con el teléfono de prueba" } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("la fila no aparece en la hoja");
  });

  it("verde: el teléfono inválido se rechaza con 400, deja el mensaje y no sale de la landing", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "telefono-invalido"),
      observacion({
        urlFinal: "/moratalaz?test=1",
        pixelEventos: [],
        peticiones: [{ url: "/api/lead", metodo: "POST", status: 400, cuerpo: { ok: false, error: "invalid_telefono" } }],
        error: { texto: "Revisa el teléfono: usa solo números (6 a 15 dígitos)." },
      }),
      { hoja: { estado: "ausente" } },
    );
    expect(evaluacion.causas).toEqual([]);
    expect(evaluacion.estado).toBe("verde");
    expect(evaluacion.notas.join(" ")).toContain("rechazo a la vista");
  });

  it("rojo: el teléfono inválido se aceptó en vez de rechazarse", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "telefono-invalido"),
      observacion({
        urlFinal: "/moratalaz?test=1",
        pixelEventos: [],
        peticiones: [{ url: "/api/lead", metodo: "POST", status: 200, cuerpo: { ok: true } }],
        error: { texto: "Revisa el teléfono: usa solo números (6 a 15 dígitos)." },
      }),
      { hoja: { estado: "ausente" } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("en vez de rechazarse con 400");
  });

  it("rojo: el rechazo no mostró ningún mensaje", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "telefono-invalido"),
      observacion({
        urlFinal: "/moratalaz?test=1",
        pixelEventos: [],
        peticiones: [{ url: "/api/lead", metodo: "POST", status: 400, cuerpo: { ok: false } }],
        error: { texto: "" },
      }),
      { hoja: { estado: "ausente" } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("no se mostró el mensaje de rechazo");
  });

  it("rojo: tras el rechazo la página se fue a una página de gracias", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "telefono-invalido"),
      observacion({
        urlFinal: "/gracias?lead_ok=1",
        pixelEventos: [],
        peticiones: [{ url: "/api/lead", metodo: "POST", status: 400, cuerpo: { ok: false } }],
        error: { texto: "Revisa el teléfono" },
      }),
      { hoja: { estado: "ausente" } },
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas.join(" ")).toContain("no se quedó en la landing");
  });

  it("rojo: un fallo del recorrido se nombra con la variante", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "honeypot"),
      { fallo: "campo no encontrado: input[name=hp]" },
      {},
    );
    expect(evaluacion.estado).toBe("rojo");
    expect(evaluacion.causas[0]).toContain("variante «honeypot»");
  });

  it("una hoja no verificable se anota, no tumba la variante (Q2B)", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("trinidad-sonrisa"),
      variante("trinidad-sonrisa", "honeypot"),
      observacion({ urlFinal: "/gracias-cordoba/", pixelEventos: [] }),
      { hoja: { estado: "no-verificable", motivo: "sin GOOGLE_SA_JSON" } },
    );
    expect(evaluacion.estado).toBe("verde");
    expect(evaluacion.notas.join(" ")).toContain("no verificable");
  });

  it("una variante roja de una landing obligatoria tumba el código de salida", () => {
    const rojo = evaluarVariante(
      landingPorClave("lahera-impl"),
      variante("lahera-impl", "honeypot"),
      observacion({ urlFinal: "/gracias?lead_ok=1", pixelEventos: [{ nombre: "user_lead" }] }),
      { hoja: { estado: "ausente" } },
    );
    expect(codigoSalida([{ landing: landingPorClave("lahera-impl"), evaluacion: rojo }])).toBe(1);
  });
});

describe("resumen con variantes", () => {
  it("nombra la variante en su propia línea", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "honeypot"),
      observacion({ pixelEventos: [{ nombre: "PageView" }] }),
      { hoja: { estado: "ausente" } },
    );
    const texto = resumir([
      { landing: landingPorClave("kp-moratalaz"), variante: variante("kp-moratalaz", "honeypot"), evaluacion },
    ]).join("\n");
    expect(texto).toContain("kp-moratalaz · variante «honeypot»");
  });

  it("no anuncia fila de prueba cuando la variante no escribió fila", () => {
    const evaluacion = evaluarVariante(
      landingPorClave("kp-moratalaz"),
      variante("kp-moratalaz", "honeypot"),
      observacion({ pixelEventos: [] }),
      { hoja: { estado: "ausente" } },
    );
    const texto = resumir([
      {
        landing: landingPorClave("kp-moratalaz"),
        variante: variante("kp-moratalaz", "honeypot"),
        evaluacion,
        leadId: null,
        telefono: "600999999",
      },
    ]).join("\n");
    expect(texto).not.toContain("fila de prueba");
  });
});
