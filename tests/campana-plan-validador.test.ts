import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { validarPlan } from "../scripts/lib/campana/validar.mjs";

/**
 * Validador del plan de campaña (T2, S10/S12/S13).
 *
 * Puro: plan + estándar + contrato -> lista de errores. Sin red, sin env, sin
 * fs (los tres documentos los carga quien llama). El estándar y el contrato que
 * usa este test son los REALES del repo: son la fuente de verdad (S14), así que
 * un cambio en ellos tiene que reflejarse acá.
 */
const RAIZ = process.cwd();

function leerYaml(rel: string): any {
  return parseYaml(readFileSync(join(RAIZ, rel), "utf8"));
}

const ESTANDAR = leerYaml("campaigns/estandar.yaml");
const CONTRATO = leerYaml("campaigns/clinicas/kp-dental.yaml");
const CONTRATO_GOI = leerYaml("campaigns/clinicas/goi.yaml");

const DIRECCION_MORATALAZ = "Cl. de la Hacienda de Pavones 89, Moratalaz, 28030 Madrid";
const DIRECCION_CIUDAD_REAL = "Calle Alamillo Alto 4, local 2, Ciudad Real (España)";

/**
 * Plan mínimo válido: ABO, 1 conjunto con geo por radio, 1 anuncio con ángulo,
 * título y texto. La sede es de la campaña (S15), no del conjunto, y el nombre
 * de la campaña y de los conjuntos se deriva (S17): el plan no los escribe.
 */
function planValido(): any {
  return {
    version: 1,
    clinica: "kp-dental",
    sede: "moratalaz",
    estructura: "ABO",
    presupuesto_conjunto: { tipo: "diario", importe: 25, moneda: "EUR" },
    conjuntos: [
      {
        geolocalizacion: { tipo: "radio", radio_km: 10 },
        anuncios: [
          {
            video: "video-1",
            angulo: "precio",
            titulo: "Implantes dentales en Moratalaz",
            texto_principal: `Implantes a medida para tu caso. ${DIRECCION_MORATALAZ}`,
          },
        ],
      },
    ],
  };
}

function validar(
  plan: any,
  contrato: any = CONTRATO,
  estandar: any = ESTANDAR,
  modo: {
    ejecutar?: boolean;
    preparar?: boolean;
    existeArchivo?: (ruta: string) => boolean;
  } = {},
) {
  return validarPlan({ plan, estandar, contrato }, modo);
}

const codigos = (errores: Array<{ codigo: string }>) => errores.map((e) => e.codigo);

describe("validador del plan · casos válidos", () => {
  it("acepta un plan ABO completo y devuelve lista vacía", () => {
    expect(validar(planValido())).toEqual([]);
  });

  it("acepta un plan CBO con presupuesto de campaña", () => {
    const plan = planValido();
    plan.estructura = "CBO";
    delete plan.presupuesto_conjunto;
    plan.presupuesto_campana = { tipo: "diario", importe: 40, moneda: "EUR" };
    expect(validar(plan)).toEqual([]);
  });

  it("acepta el plan de ejemplo real del repo (campaigns/planes/kp-moratalaz.yaml)", () => {
    const plan = leerYaml("campaigns/planes/kp-moratalaz.yaml");
    expect(validar(plan)).toEqual([]);
  });

  it("acepta el plan espejo de la campaña viva de GOI (campaigns/planes/goi-alineadores.yaml)", () => {
    const plan = leerYaml("campaigns/planes/goi-alineadores.yaml");
    expect(validar(plan, CONTRATO_GOI)).toEqual([]);
  });

  it("acepta el plan con la sede del contrato declarada en la campaña", () => {
    const plan = planValido();
    plan.sede = "av-asturias";
    plan.conjuntos[0].anuncios[0].texto_principal =
      "Implantes a medida para tu caso. Avenida de Asturias 57, Tetuán, 28029 Madrid";
    expect(validar(plan)).toEqual([]);
  });
});

describe("validador del plan · clínica y contrato", () => {
  it("rechaza una clínica que no tiene contrato", () => {
    const errores = validar(planValido(), null);
    expect(codigos(errores)).toContain("CLINICA_INEXISTENTE");
    expect(errores.find((e) => e.codigo === "CLINICA_INEXISTENTE")!.ruta).toBe("clinica");
  });

  it("rechaza un contrato que no es el de la clínica del plan", () => {
    const otro = { ...CONTRATO, slug: "otra-clinica" };
    expect(codigos(validar(planValido(), otro))).toContain("CONTRATO_NO_COINCIDE");
  });

  it("rechaza el contrato sin píxel", () => {
    const sinPixel = structuredClone(CONTRATO);
    sinPixel.meta.pixel = null;
    expect(codigos(validar(planValido(), sinPixel))).toContain("CONTRATO_PIXEL_AUSENTE");
  });

  it("rechaza el contrato sin página", () => {
    const sinPagina = structuredClone(CONTRATO);
    delete sinPagina.meta.pagina;
    expect(codigos(validar(planValido(), sinPagina))).toContain("CONTRATO_PAGINA_AUSENTE");
  });

  it("rechaza una sede de la campaña que no existe en el contrato", () => {
    const plan = planValido();
    plan.sede = "sede-inventada";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("SEDE_INEXISTENTE");
    expect(errores.find((e) => e.codigo === "SEDE_INEXISTENTE")!.ruta).toBe("sede");
  });

  it("rechaza una sede declarada en el anuncio: la sede es de la campaña (S15)", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].sede = "sede-inventada";
    expect(codigos(validar(plan))).toContain("SEDE_EN_CONJUNTO");
  });

  it("rechaza una sede del contrato sin coordenadas (la geo no se inventa)", () => {
    const sinCoords = structuredClone(CONTRATO);
    delete sinCoords.sedes.moratalaz.coordenadas;
    expect(codigos(validar(planValido(), sinCoords))).toContain("CONTRATO_SEDE_SIN_COORDENADAS");
  });
});

