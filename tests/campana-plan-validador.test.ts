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

/** Plan mínimo válido: ABO, 1 conjunto con geo por radio, 1 anuncio con ángulo. */
function planValido(): any {
  return {
    version: 1,
    nombre: "Prueba ABO",
    clinica: "kp-dental",
    estructura: "ABO",
    presupuesto_conjunto: { tipo: "diario", importe: 25, moneda: "EUR" },
    conjuntos: [
      {
        nombre: "Moratalaz 10 km",
        geolocalizacion: { tipo: "radio", sede: "moratalaz", radio_km: 10 },
        anuncios: [{ video: "video-1", angulo: "precio" }],
      },
    ],
  };
}

function validar(
  plan: any,
  contrato: any = CONTRATO,
  estandar: any = ESTANDAR,
  modo: { ejecutar?: boolean; existeArchivo?: (ruta: string) => boolean } = {},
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

  it("acepta un anuncio con sede propia declarada en el contrato", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].sede = "av-asturias";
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

  it("rechaza una sede inexistente en la geolocalización", () => {
    const plan = planValido();
    plan.conjuntos[0].geolocalizacion.sede = "sede-inventada";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("SEDE_INEXISTENTE");
    expect(errores.find((e) => e.codigo === "SEDE_INEXISTENTE")!.ruta).toBe(
      "conjuntos[0].geolocalizacion.sede",
    );
  });

  it("rechaza una sede inexistente en el anuncio", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].sede = "sede-inventada";
    expect(codigos(validar(plan))).toContain("SEDE_INEXISTENTE");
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
      nombre: "Moratalaz 20 km",
      geolocalizacion: { tipo: "radio", sede: "moratalaz", radio_km: 20 },
      anuncios: [{ video: "video-2", angulo: "precio" }],
    });
    const errores = validar(plan);
    expect(codigos(errores)).toContain("ANGULO_REPETIDO");
    expect(errores.find((e) => e.codigo === "ANGULO_REPETIDO")!.ruta).toBe(
      "conjuntos[1].anuncios[0].angulo",
    );
  });

  it("rechaza un conjunto sin nombre", () => {
    const plan = planValido();
    delete plan.conjuntos[0].nombre;
    expect(codigos(validar(plan))).toContain("CONJUNTO_SIN_NOMBRE");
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
    plan.conjuntos[0].geolocalizacion = {
      tipo: "ciudad",
      sede: "ciudad-real",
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
      plan.conjuntos[0].geolocalizacion = {
        tipo: "ciudad",
        sede: "ciudad-real",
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
    conRadioKm.conjuntos[0].geolocalizacion = {
      tipo: "ciudad",
      sede: "ciudad-real",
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
    plan.conjuntos[0].anuncios[0].titulo = "texto escrito a mano";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("CAMPO_DESCONOCIDO");
    expect(errores.find((e) => e.codigo === "CAMPO_DESCONOCIDO")!.ruta).toBe(
      "conjuntos[0].anuncios[0].titulo",
    );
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

  it("rechaza declarar las dos formas a la vez: son excluyentes", () => {
    const plan = planValido();
    plan.conjuntos[0].anuncios[0].video_id = "1687598476101205";
    plan.conjuntos[0].anuncios[0].video_archivo = "videos/gl6.mp4";
    const errores = validar(plan);
    expect(codigos(errores)).toContain("VIDEO_AMBIGUO");
    expect(errores.find((e) => e.codigo === "VIDEO_AMBIGUO")!.ruta).toBe(
      "conjuntos[0].anuncios[0].video_archivo",
    );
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
