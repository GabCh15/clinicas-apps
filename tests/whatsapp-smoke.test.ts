/**
 * El smoke del clic de WhatsApp, sin navegador y sin hoja real.
 *
 * Se prueba la frontera que decide el veredicto: la respuesta del endpoint
 * (`recorded:true` es obligatorio), la fila de `WHATSAPP` alineada por NOMBRE de
 * cabecera y la limpieza, que sólo borra filas cuyo `LANDING` trae `test=1`.
 * Las sesiones y las hojas son dobles: aquí no se abre Playwright ni se llama a
 * Google, y por tanto no se envía ningún mensaje real de WhatsApp.
 */
import { describe, expect, it } from "vitest";
import { LANDINGS } from "../smoke/landings.config.mjs";
import { evaluarLanding } from "../smoke/plan.mjs";
import {
  CAUSAS_RECORDED_FALSE,
  buscaFilaWhatsApp,
  causasDeClicWhatsApp,
  columnasDeWhatsApp,
  consultaConMarcador,
  esClicWhatsAppDeRed,
  evaluarClicWhatsApp,
  PARAM_MARCADOR_WHATSAPP,
} from "../smoke/whatsapp.mjs";
import {
  borrarFilasVerificadas,
  columnasDeCabeceraWhatsApp,
  comprobarFilaWhatsAppSigueIgual,
  filasDePruebaWhatsApp,
} from "../smoke/limpiar-plan.mjs";

