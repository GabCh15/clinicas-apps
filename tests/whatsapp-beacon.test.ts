/**
 * La fila de `WHATSAPP` se compara con el beacon que el navegador ENVÍA.
 *
 * La declaración de `landings.config.mjs` escribía a mano `boton` y `seccion`;
 * si el componente enviaba otra cosa (o nada), la fila se comparaba contra la
 * suposición, no contra lo enviado. Ahora el criterio es el cuerpo del POST a
 * `/api/whatsapp-click`: SLUG, BOTON y SECCION de la fila tienen que ser
 * exactamente lo que viajó, y el beacon no puede ir vacío ni con el relleno
 * `sin-declarar`.
 *
 * `SECCION` vacía es la excepción que el propio componente documenta: el botón
 * flotante de la Navidad de GOI cuelga sin ancestro con id ni sección, y el
 * cliente envía `""` a propósito. Se compara vacía y se deja como diagnóstico;
 * inventar una sección sería peor que decir que no la hay.
 */
import { describe, expect, it } from "vitest";
import {
  buscaFilaWhatsApp,
  evaluarClicWhatsApp,
  PARAM_MARCADOR_WHATSAPP,
} from "../smoke/whatsapp.mjs";

const CABECERA = [
  "FECHA",
  "LANDING",
  "SLUG",
  "UTM_SOURCE",
  "UTM_MEDIUM",
  "UTM_CAMPAIGN",
  "UTM_CONTENT",
  "UTM_TERM",
  "BOTON",
  "SECCION",
  "TEXTO",
];

const ENVIADO = {
  clinic: "goi",
  slug: "imp",
  landing: "/imp?test=1&smoke=1",
  utms: {},
  boton: "contacto",
  seccion: "Ven a vernos en Ciudad Real",
  texto: "Escríbenos por WhatsApp",
};

function fila({
  landing = "/imp?test=1&smoke=1",
  slug = "imp",
  boton = "contacto",
  seccion = "Ven a vernos en Ciudad Real",
}: {
  landing?: string;
  slug?: string;
  boton?: string;
  seccion?: string;
} = {}) {
  return ["16/12/2026 10:00", landing, slug, "", "", "", "", "", boton, seccion, "WhatsApp"];
}

const CLIC = { respuesta: { status: 200, cuerpo: { ok: true, recorded: true } } };

describe("la fila se compara contra el beacon enviado, no contra literales", () => {
  it("SLUG, BOTON y SECCION exactamente lo enviado es verde", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila()], { enviado: ENVIADO, ruta: "/imp" });
    expect(resultado).toMatchObject({ estado: "encontrada", fila: 2, fallos: [] });
  });

  it("un BOTON distinto del enviado es ROJO, aunque la configuración dijera otra cosa", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila({ boton: "footer" })], {
      enviado: ENVIADO,
      ruta: "/imp",
    });
    expect(resultado.estado).toBe("encontrada");
    const fallos = resultado.fallos.join(" ");
    expect(fallos).toContain("BOTON");
    expect(fallos).toContain('"footer"');
    expect(fallos).toContain('"contacto"');

    const evaluado = evaluarClicWhatsApp({ clic: CLIC, fila: resultado, enviado: ENVIADO });
    expect(evaluado.causas.join(" ")).toContain("BOTON");
  });

  it("una SECCION distinta del enviado también es ROJA", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila({ seccion: "otra" })], {
      enviado: ENVIADO,
      ruta: "/imp",
    });
    expect(resultado.fallos.join(" ")).toContain("SECCION");
  });

  it("un SLUG distinto del enviado es ROJO", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila({ slug: "moratalaz" })], {
      enviado: ENVIADO,
      ruta: "/imp",
    });
    expect(resultado.fallos.join(" ")).toContain("SLUG");
  });
});

describe("el beacon no puede ir vacío ni con el relleno", () => {
  it("boton sin-declarar es ROJO: la fila no se verifica contra el relleno", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila({ boton: "sin-declarar" })], {
      enviado: { ...ENVIADO, boton: "sin-declarar" },
      ruta: "/imp",
    });
    expect(resultado.fallos.join(" ")).toContain("sin-declarar");
  });

  it("boton vacío es ROJO", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila({ boton: "" })], {
      enviado: { ...ENVIADO, boton: "" },
      ruta: "/imp",
    });
    expect(resultado.fallos.join(" ")).toContain("BOTON");
    expect(resultado.fallos.join(" ")).toContain("vacío");
  });

  it("slug vacío es ROJO", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila({ slug: "" })], {
      enviado: { ...ENVIADO, slug: "" },
      ruta: "/imp",
    });
    expect(resultado.fallos.join(" ")).toContain("SLUG");
    expect(resultado.fallos.join(" ")).toContain("vacío");
  });

  it("sin cuerpo del beacon capturado la fila no se da por buena", () => {
    const resultado = buscaFilaWhatsApp([CABECERA, fila()], { ruta: "/imp" });
    expect(resultado.estado).toBe("encontrada");
    expect(resultado.fallos.join(" ")).toContain("no se capturó el cuerpo del beacon");
  });

  it("SECCION vacía se compara vacía y se deja como diagnóstico, sin inventar una sección", () => {
    const vacia = { ...ENVIADO, boton: "flotante", seccion: "" };
    const resultado = buscaFilaWhatsApp([CABECERA, fila({ boton: "flotante", seccion: "" })], {
      enviado: vacia,
      ruta: "/imp",
    });
    expect(resultado.fallos).toEqual([]);
    const evaluado = evaluarClicWhatsApp({ clic: CLIC, fila: resultado, enviado: vacia });
    expect(evaluado.causas).toEqual([]);
    expect(evaluado.notas.join(" ")).toContain("SECCION");
    expect(evaluado.notas.join(" ")).toContain("vacía");
  });
});

describe("la fila se sigue eligiendo por marcador y ruta", () => {
  it("con el marcador de la corrida no se coge la fila de otra landing de la misma clínica", () => {
    const marcador = "ABC";
    const filas = [
      CABECERA,
      fila({
        landing: `/moratalaz?test=1&smoke=1&${PARAM_MARCADOR_WHATSAPP}=${marcador}`,
        slug: "moratalaz",
        boton: "contacto",
        seccion: "Ven a vernos en Moratalaz",
      }),
      fila({
        landing: `/imp?test=1&smoke=1&${PARAM_MARCADOR_WHATSAPP}=${marcador}`,
        slug: "imp",
        boton: "contacto",
        seccion: "Ven a vernos en Ciudad Real",
      }),
    ];
    const enviado = { ...ENVIADO, landing: `/imp?test=1&smoke=1&${PARAM_MARCADOR_WHATSAPP}=${marcador}` };
    const resultado = buscaFilaWhatsApp(filas, { enviado, ruta: "/imp", marcador });
    expect(resultado).toMatchObject({ estado: "encontrada", fila: 3, fallos: [] });
  });
});