describe("validador del plan · estructura y presupuesto (S1, S12)", () => {
  it("rechaza CBO con presupuesto por conjunto", () => {
    const plan = planValido();
    plan.estructura = "CBO";
    expect(codigos(validar(plan))).toContain("PRESUPUESTO_CBO_EN_CONJUNTO");
  });

  it("rechaza ABO con presupuesto de campaña", () => {
    const plan = planValido();
    plan.presupuesto_campana = { tipo: "diario", importe: 40, moneda: "EUR" };
    expect(codigos(validar(plan))).toContain("PRESUPUESTO_ABO_EN_CAMPANA");
  });

  it("rechaza un plan sin presupuesto", () => {
    const plan = planValido();
    delete plan.presupuesto_conjunto;
    expect(codigos(validar(plan))).toContain("PRESUPUESTO_AUSENTE");
  });

  it("rechaza un importe no positivo", () => {
    const plan = planValido();
    plan.presupuesto_conjunto.importe = 0;
    expect(codigos(validar(plan))).toContain("PRESUPUESTO_INVALIDO");
  });

  it("rechaza un presupuesto que no es diario", () => {
    const plan = planValido();
    plan.presupuesto_conjunto.tipo = "total";
    expect(codigos(validar(plan))).toContain("PRESUPUESTO_TIPO_INVALIDO");
  });

  it("rechaza una estructura fuera de CBO/ABO (no hay híbrido)", () => {
    const plan = planValido();
    plan.estructura = "HIBRIDO";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("ESTRUCTURA_INVALIDA");
    expect(errores.find((e) => e.codigo === "ESTRUCTURA_INVALIDA")!.mensaje).toContain("HIBRIDO");
  });
});

describe("validador del plan · conjuntos y anuncios (S13, S7)", () => {
  it("rechaza un plan sin conjuntos", () => {
    const plan = planValido();
    plan.conjuntos = [];
    expect(codigos(validar(plan))).toContain("SIN_CONJUNTOS");
  });

  it("rechaza un conjunto sin anuncios", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios = [];
    const errores = validar(plan);
    expect(codigos(errores)).toContain("CONJUNTO_SIN_ANUNCIOS");
    expect(errores.find((e) => e.codigo === "CONJUNTO_SIN_ANUNCIOS")!.ruta).toBe(
      "conjuntos[0].anuncios",
    );
  });

  it("rechaza un anuncio sin ángulo", () => {
    const plan = planValido();
    delete plan.conjuntos[0].anuncios[0].angulo;
    expect(codigos(validar(plan))).toContain("ANUNCIO_SIN_ANGULO");
  });

  it("rechaza un anuncio sin vídeo", () => {
    const plan = planValido();
    delete plan.conjuntos[0].anuncios[0].video;
    expect(codigos(validar(plan))).toContain("ANUNCIO_SIN_VIDEO");
  });
  it("rechaza ángulos repetidos entre conjuntos", () => {
    const plan = planValido();
    plan.conjuntos.push({
      geolocalizacion: { tipo: "radio", sede: "moratalaz", radio_km: 20 },
      anuncios: [{ video: "video-2", angulo: "precio" }],
    });
    const errores = validar(plan);
    expect(codigos(errores)).toContain("ANGULO_REPETIDO");
    expect(errores.find((e) => e.codigo === "ANGULO_REPETIDO")!.ruta).toBe(
      "conjuntos[1].anuncios[0].angulo",
    );
  });

});