const CABECERA = ["FECHA", "LANDING", "SLUG", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM", "BOTON", "SECCION", "TEXTO"];

function fila({ landing, slug = "impl", boton = "contacto", seccion = "Ven a vernos en Ciudad Real", fecha = "16/12/2026 10:00" } = {}) {
  return [fecha, landing, slug, "", "", "", "", "", boton, seccion, "WhatsApp"];
}

const DECLARACION = { selector: '[data-wa="contacto"]', boton: "contacto", seccion: "Ven a vernos en Ciudad Real" };

describe("declaración de WhatsApp en landings.config", () => {
  it("cada landing declara whatsapp: objeto con selector/boton/seccion o null con su razón", () => {
    for (const landing of LANDINGS) {
      const donde = landing.clave;
      expect(Object.prototype.hasOwnProperty.call(landing, "whatsapp"), donde).toBe(true);
      if (landing.whatsapp === null) {
        expect(typeof landing.razonSinWhatsapp, donde).toBe("string");
        expect(landing.razonSinWhatsapp.trim().length, donde).toBeGreaterThan(10);
        continue;
      }
      expect(typeof landing.whatsapp.selector, donde).toBe("string");
      expect(landing.whatsapp.selector, donde).toContain("[data-wa=");
      expect(typeof landing.whatsapp.boton, donde).toBe("string");
      expect(landing.whatsapp.boton.length, donde).toBeGreaterThan(0);
      expect(typeof landing.whatsapp.seccion, donde).toBe("string");
    }
  });

  it("Lahera y Trinidad son los dos casos que el encargo nombra", () => {
    const lahera = LANDINGS.find((landing) => landing.clave === "lahera-impl");
    expect(lahera.whatsapp).toMatchObject({ boton: "flotante", seccion: "lahera-whatsapp-float" });
    const trinidad = LANDINGS.find((landing) => landing.clave === "trinidad-sonrisa");
    expect(trinidad.whatsapp).toBeNull();
    expect(trinidad.razonSinWhatsapp).toContain("WHATSAPP_NOT_ON_ROOT");
  });
});

describe("la respuesta de /api/whatsapp-click", () => {
  it("sólo 200 + ok:true + recorded:true es verde", () => {
    expect(causasDeClicWhatsApp({ respuesta: { status: 200, cuerpo: { ok: true, recorded: true } } })).toEqual([]);
  });

  it("recorded:false es ROJO y nombra las cuatro causas con su línea de registro", () => {
    const causas = causasDeClicWhatsApp({ respuesta: { status: 200, cuerpo: { ok: true, recorded: false } } });
    const texto = causas.join(" ");
    expect(texto).toContain("recorded:false");
    for (const causa of CAUSAS_RECORDED_FALSE) expect(texto).toContain(causa);
    expect(texto).toContain("whatsapp_click_sheet_skipped_mock");
    expect(texto).toContain("whatsapp_click_sheet_skipped_missing_sheet_id");
    expect(texto).toContain("whatsapp_click_sheet_skipped_no_fetch");
    expect(texto).toContain("whatsapp_click_sheet_error");
  });

  it("un 200 con ok:false y una petición sin respuesta también son rojos", () => {
    expect(causasDeClicWhatsApp({ respuesta: { status: 200, cuerpo: { ok: false, error: "unknown_clinic" } } }).join(" ")).toContain(
      "ok:false",
    );
    expect(causasDeClicWhatsApp({ fallo: "net::ERR_FAILED" }).join(" ")).toContain("ERR_FAILED");
  });

  it("el veredicto de la landing se vuelve ROJO con recorded:false y no inventa una fila", () => {
    const landing = LANDINGS.find((candidata) => candidata.clave === "goi-imp");
    const evaluacion = evaluarLanding(
      landing,
      {
        status: 200,
        urlFinal: `${landing.host}${landing.espera}`,
        errores: [],
        excepciones: [],
        peticiones: [{ url: `${landing.host}/api/lead`, metodo: "POST", status: 200, cuerpo: { ok: true, redirect: landing.espera } }],
        pixelEventos: [],
        whatsapp: { respuesta: { status: 200, cuerpo: { ok: true, recorded: false } } },
      },
      { hoja: { estado: "encontrada", fila: 9, cabecera: [], valores: [] }, whatsapp: null },
    );
    expect(evaluacion.estado).toBe("rojo");
    const causas = evaluacion.causas.join(" ");
    expect(causas).toContain("whatsapp_click_sheet_skipped_missing_sheet_id");
    expect(causas).toContain("whatsapp_click_sheet_error");
  });
});

describe("la fila de WHATSAPP se alinea por nombre de cabecera", () => {
  it("encuentra la fila del marcador de la corrida y compara SLUG, BOTON y SECCION", () => {
    const marcador = "run-abc";
    const filas = [
      CABECERA,
      fila({ landing: `/impl?test=1&smoke=1&${PARAM_MARCADOR_WHATSAPP}=viejo`, boton: "footer" }),
      fila({ landing: `/impl?test=1&smoke=1&${PARAM_MARCADOR_WHATSAPP}=${marcador}` }),
    ];
    const resultado = buscaFilaWhatsApp(filas, { declaracion: DECLARACION, ruta: "/impl", marcador });
    expect(resultado).toMatchObject({ estado: "encontrada", fila: 3, fallos: [] });
  });

  it("si BOTON o SECCION no son los declarados, la fila existe pero es ROJA", () => {
    const marcador = "run-abc";
    const filas = [
      CABECERA,
      fila({ landing: `/impl?test=1&smoke=1&${PARAM_MARCADOR_WHATSAPP}=${marcador}`, boton: "footer", seccion: "otra" }),
    ];
    const resultado = buscaFilaWhatsApp(filas, { declaracion: DECLARACION, ruta: "/impl", marcador });
    expect(resultado.estado).toBe("encontrada");
    expect(resultado.fallos.join(" ")).toContain("BOTON");
    expect(resultado.fallos.join(" ")).toContain("SECCION");

    const evaluado = evaluarClicWhatsApp({
      declaracion: DECLARACION,
      clic: { respuesta: { status: 200, cuerpo: { ok: true, recorded: true } } },
      fila: resultado,
    });
    expect(evaluado.causas.join(" ")).toContain("BOTON \"footer\"");
  });

  it("sin la fila nueva, el rojo dice qué marcador se buscó", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila({ landing: "/impl?test=1&smoke=1" })], {
      declaracion: DECLARACION,
      ruta: "/impl",
      marcador: "run-abc",
    });
    expect(resultado.estado).toBe("ausente");
    expect(resultado.motivo).toContain("smoke_run=run-abc");
  });

  it("la cabecera se lee por nombre aunque las columnas vengan en otro orden", () => {
    const otra = ["SECCION", "BOTON", "LANDING", "SLUG", "FECHA"];
    const { columnas, faltan } = columnasDeWhatsApp(otra);
    expect(faltan).toEqual([]);
    expect(columnas).toMatchObject({ seccion: 0, boton: 1, landing: 2, slug: 3, fecha: 4 });
    const filas = [otra, ["Ven a vernos en Ciudad Real", "contacto", "/impl?test=1", "impl", "16/12/2026 10:00"]];
    expect(buscaFilaWhatsApp(filas, { declaracion: DECLARACION, ruta: "/impl" })).toMatchObject({
      estado: "encontrada",
      fila: 2,
      fallos: [],
    });
  });

  it("una pestaña sin la columna LANDING se dice, no se adivina por posición", () => {
    const resultado = buscaFilaWhatsApp([["FECHA", "SLUG", "BOTON"]], { declaracion: DECLARACION, ruta: "/impl" });
    expect(resultado.estado).toBe("cabecera-invalida");
    expect(resultado.motivo).toContain("LANDING");
  });
});

describe("la pestaña WHATSAPP que no existe es ROJO", () => {
  it("el veredicto nombra la pestaña ausente y la obligación del endpoint", () => {
    const evaluado = evaluarClicWhatsApp({
      declaracion: DECLARACION,
      clic: { respuesta: { status: 200, cuerpo: { ok: true, recorded: true } } },
      fila: { estado: "ausente", motivo: "la pestaña «WHATSAPP» no existe: el endpoint debía crearla al registrar el clic" },
    });
    expect(evaluado.causas.join(" ")).toContain("el endpoint debía crearla");
  });
});

describe("el marcador de la corrida viaja en la query", () => {
  it("no pisa test=1 ni smoke=1 y es único", () => {
    const consulta = consultaConMarcador("test=1&smoke=1", "run-abc");
    expect(consulta).toBe("test=1&smoke=1&smoke_run=run-abc");
  });

  it("reconoce la petición POST del beacon", () => {
    expect(
      esClicWhatsAppDeRed({ method: () => "POST", url: () => "https://goi.ejemplo/api/whatsapp-click" }),
    ).toBe(true);
    expect(
      esClicWhatsAppDeRed({ method: () => "GET", url: () => "https://goi.ejemplo/api/whatsapp-click" }),
    ).toBe(false);
  });
});

describe("smoke:limpiar borra sólo las filas de WhatsApp con test=1", () => {
  const { columnas, faltan } = columnasDeCabeceraWhatsApp(CABECERA);

  it("la cabecera de WHATSAPP se localiza por nombre", () => {
    expect(faltan).toEqual([]);
    expect(columnas).toMatchObject({ landing: 1, slug: 2, boton: 8, seccion: 9 });
  });

  it("selecciona las filas de prueba y deja intactas las de clics reales", () => {
    const filas = [
      CABECERA,
      fila({ landing: "/impl?test=1&smoke=1" }),
      fila({ landing: "/impl?utm_source=meta" }),
      fila({ landing: "/impl?test=10" }),
    ];
    const { borrar } = filasDePruebaWhatsApp(filas, { columnas });
    expect(borrar.map((f) => f.numeroFila)).toEqual([2]);
  });

  it("justo antes de borrar se exige que LANDING siga trayendo test=1", () => {
    expect(
      comprobarFilaWhatsAppSigueIgual(fila({ landing: "/impl?test=1&smoke=1" }), { columnas }),
    ).toMatchObject({ coincide: true });
    expect(comprobarFilaWhatsAppSigueIgual(fila({ landing: "/impl?utm_source=meta" }), { columnas })).toMatchObject({
      coincide: false,
    });
  });

  it("relee cada fila y no borra la que dejó de ser de prueba entre el plan y el borrado", async () => {
    const enLaHoja = [fila({ landing: "/impl?test=1&smoke=1" }), fila({ landing: "/impl?utm_source=meta" })];
    const borradas: number[] = [];
    const resultado = await borrarFilasVerificadas({
      filas: [{ numeroFila: 2 }, { numeroFila: 3 }],
      columnas,
      comprobar: comprobarFilaWhatsAppSigueIgual,
      leerFila: async (numeroFila) => enLaHoja[numeroFila - 2],
      borrarRango: async (numeroFila) => {
        borradas.push(numeroFila);
      },
    });
    expect(borradas).toEqual([2]);
    expect(resultado).toMatchObject({ borradas: 1, saltadas: 1, fallos: 0 });
  });
});

describe("la fila es la de ESTA landing, no la de otra de la misma hoja", () => {
  it("con el marcador de la corrida, dos landings de la misma clínica no se confunden", () => {
    // KP comparte hoja y pestaña `WHATSAPP` entre `/moratalaz` y `/av-asturias`,
    // y el marcador es de la corrida: sin mirar la ruta se cogía la última fila
    // escrita, que era la de la otra landing, y el rojo culpaba a la equivocada.
    const cabecera = ["FECHA", "LANDING", "SLUG", "UTM_SOURCE", "UTM_MEDIUM", "UTM_CAMPAIGN", "UTM_CONTENT", "UTM_TERM", "BOTON", "SECCION", "TEXTO"];
    const filas = [
      cabecera,
      ["08/12/2026 23:01", "/moratalaz?test=1&smoke=1&smoke_run=ABC", "moratalaz", "", "", "", "", "", "flotante", "Ven a vernos en Moratalaz", "WhatsApp"],
      ["08/12/2026 23:00", "/av-asturias?test=1&smoke=1&smoke_run=ABC", "av-asturias", "", "", "", "", "", "flotante", "Ven a vernos en Tetuán", "WhatsApp"],
    ];
    const resultado = buscaFilaWhatsApp(filas, {
      declaracion: { boton: "flotante", seccion: "Ven a vernos en Moratalaz" },
      ruta: "/moratalaz",
      marcador: "ABC",
    });
    expect(resultado.estado).toBe("encontrada");
    expect(resultado.fila).toBe(2);
  });
});