describe("validador del plan · nombre derivado (S17)", () => {
  it("rechaza un plan que todavía declara nombre: se deriva, no se escribe", () => {
    const plan = planValido();
    plan.nombre = "KP Dental · MORATALAZ · Implantes";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("NOMBRE_EN_PLAN");
    const error = errores.find((e) => e.codigo === "NOMBRE_EN_PLAN")!;
    expect(error.ruta).toBe("nombre");
    expect(error.mensaje).toContain("se deriva");
  });

  it("rechaza un conjunto que declara su nombre: también se deriva", () => {
    const plan = planValido();
    plan.conjuntos[0].nombre = "Moratalaz 10 km";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("NOMBRE_EN_CONJUNTO");
    expect(errores.find((e) => e.codigo === "NOMBRE_EN_CONJUNTO")!.ruta).toBe(
      "conjuntos[0].nombre",
    );
  });

  it("rechaza un conjunto anidado con nombre", () => {
    const plan = planValido();
    plan.conjuntos.push({
      nombre: "Moratalaz 20 km",
      geolocalizacion: { tipo: "radio", radio_km: 20 },
      anuncios: [
        {
          video: "video-2",
          angulo: "financiacion",
          titulo: "Financia tus implantes",
          texto_principal: `Págalos a tu ritmo. ${DIRECCION_MORATALAZ}`,
        },
      ],
    });
    expect(codigos(validar(plan))).toContain("NOMBRE_EN_CONJUNTO");
  });

  it("rechaza la sede cuyo landing no está en el diccionario de motivos del estándar", () => {
    const estandar = structuredClone(ESTANDAR);
    delete estandar.nombre.motivos["/moratalaz"];
    const errores = validar(planValido(), CONTRATO, estandar);
    expect(codigos(errores)).toContain("MOTIVO_DESCONOCIDO");
    const error = errores.find((e) => e.codigo === "MOTIVO_DESCONOCIDO")!;
    expect(error.ruta).toBe("sede");
    expect(error.mensaje).toContain("/moratalaz");
  });

  it("rechaza un estándar sin el diccionario de motivos", () => {
    const estandar = structuredClone(ESTANDAR);
    delete estandar.nombre;
    const errores = validar(planValido(), CONTRATO, estandar);
    expect(codigos(errores)).toContain("ESTANDAR_SIN_MOTIVOS");
    expect(errores.find((e) => e.codigo === "ESTANDAR_SIN_MOTIVOS")!.ruta).toBe("estandar.nombre");
  });

  it("rechaza un contrato sin nombre_corto: sin él no hay CLÍNICA en el nombre", () => {
    const contrato = structuredClone(CONTRATO);
    delete contrato.nombre_corto;
    const errores = validar(planValido(), contrato);
    expect(codigos(errores)).toContain("CONTRATO_SIN_NOMBRE_CORTO");
    expect(errores.find((e) => e.codigo === "CONTRATO_SIN_NOMBRE_CORTO")!.ruta).toBe(
      "contrato.nombre_corto",
    );
  });

  it("acepta el canal por defecto (LANDING) y un canal declarado de una palabra", () => {
    expect(validar(planValido())).toEqual([]);
    const conCanal = planValido();
    conCanal.canal = "WHATSAPP";
    expect(validar(conCanal)).toEqual([]);
  });

  it("rechaza un canal con espacios o vacío", () => {
    for (const canal of ["", "   ", "landing de la clínica"]) {
      const plan = planValido();
      plan.canal = canal;
      expect(codigos(validar(plan)), JSON.stringify(canal)).toContain("CANAL_INVALIDO");
    }
  });

  it("los dos contratos del repo declaran su nombre_corto y el estándar su diccionario", () => {
    expect(CONTRATO.nombre_corto).toBe("KP");
    expect(CONTRATO_GOI.nombre_corto).toBe("GOI");
    expect(ESTANDAR.nombre.motivos["/moratalaz"]).toBe("IMPLANTES");
    expect(ESTANDAR.nombre.motivos["/av-asturias"]).toBe("IMPLANTES");
    expect(ESTANDAR.nombre.motivos["/alineadores"]).toBe("ALINEADORES");
    expect(ESTANDAR.nombre.estructura_nombre).toContain("<MOTIVO>");
    expect(ESTANDAR.nombre.estructura_nombre).toContain("<PERIODO>");
    expect(ESTANDAR.nombre.estructura_nombre_conjunto).toContain("<NN>");
    // El vídeo no aparece en ningún nombre: vive en el campo del anuncio.
    expect(JSON.stringify(ESTANDAR.nombre)).not.toContain("VÍDEO>");
    expect(ESTANDAR.nombre.canal_por_defecto).toBe("LANDING");
  });
});

describe("validador del plan · geolocalización (S10)", () => {
  it("rechaza un conjunto sin geolocalización", () => {
    const plan = planValido();
    delete plan.conjuntos[0].geolocalizacion;
    const errores = validar(plan);
    expect(codigos(errores)).toContain("GEOLOCALIZACION_AUSENTE");
    expect(errores.find((e) => e.codigo === "GEOLOCALIZACION_AUSENTE")!.ruta).toBe(
      "conjuntos[0].geolocalizacion",
    );
  });

  it("rechaza un radio no positivo", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion.radio_km = 0;
    expect(codigos(validar(plan))).toContain("GEOLOCALIZACION_INVALIDA");
  });

  it("rechaza un tipo de geolocalización sin traducción a la API", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion.tipo = "poligono";
    expect(codigos(validar(plan))).toContain("GEOLOCALIZACION_INVALIDA");
  });

  it("rechaza coordenadas crudas en el plan (la geo sale de la sede del contrato)", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion.coordenadas = { lat: 40.4, lon: -3.6 };
    expect(codigos(validar(plan))).toContain("CAMPO_DESCONOCIDO");
  });

  it("acepta geografía por ciudad con su radio en millas (así la campaña viva de GOI)", () => {
    const plan = planValido();
    plan.clinica = "goi";
    plan.sede = "ciudad-real";
    plan.conjuntos[0].anuncios[0].texto_principal = `Alineadores a medida. ${DIRECCION_CIUDAD_REAL}`;
    plan.conjuntos[0].geolocalizacion = {
      tipo: "ciudad",
      clave: "680130",
      nombre: "Ciudad Real",
      pais: "ES",
      radio_millas: 19,
    };
    expect(validar(plan, CONTRATO_GOI)).toEqual([]);
  });

  it("rechaza una ciudad sin clave, sin nombre, sin país o con radio no positivo", () => {
    const conCiudad = (cambios: any) => {
      const plan = planValido();
      plan.clinica = "goi";
      plan.sede = "ciudad-real";
      plan.conjuntos[0].geolocalizacion = {
        tipo: "ciudad",
        clave: "680130",
        nombre: "Ciudad Real",
        pais: "ES",
        radio_millas: 19,
        ...cambios,
      };
      return validar(plan, CONTRATO_GOI);
    };
    for (const cambios of [{ clave: undefined }, { nombre: "" }, { pais: null }, { radio_millas: 0 }]) {
      expect(codigos(conCiudad(cambios))).toContain("GEOLOCALIZACION_INVALIDA");
    }
  });

  it("rechaza mezclar los campos de radio y de ciudad en la misma geografía", () => {
    const conRadioKm = planValido();
    conRadioKm.clinica = "goi";
    conRadioKm.sede = "ciudad-real";
    conRadioKm.conjuntos[0].geolocalizacion = {
      tipo: "ciudad",
      clave: "680130",
      nombre: "Ciudad Real",
      pais: "ES",
      radio_millas: 19,
      radio_km: 10,
    };
    expect(codigos(validar(conRadioKm, CONTRATO_GOI))).toContain("GEOLOCALIZACION_INVALIDA");

    const conCiudad = planValido();
    conCiudad.conjuntos[0].geolocalizacion.clave = "680130";
    expect(codigos(validar(conCiudad))).toContain("GEOLOCALIZACION_INVALIDA");
  });
});

describe("validador del plan · nada fuera del estándar (S3, S4, S5, S9, S11, S14)", () => {
  const intentos: Array<[string, (plan: any) => void]> = [
    ["plataformas", (p) => (p.plataformas = ["facebook", "instagram", "messenger"])],
    ["publisher_platforms", (p) => (p.publisher_platforms = ["messenger"])],
    ["excluidas", (p) => (p.excluidas = [])],
    ["ubicaciones", (p) => (p.ubicaciones = { messenger: true })],
    ["targeting", (p) => (p.targeting = { age_min: 25 })],
  ];

  for (const [clave, mutar] of intentos) {
    it(`rechaza ubicaciones declaradas en el plan (${clave})`, () => {
      const plan = planValido();
      mutar(plan);
      const errores = validar(plan);
      expect(codigos(errores)).toContain("UBICACION_FUERA_DEL_ESTANDAR");
      expect(errores.find((e) => e.codigo === "UBICACION_FUERA_DEL_ESTANDAR")!.ruta).toBe(clave);
    });
  }

  it("rechaza ubicaciones declaradas dentro de un conjunto", () => {
    const plan = planValido();
    plan.conjuntos[0].facebook_positions = ["feed", "instream_video"];
    const errores = validar(plan);
    expect(codigos(errores)).toContain("UBICACION_FUERA_DEL_ESTANDAR");
    expect(errores.find((e) => e.codigo === "UBICACION_FUERA_DEL_ESTANDAR")!.ruta).toBe(
      "conjuntos[0].facebook_positions",
    );
  });

  const camposDelEstandar: Array<[string, (plan: any) => void]> = [
    ["cta", (p) => (p.cta = "SHOP_NOW")],
    ["edad_minima", (p) => (p.edad_minima = 25)],
    ["genero", (p) => (p.genero = "hombres")],
    ["destino", (p) => (p.destino = "MESSENGER")],
    ["destination_type", (p) => (p.destination_type = "MESSENGER")],
    ["optimization_goal", (p) => (p.optimization_goal = "LINK_CLICKS")],
    ["billing_event", (p) => (p.billing_event = "LINK_CLICKS")],
    ["promoted_object", (p) => (p.promoted_object = { custom_event_type: "PURCHASE" })],
    ["evento", (p) => (p.evento = "user_lead")],
    ["url_tags", (p) => (p.url_tags = "utm_source=otra")],
    ["pixel", (p) => (p.pixel = "123")],
    ["estado_inicial", (p) => (p.estado_inicial = "ACTIVE")],
  ];

  for (const [clave, mutar] of camposDelEstandar) {
    it(`rechaza redefinir en el plan un valor del estándar (${clave})`, () => {
      const plan = planValido();
      mutar(plan);
      const errores = validar(plan);
      expect(codigos(errores)).toContain("FUERA_DEL_ESTANDAR");
      expect(errores.find((e) => e.codigo === "FUERA_DEL_ESTANDAR")!.ruta).toBe(clave);
    });
  }

  it("rechaza un valor del estándar redefinido dentro de un anuncio", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].cta = "SHOP_NOW";
    expect(codigos(validar(plan))).toContain("FUERA_DEL_ESTANDAR");
  });

  it("rechaza una clave desconocida sin inventar semántica", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].subtitulo = "texto escrito a mano";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("CAMPO_DESCONOCIDO");
    expect(errores.find((e) => e.codigo === "CAMPO_DESCONOCIDO")!.ruta).toBe(
      "conjuntos[0].anuncios[0].subtitulo",
    );
  });
});

describe("validador del plan · la sede es de la campaña (S15)", () => {
  it("la sede se declara en el plan, al mismo nivel que clinica, y el conjunto no la repite", () => {
    const plan = planValido();
    expect(plan.sede).toBe("moratalaz");
    expect(plan.conjuntos[0]).not.toHaveProperty("sede");
    expect(plan.conjuntos[0].geolocalizacion).not.toHaveProperty("sede");
    expect(validar(plan)).toEqual([]);
  });

  it("rechaza un plan sin sede", () => {
    const plan = planValido();
    delete plan.sede;
    const errores = validar(plan);
    expect(codigos(errores)).toContain("SEDE_AUSENTE");
    expect(errores.find((e) => e.codigo === "SEDE_AUSENTE")!.ruta).toBe("sede");
  });

  it("rechaza la sede declarada dentro de un conjunto, en cualquiera de sus formas", () => {
    const enConjunto = planValido();
    enConjunto.conjuntos[0].sede = "av-asturias";
    const erroresConjunto = validar(enConjunto);
    expect(codigos(erroresConjunto)).toContain("SEDE_EN_CONJUNTO");
    expect(erroresConjunto.find((e) => e.codigo === "SEDE_EN_CONJUNTO")!.ruta).toBe(
      "conjuntos[0].sede",
    );

    const enGeo = planValido();
    enGeo.conjuntos[0].geolocalizacion.sede = "av-asturias";
    const erroresGeo = validar(enGeo);
    expect(codigos(erroresGeo)).toContain("SEDE_EN_CONJUNTO");
    expect(erroresGeo.find((e) => e.codigo === "SEDE_EN_CONJUNTO")!.ruta).toBe(
      "conjuntos[0].geolocalizacion.sede",
    );

    const enAnuncio = planValido();
    enAnuncio.conjuntos[0].anuncios[0].sede = "av-asturias";
    const erroresAnuncio = validar(enAnuncio);
    expect(codigos(erroresAnuncio)).toContain("SEDE_EN_CONJUNTO");
    expect(erroresAnuncio.find((e) => e.codigo === "SEDE_EN_CONJUNTO")!.ruta).toBe(
      "conjuntos[0].anuncios[0].sede",
    );
  });

  it("rechaza una sede del plan sin landing o sin dirección en el contrato", () => {
    const sinLanding = structuredClone(CONTRATO);
    delete sinLanding.sedes.moratalaz.landing;
    expect(codigos(validar(planValido(), sinLanding))).toContain("CONTRATO_SEDE_SIN_LANDING");

    const sinDireccion = structuredClone(CONTRATO);
    delete sinDireccion.sedes.moratalaz.direccion;
    expect(codigos(validar(planValido(), sinDireccion))).toContain("CONTRATO_SEDE_SIN_DIRECCION");
  });
});

describe("validador del plan · título y texto principal (S16)", () => {
  it("acepta los textos que cierran con la dirección de la sede del plan", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].texto_principal =
      "Implantes que duran toda la vida. Cl. de la Hacienda de Pavones 89, Moratalaz, 28030 Madrid";
    expect(validar(plan)).toEqual([]);
  });

  it("compara la dirección tolerando espacios y mayúsculas", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].texto_principal =
      "Implantes que duran.\n  CL. DE LA HACIENDA DE PAVONES 89,   MORATALAZ, 28030 MADRID  ";
    expect(validar(plan)).toEqual([]);
  });

  it("rechaza un anuncio sin título o sin texto principal, también en seco", () => {
    const sinTitulo = planValido();
    delete sinTitulo.conjuntos[0].anuncios[0].titulo;
    const erroresTitulo = validar(sinTitulo);
    expect(codigos(erroresTitulo)).toContain("ANUNCIO_SIN_TITULO");
    expect(erroresTitulo.find((e) => e.codigo === "ANUNCIO_SIN_TITULO")!.ruta).toBe(
      "conjuntos[0].anuncios[0].titulo",
    );

    const sinTexto = planValido();
    delete sinTexto.conjuntos[0].anuncios[0].texto_principal;
    const erroresTexto = validar(sinTexto);
    expect(codigos(erroresTexto)).toContain("ANUNCIO_SIN_TEXTO");
    expect(erroresTexto.find((e) => e.codigo === "ANUNCIO_SIN_TEXTO")!.ruta).toBe(
      "conjuntos[0].anuncios[0].texto_principal",
    );
  });

  it("rechaza un texto que no cierra con la dirección de la sede del plan", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].texto_principal = "Implantes que duran. Pásate a vernos cuando quieras.";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("TEXTO_SIN_DIRECCION");
    expect(errores.find((e) => e.codigo === "TEXTO_SIN_DIRECCION")!.mensaje).toContain(
      "Hacienda de Pavones 89",
    );
  });

  it("rechaza el texto que cierra con la dirección de OTRA sede del contrato", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].texto_principal =
      "Implantes que duran. Avenida de Asturias 57, Tetuán, 28029 Madrid";
    expect(codigos(validar(plan))).toContain("TEXTO_SIN_DIRECCION");
  });

  it("rechaza las promesas prohibidas aunque la landing pudiera sostenerlas", () => {
    for (const promesa of ["radiografía", "presupuesto por escrito", "valoración gratuita"]) {
      const plan = planValido();
      plan.conjuntos[0].anuncios[0].texto_principal =
        `Incluye ${promesa.toUpperCase()} en la primera visita. ${DIRECCION_MORATALAZ}`;
      const errores = validar(plan);
      expect(codigos(errores), promesa).toContain("TEXTO_CON_PROMESA_PROHIBIDA");
      expect(errores.find((e) => e.codigo === "TEXTO_CON_PROMESA_PROHIBIDA")!.mensaje).toContain(
        promesa,
      );
    }
  });

  it("rechaza un título vacío o igual a la primera línea del texto", () => {
    const vacio = planValido();
    vacio.conjuntos[0].anuncios[0].titulo = "   ";
    expect(codigos(validar(vacio))).toContain("ANUNCIO_SIN_TITULO");

    const copiado = planValido();
    copiado.conjuntos[0].anuncios[0].texto_principal =
      "Implantes dentales en Moratalaz\nSegunda línea del texto.\nCl. de la Hacienda de Pavones 89, Moratalaz, 28030 Madrid";
    copiado.conjuntos[0].anuncios[0].titulo = "implantes dentales en  MORATALAZ";
    const errores = validar(copiado);
    expect(codigos(errores)).toContain("TITULO_IGUAL_AL_TEXTO");
    expect(errores.find((e) => e.codigo === "TITULO_IGUAL_AL_TEXTO")!.ruta).toBe(
      "conjuntos[0].anuncios[0].titulo",
    );
  });

  it("los planes de ejemplo del repo llevan sus textos y validan", () => {
    expect(validar(leerYaml("campaigns/planes/kp-moratalaz.yaml"))).toEqual([]);
    expect(validar(leerYaml("campaigns/planes/goi-alineadores.yaml"), CONTRATO_GOI)).toEqual([]);
  });
});

describe("validador del plan · vídeo del anuncio (T4)", () => {
  it("acepta video_id ya subido, como texto o como número", () => {
    const comoTexto = planValido();
    comoTexto.conjuntos[0].anuncios[0].video_id = "1687598476101205";
    expect(validar(comoTexto)).toEqual([]);

    const comoNumero = planValido();
    comoNumero.conjuntos[0].anuncios[0].video_id = 1687598476101205;
    expect(validar(comoNumero)).toEqual([]);
  });

  it("rechaza un video_id que no es el id numérico del vídeo", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].video_id = "GL_6";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("VIDEO_ID_INVALIDO");
    expect(errores.find((e) => e.codigo === "VIDEO_ID_INVALIDO")!.ruta).toBe(
      "conjuntos[0].anuncios[0].video_id",
    );
  });

  it("acepta video_archivo (ruta local) en lugar de video_id", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].video_archivo = "videos/gl6.mp4";
    expect(validar(plan)).toEqual([]);
    expect(validar(plan, CONTRATO, ESTANDAR, { ejecutar: true })).toEqual([]);
  });

  it("acepta el archivo local junto al video_id: el id manda y la ruta sirve para transcribir", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].video_id = "1687598476101205";
    plan.conjuntos[0].anuncios[0].video_archivo = "videos/gl6.mp4";
    expect(codigos(validar(plan))).not.toContain("VIDEO_AMBIGUO");
  });

  it("rechaza archivo y enlace a la vez, que sí es ambiguo", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].video_archivo = "videos/gl6.mp4";
    plan.conjuntos[0].anuncios[0].video_url = "https://example.test/gl6.mp4";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("VIDEO_AMBIGUO");
  });

  it("rechaza un video_archivo vacío", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].video_archivo = "   ";
    expect(codigos(validar(plan))).toContain("VIDEO_ARCHIVO_INVALIDO");
  });

  it("en seco el vídeo es opcional; al ejecutar, falta si no hay ninguna de las dos formas", () => {
    const plan = planValido();
    expect(validar(plan)).toEqual([]);
    const errores = validar(plan, CONTRATO, ESTANDAR, { ejecutar: true });
    expect(codigos(errores)).toContain("ANUNCIO_SIN_VIDEO_ID");
    expect(errores.find((e) => e.codigo === "ANUNCIO_SIN_VIDEO_ID")!.ruta).toBe(
      "conjuntos[0].anuncios[0].video_id",
    );
  });

  it("al ejecutar, un video_archivo que no existe es error de validación, no un aviso", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].video_archivo = "videos/no-existe.mp4";
    const existeArchivo = () => false;
    expect(validar(plan, CONTRATO, ESTANDAR, { existeArchivo })).toEqual([]);
    const errores = validar(plan, CONTRATO, ESTANDAR, { ejecutar: true, existeArchivo });
    expect(codigos(errores)).toContain("VIDEO_ARCHIVO_INEXISTENTE");
  });
});

describe("validador del plan · sin red ni entorno", () => {
  it("el validador y sus dependencias no usan red, env ni fs", () => {
    const fuentes = [
      "scripts/lib/campana/util.mjs",
      "scripts/lib/campana/nombre.mjs",
      "scripts/lib/campana/validar.mjs",
      "scripts/lib/campana/payload.mjs",
      "scripts/lib/campana/texto.mjs",
    ];
    for (const rel of fuentes) {
      const src = readFileSync(join(RAIZ, rel), "utf8");
      expect(src, rel).not.toMatch(/\bfetch\s*\(/);
      expect(src, rel).not.toMatch(/graph\.facebook\.com/);
      expect(src, rel).not.toMatch(/process\.env/);
      expect(src, rel).not.toMatch(/node:fs/);
    }
  });
});

describe("validador del plan · varios municipios en un conjunto", () => {
  // El área que dibuja el dueño no es un círculo: son términos municipales.
  // Antes sólo se podía aproximar con un radio desde la sede, que se lleva por
  // delante lo que quedó fuera del área.
  function conCiudades(ciudades: any): any {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion = { tipo: "ciudades", ciudades };
    return plan;
  }

  it("acepta una lista de municipios con su clave de Meta", () => {
    const plan = conCiudades([
      { clave: "676278", nombre: "Carlet", pais: "ES" },
      { clave: "674306", nombre: "Benimodo", pais: "ES" },
    ]);
    expect(validar(plan)).toEqual([]);
  });

  it("rechaza un municipio sin clave, sin nombre o con país inválido", () => {
    const sinClave = validar(conCiudades([{ nombre: "Carlet", pais: "ES" }]));
    expect(sinClave.map((e: any) => e.codigo)).toContain("GEOLOCALIZACION_INVALIDA");

    const sinNombre = validar(conCiudades([{ clave: "676278", pais: "ES" }]));
    expect(sinNombre.map((e: any) => e.codigo)).toContain("GEOLOCALIZACION_INVALIDA");

    const paisMalo = validar(conCiudades([{ clave: "676278", nombre: "Carlet", pais: "ESP" }]));
    expect(paisMalo.map((e: any) => e.codigo)).toContain("GEOLOCALIZACION_INVALIDA");
  });

  it("rechaza la lista vacía y el campo que no es de este tipo", () => {
    const vacia = validar(conCiudades([]));
    expect(vacia.map((e: any) => e.codigo)).toContain("GEOLOCALIZACION_INVALIDA");

    const mezclada = validar(conCiudades([{ clave: "676278", nombre: "Carlet", pais: "ES", radio_km: 10 }]));
    expect(mezclada.map((e: any) => e.codigo)).toContain("CAMPO_DESCONOCIDO");
  });
});

describe("validador del plan · exclusiones geográficas", () => {
  // Un radio no distingue términos municipales: lo que el dueño deja fuera se
  // excluye por nombre o entra igual.
  it("acepta un radio con municipios excluidos", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion = {
      tipo: "radio",
      radio_km: 10,
      excluir: [{ clave: "2684621", nombre: "Alcira", pais: "ES" }],
    };
    expect(validar(plan)).toEqual([]);
  });

  it("rechaza una exclusión sin clave de Meta", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion = {
      tipo: "radio",
      radio_km: 10,
      excluir: [{ nombre: "Alcira", pais: "ES" }],
    };
    expect(validar(plan).map((e: any) => e.codigo)).toContain("GEOLOCALIZACION_INVALIDA");
  });

  it("una lista de exclusión vacía no se acepta en silencio", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion = { tipo: "radio", radio_km: 10, excluir: [] };
    expect(validar(plan).map((e: any) => e.codigo)).toContain("GEOLOCALIZACION_INVALIDA");
  });
});

describe("validador del plan · pines sueltos y provincias excluidas", () => {
  it("acepta varios pines con su radio y provincias excluidas", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion = {
      tipo: "radios",
      puntos: [
        { lat: 39.2219, lon: -0.5204, radio_km: 5 },
        { lat: 39.1717, lon: -0.5182, radio_km: 2 },
      ],
      excluir_regiones: [{ clave: "1019", nombre: "Comunidad de Madrid", pais: "ES" }],
    };
    expect(validar(plan)).toEqual([]);
  });

  it("rechaza un punto sin radio o con coordenadas fuera de rango", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion = {
      tipo: "radios",
      puntos: [{ lat: 120, lon: -0.52, radio_km: 0 }],
    };
    const codigos = validar(plan).map((e: any) => e.codigo);
    expect(codigos.filter((c: string) => c === "GEOLOCALIZACION_INVALIDA").length).toBeGreaterThanOrEqual(2);
  });
});

describe("validador del plan · geografía mixta, ciudades y pines a la vez (S10)", () => {
  /**
   * La campaña de Navidad de GOI (120250747244200097) no es un círculo ni una
   * ciudad suelta: incluye la ciudad de Ciudad Real con 19 millas Y dos pines de
   * 10 millas, y excluye Valencia, dos comunidades y nueve pines de 50 millas.
   * Antes el plan sólo sabía declarar una de las dos formas por conjunto, así
   * que la geografía se recortaba en silencio.
   */
  const PUNTOS_INCLUIDOS = [
    { lat: 38.811748, lon: -3.467011, radio_millas: 10 },
    { lat: 39.06384, lon: -3.637299, radio_millas: 10 },
  ];
  const PUNTOS_EXCLUIDOS = [
    { lat: 39.134037, lon: -5.485474, radio_millas: 50 },
    { lat: 39.431668, lon: -2.365357, radio_millas: 50 },
    { lat: 39.955789, lon: -4.013306, radio_millas: 50 },
    { lat: 41.077695, lon: -2.431275, radio_millas: 50 },
    { lat: 41.537092, lon: 2.193969, radio_millas: 50 },
    { lat: 41.790974, lon: -0.336183, radio_millas: 50 },
    { lat: 42.707198, lon: -1.958863, radio_millas: 50 },
    { lat: 43.356606, lon: -5.859009, radio_millas: 50 },
    { lat: 43.373112, lon: -3.848511, radio_millas: 50 },
  ];
  const geoDeNavidad = () => ({
    tipo: "mixta",
    ciudades: [{ clave: "680130", nombre: "Ciudad Real", pais: "ES", radio_millas: 19 }],
    puntos: PUNTOS_INCLUIDOS,
    tipos_ubicacion: ["frequently_in", "home", "recent"],
    excluir: [{ clave: "699854", nombre: "Valencia", pais: "ES" }],
    excluir_regiones: [
      { clave: "1024", nombre: "Andalucía", pais: "ES" },
      { clave: "1031", nombre: "Galicia", pais: "ES" },
    ],
    excluir_puntos: PUNTOS_EXCLUIDOS,
  });
  const planGoi = (geo: any) => {
    const plan = planValido();
    plan.clinica = "goi";
    plan.sede = "ciudad-real";
    plan.conjuntos[0].anuncios[0].texto_principal = `Implantes a medida. ${DIRECCION_CIUDAD_REAL}`;
    plan.conjuntos[0].geolocalizacion = geo;
    return plan;
  };
  const codigosDe = (geo: any) => validar(planGoi(geo), CONTRATO_GOI).map((e: any) => e.codigo);

  it("acepta la geografía completa de Navidad: 3 inclusiones y 12 exclusiones", () => {
    expect(validar(planGoi(geoDeNavidad()), CONTRATO_GOI)).toEqual([]);
  });

  it("acepta pines en kilómetros cuando el plan los declara así", () => {
    const geo = geoDeNavidad();
    geo.puntos = [{ lat: 38.811748, lon: -3.467011, radio_km: 16.09 }];
    expect(validar(planGoi(geo), CONTRATO_GOI)).toEqual([]);
  });

  it("rechaza una mixta sin ciudades ni pines", () => {
    const geo = geoDeNavidad();
    delete geo.ciudades;
    delete geo.puntos;
    expect(codigosDe(geo)).toContain("GEOLOCALIZACION_INVALIDA");
  });

  it("rechaza un pin sin unidad de radio o con las dos a la vez", () => {
    const sinRadio = geoDeNavidad();
    sinRadio.puntos = [{ lat: 38.811748, lon: -3.467011 }];
    expect(codigosDe(sinRadio)).toContain("GEOLOCALIZACION_INVALIDA");

    const dobleRadio = geoDeNavidad();
    dobleRadio.puntos = [{ lat: 38.811748, lon: -3.467011, radio_km: 10, radio_millas: 10 }];
    expect(codigosDe(dobleRadio)).toContain("GEOLOCALIZACION_INVALIDA");
  });

  it("rechaza coordenadas fuera de rango y claves de pin desconocidas", () => {
    const fueraDeRango = geoDeNavidad();
    fueraDeRango.puntos = [{ lat: 120, lon: -3.467011, radio_millas: 10 }];
    expect(codigosDe(fueraDeRango)).toContain("GEOLOCALIZACION_INVALIDA");

    const claveRara = geoDeNavidad();
    claveRara.puntos = [{ lat: 38.8, lon: -3.4, radio_millas: 10, radius: 10 }];
    expect(codigosDe(claveRara)).toContain("CAMPO_DESCONOCIDO");
  });

  it("rechaza un tipo de ubicación que Meta no devuelve en estas campañas", () => {
    const geo = geoDeNavidad();
    geo.tipos_ubicacion = ["home", "de_paso"];
    expect(codigosDe(geo)).toContain("GEOLOCALIZACION_INVALIDA");
  });

  it("rechaza una lista de pines de exclusión vacía", () => {
    const geo = geoDeNavidad();
    geo.excluir_puntos = [];
    expect(codigosDe(geo)).toContain("GEOLOCALIZACION_INVALIDA");
  });

  it("rechaza una ciudad de la lista con el radio de un pin", () => {
    const geo = geoDeNavidad();
    geo.ciudades = [{ clave: "680130", nombre: "Ciudad Real", pais: "ES", radio_km: 30 }];
    expect(codigosDe(geo)).toContain("CAMPO_DESCONOCIDO");
  });
});

describe("validador del plan · la landing es de la campaña (S17)", () => {
  // GOI tiene UNA sede con cuatro landings (/imp, /alineadores, /estetica,
  // /peques). El plan es el que dice cuál usa su campaña; sin `landing` manda
  // la de la sede en el contrato.
  const planGoi = () => {
    const plan = planValido();
    plan.clinica = "goi";
    plan.sede = "ciudad-real";
    // GOI no tiene coordenadas de sede en el contrato: su geografía va por
    // ciudad de Meta, no por radio desde la sede.
    plan.conjuntos[0].geolocalizacion = {
      tipo: "ciudad",
      clave: "680130",
      nombre: "Ciudad Real",
      pais: "ES",
      radio_millas: 19,
    };
    plan.conjuntos[0].anuncios[0].texto_principal = `Implantes a medida. ${DIRECCION_CIUDAD_REAL}`;
    return plan;
  };

  it("acepta una landing propia que está en el diccionario de motivos", () => {
    const plan = planGoi();
    plan.landing = "/imp";
    expect(validar(plan, CONTRATO_GOI)).toEqual([]);
  });

  it("acepta la landing de la sede cuando el plan no declara ninguna", () => {
    // El contrato de GOI deja /imp como landing de la sede.
    expect(validar(planGoi(), CONTRATO_GOI)).toEqual([]);
  });

  it("rechaza una landing que no está en el diccionario de motivos", () => {
    const plan = planGoi();
    plan.landing = "/implantes";
    const errores = validar(plan, CONTRATO_GOI);
    expect(errores.map((e: any) => e.codigo)).toContain("MOTIVO_DESCONOCIDO");
    expect(errores.find((e: any) => e.codigo === "MOTIVO_DESCONOCIDO")!.ruta).toBe("landing");
  });

  it("rechaza una landing sin barra inicial o con espacios", () => {
    for (const landing of ["imp", "/im p", ""]) {
      const plan = planGoi();
      plan.landing = landing;
      expect(validar(plan, CONTRATO_GOI).map((e: any) => e.codigo)).toContain("LANDING_INVALIDA");
    }
  });
});
