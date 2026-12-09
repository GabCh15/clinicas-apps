import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { construirPayload } from "../scripts/lib/campana/payload.mjs";
import { derivarNombres, periodo } from "../scripts/lib/campana/nombre.mjs";
import { formatearTexto } from "../scripts/lib/campana/texto.mjs";

/**
 * Ejecutor en seco (T3): arma el payload EXACTO de la API de Meta a partir del
 * plan, sin llamar a la red. Todo lo que viene del estándar se copia tal cual
 * (S14): si el estándar cambia, este test tiene que cambiar con él.
 */
const RAIZ = process.cwd();

function leerYaml(rel: string): any {
  return parseYaml(readFileSync(join(RAIZ, rel), "utf8"));
}

const ESTANDAR = leerYaml("campaigns/estandar.yaml");
const CONTRATO = leerYaml("campaigns/clinicas/kp-dental.yaml");
const PLAN_REAL = leerYaml("campaigns/planes/kp-moratalaz.yaml");
const CONTRATO_GOI = leerYaml("campaigns/clinicas/goi.yaml");
const PLAN_GOI = leerYaml("campaigns/planes/goi-alineadores.yaml");

const URL_TAGS_ESTANDAR =
  "utm_source=meta&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad.id}}&utm_term={{adset.id}}";

const DIRECCION_MORATALAZ = "Cl. de la Hacienda de Pavones 89, Moratalaz, 28030 Madrid";
const DIRECCION_CIUDAD_REAL = "Calle Alamillo Alto 4, local 2, Ciudad Real (España)";

/** S17 · mes de noviembre de 2026: el nombre lleva el periodo, no la fecha. */
const NOVIEMBRE_2026 = new Date(2026, 10, 20, 12, 0);

const NOMBRE_CBO = "KP | MORATALAZ | IMPLANTES | CBO 40 | LANDING | NOV2026";
const NOMBRE_GOI = "GOI | ALINEADORES | ABO 15 | LANDING | NOV2026";

function planCbo(): any {
  return {
    version: 1,
    clinica: "kp-dental",
    sede: "moratalaz",
    estructura: "CBO",
    presupuesto_campana: { tipo: "diario", importe: 40, moneda: "EUR" },
    conjuntos: [
      {
        geolocalizacion: { tipo: "radio", radio_km: 5 },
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

const payloadCbo = () =>
  construirPayload({ plan: planCbo(), estandar: ESTANDAR, contrato: CONTRATO, fecha: NOVIEMBRE_2026 });

describe("payload en seco · campaña", () => {
  it("arma el payload completo de un plan CBO (golden)", () => {
    expect(payloadCbo()).toEqual({
      cuenta: "act_1731633664661123",
      clinica: "kp-dental",
      sede: "moratalaz",
      estructura: "CBO",
      campana: {
        nombre: NOMBRE_CBO,
        objective: "OUTCOME_LEADS",
        status: "PAUSED",
        buying_type: "AUCTION",
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        special_ad_categories: [],
        is_adset_budget_sharing_enabled: false,
        daily_budget: 4000,
      },
      conjuntos: [
        {
          nombre: "KP | MORATALAZ | IMPLANTES | 01",
          status: "PAUSED",
          destination_type: "UNDEFINED",
          optimization_goal: "OFFSITE_CONVERSIONS",
          billing_event: "IMPRESSIONS",
          targeting: {
            targeting_automation: { advantage_audience: 0 },
            publisher_platforms: ["facebook", "instagram", "audience_network"],
            facebook_positions: ["feed", "right_hand_column", "story", "facebook_reels"],
            instagram_positions: ["stream", "explore_home", "story", "reels"],
            audience_network_positions: ["classic", "rewarded_video"],
            age_min: 18,
            age_max: 65,
            genders: [1, 2],
            geo_locations: {
              custom_locations: [
                {
                  latitude: 40.4002357,
                  longitude: -3.6337541,
                  radius: 5,
                  distance_unit: "kilometer",
                },
              ],
            },
          },
          promoted_object: {
            pixel_id: "1691749648376135",
            custom_event_type: "OTHER",
            custom_event_str: "user_lead",
            smart_pse_enabled: false,
          },
          dsa_beneficiary: "CLINICA DENTAL KP SL",
          dsa_payor: "CLINICA DENTAL KP SL",
          anuncios: [
            {
              nombre: "KP | MORATALAZ | IMPLANTES | 01 · precio",
              angulo: "precio",
              multi_advertiser_ads_opted_out: true,
              video: "video-1",
              titulo: "Implantes dentales en Moratalaz",
              texto_principal: `Implantes a medida para tu caso. ${DIRECCION_MORATALAZ}`,
              sede: "moratalaz",
              status: "PAUSED",
              creative: {
                page_id: "1049667098231630",
                destination_type: "WEBSITE",
                call_to_action_type: "LEARN_MORE",
                link: "https://kp-dental.publiparadentistas.com/moratalaz",
                url_tags: URL_TAGS_ESTANDAR,
                instant_form: false,
                browser_add_ons: [],
              },
            },
          ],
        },
      ],
    });
  });

  it("CBO deja el presupuesto en la campaña y no en los conjuntos (S1)", () => {
    const payload = payloadCbo();
    expect(payload.campana.daily_budget).toBe(4000);
    for (const conjunto of payload.conjuntos) {
      expect(conjunto).not.toHaveProperty("daily_budget");
    }
  });

  it("ABO pone el presupuesto en cada conjunto y no en la campaña (S1)", () => {
    const payload = construirPayload({
      plan: PLAN_REAL,
      estandar: ESTANDAR,
      contrato: CONTRATO,
      fecha: NOVIEMBRE_2026,
    });
    expect(payload.estructura).toBe("ABO");
    expect(payload.campana).not.toHaveProperty("daily_budget");
    expect(payload.conjuntos.map((c: any) => c.daily_budget)).toEqual([2500, 2500]);
  });

  it("todo se crea en PAUSED (S12: nada se activa solo)", () => {
    const payload = construirPayload({ plan: PLAN_REAL, estandar: ESTANDAR, contrato: CONTRATO });
    expect(payload.campana.status).toBe("PAUSED");
    for (const conjunto of payload.conjuntos) {
      expect(conjunto.status).toBe("PAUSED");
      for (const anuncio of conjunto.anuncios) expect(anuncio.status).toBe("PAUSED");
    }
  });
});

describe("payload en seco · plan de ejemplo real (kp-moratalaz)", () => {
  const payload = construirPayload({ plan: PLAN_REAL, estandar: ESTANDAR, contrato: CONTRATO });

  it("2 conjuntos con 25 €/día cada uno y 4 anuncios con ángulo", () => {
    expect(payload.conjuntos).toHaveLength(2);
    expect(payload.conjuntos.map((c: any) => c.daily_budget)).toEqual([2500, 2500]);
    const anuncios = payload.conjuntos.flatMap((c: any) => c.anuncios);
    expect(anuncios).toHaveLength(4);
    expect(new Set(anuncios.map((a: any) => a.angulo)).size).toBe(4);
  });

  it("geolocalización por radio en km sobre las coordenadas de la sede moratalaz (S10)", () => {
    expect(payload.conjuntos[0].targeting.geo_locations).toEqual({
      custom_locations: [
        { latitude: 40.4002357, longitude: -3.6337541, radius: 10, distance_unit: "kilometer" },
      ],
    });
    expect(payload.conjuntos[1].targeting.geo_locations).toEqual({
      custom_locations: [
        { latitude: 40.4002357, longitude: -3.6337541, radius: 20, distance_unit: "kilometer" },
      ],
    });
  });

  it("targeting completo traducido a la API, con el estándar copiado tal cual", () => {
    for (const conjunto of payload.conjuntos) {
      expect(conjunto.targeting).toEqual({
        publisher_platforms: ["facebook", "instagram", "audience_network"],
        facebook_positions: ESTANDAR.conjunto.facebook_positions,
        instagram_positions: ESTANDAR.conjunto.instagram_positions,
        audience_network_positions: ESTANDAR.conjunto.audience_network_positions,
        age_min: ESTANDAR.conjunto.edad_minima,
        age_max: ESTANDAR.conjunto.edad_maxima,
        genders: [1, 2],
        geo_locations: conjunto.targeting.geo_locations,
        targeting_automation: { advantage_audience: 0 },
      });
      // S3/S4: nada de lo excluido viaja en el payload.
      const serializado = JSON.stringify(conjunto.targeting);
      for (const excluida of ESTANDAR.conjunto.excluidas) {
        expect(serializado).not.toContain(excluida);
      }
      // S2 · el evento va como par dentro de promoted_object, no como string suelto.
      expect(conjunto.promoted_object).toEqual({
        pixel_id: CONTRATO.meta.pixel,
        custom_event_type: "OTHER",
        custom_event_str: "user_lead",
        smart_pse_enabled: false,
      });
      expect(conjunto.anuncios.every((a: any) => a.multi_advertiser_ads_opted_out)).toBe(true);
      // Meta devuelve UNDEFINED para conversiones en el sitio web (S2/S14).
      expect(conjunto.destination_type).toBe("UNDEFINED");
      expect(conjunto.optimization_goal).toBe("OFFSITE_CONVERSIONS");
      expect(conjunto.billing_event).toBe("IMPRESSIONS");
      expect(conjunto.targeting.audience_network_positions).toEqual(["classic", "rewarded_video"]);
    }
  });

  it("cada anuncio lleva su creativo: destino, LEARN_MORE, url_tags exactos, sin formulario ni complementos", () => {
    for (const conjunto of payload.conjuntos) {
      for (const anuncio of conjunto.anuncios) {
        expect(anuncio.creative).toEqual({
          page_id: CONTRATO.meta.pagina,
          destination_type: "WEBSITE",
          call_to_action_type: "LEARN_MORE",
          link: "https://kp-dental.publiparadentistas.com/moratalaz",
          url_tags: URL_TAGS_ESTANDAR,
          instant_form: false,
          browser_add_ons: [],
        });
        expect(anuncio.creative.url_tags).toBe(ESTANDAR.anuncio.url_tags);
      }
    }
  });

  it("cada anuncio viaja con su título y su texto principal, que cierra con la dirección de la sede (S16)", () => {
    const payload = construirPayload({ plan: PLAN_REAL, estandar: ESTANDAR, contrato: CONTRATO });
    const anuncios = payload.conjuntos.flatMap((c: any) => c.anuncios);
    expect(anuncios).toHaveLength(4);
    for (const anuncio of anuncios) {
      expect(typeof anuncio.titulo).toBe("string");
      expect(anuncio.titulo.trim()).not.toBe("");
      expect(anuncio.texto_principal).toContain(DIRECCION_MORATALAZ);
    }
    expect(new Set(anuncios.map((a: any) => a.titulo)).size).toBe(4);
  });
});

describe("plan espejo de la campaña viva de GOI", () => {
  // Valores leídos de la API para la campaña viva 120250361176390097
  // ("GOI | ALINEADORES | ABO 15 | Landing | NOV2026"). El plan espejo tiene que
  // reproducirlos campo por campo; el nombre, que desde S17 se deriva, coincide
  // salvo el canal, que el ejecutor compone en mayúsculas (LANDING).
  const payload = construirPayload({
    plan: PLAN_GOI,
    estandar: ESTANDAR,
    contrato: CONTRATO_GOI,
    fecha: NOVIEMBRE_2026,
  });

  it("reproduce la campaña viva campo por campo (campaña, conjuntos, anuncios)", () => {
    expect(payload).toEqual({
      cuenta: "act_895761574683975",
      clinica: "goi",
      sede: "ciudad-real",
      estructura: "ABO",
      campana: {
        nombre: NOMBRE_GOI,
        objective: "OUTCOME_LEADS",
        status: "PAUSED",
        buying_type: "AUCTION",
        special_ad_categories: [],
        is_adset_budget_sharing_enabled: false,
      },
      conjuntos: ["GL_6", "GL_8"].map((clave, i) => ({
        nombre: `GOI | ALINEADORES | 0${i + 1}`,
        status: "PAUSED",
        daily_budget: 1500,
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        destination_type: "UNDEFINED",
        optimization_goal: "OFFSITE_CONVERSIONS",
        billing_event: "IMPRESSIONS",
        targeting: {
          targeting_automation: { advantage_audience: 0 },
          publisher_platforms: ["facebook", "instagram", "audience_network"],
          facebook_positions: ["feed", "right_hand_column", "story", "facebook_reels"],
          instagram_positions: ["stream", "explore_home", "story", "reels"],
          audience_network_positions: ["classic", "rewarded_video"],
          age_min: 18,
          age_max: 65,
          genders: [1, 2],
          geo_locations: {
            cities: [
              {
                key: "680130",
                name: "Ciudad Real",
                country: "ES",
                radius: 19,
                distance_unit: "mile",
              },
            ],
          },
        },
        promoted_object: {
          pixel_id: "1004549135289397",
          custom_event_type: "OTHER",
          custom_event_str: "user_lead",
          smart_pse_enabled: false,
        },
        dsa_beneficiary: "Clínica Dental Goi",
        dsa_payor: "Clínica Dental Goi",
        anuncios: [
          {
            nombre: `GOI | ALINEADORES | 0${i + 1} · ${i === 0 ? "alineadores-invisibles" : "dientes-sin-brackets"}`,
            angulo: i === 0 ? "alineadores-invisibles" : "dientes-sin-brackets",
            multi_advertiser_ads_opted_out: true,
            video: clave,
            video_id: PLAN_GOI.conjuntos[i].anuncios[0].video_id,
            titulo: PLAN_GOI.conjuntos[i].anuncios[0].titulo,
            texto_principal: PLAN_GOI.conjuntos[i].anuncios[0].texto_principal,
            sede: "ciudad-real",
            status: "PAUSED",
            creative: {
              page_id: "225598981314319",
              destination_type: "WEBSITE",
              call_to_action_type: "LEARN_MORE",
              link: "https://goi.publiparadentistas.com/alineadores",
              url_tags: URL_TAGS_ESTANDAR,
              instant_form: false,
              browser_add_ons: [],
            },
          },
        ],
      })),
    });
  });

  it("dos conjuntos ABO de 15 €/día con un anuncio cada uno (S1, S13)", () => {
    expect(payload.campana).not.toHaveProperty("daily_budget");
    expect(payload.conjuntos.map((c: any) => c.daily_budget)).toEqual([1500, 1500]);
    expect(payload.conjuntos.flatMap((c: any) => c.anuncios)).toHaveLength(2);
  });

  it("la geografía sale del plan y no del estándar (S10): Ciudad Real, 19 millas", () => {
    for (const conjunto of payload.conjuntos) {
      expect(conjunto.targeting.geo_locations).toEqual({
        cities: [
          { key: "680130", name: "Ciudad Real", country: "ES", radius: 19, distance_unit: "mile" },
        ],
      });
    }
  });

  it("el plan lleva los textos y cierran con la dirección de Ciudad Real (S16)", () => {
    const anuncios = payload.conjuntos.flatMap((c: any) => c.anuncios);
    expect(anuncios.map((a: any) => a.titulo)).toEqual([
      PLAN_GOI.conjuntos[0].anuncios[0].titulo,
      PLAN_GOI.conjuntos[1].anuncios[0].titulo,
    ]);
    for (const anuncio of anuncios) {
      expect(anuncio.texto_principal.endsWith(DIRECCION_CIUDAD_REAL)).toBe(true);
    }
  });

  it("cada anuncio lleva el video_id real del vídeo ya subido (T4)", () => {
    expect(payload.conjuntos.map((c: any) => c.anuncios[0].video_id)).toEqual([
      "1687598476101205",
      "2464465230630194",
    ]);
  });
});

describe("payload en seco · la sede es de la campaña (S15)", () => {
  /** El mismo plan de KP, con la otra sede real de la clínica. */
  const planEnAvAsturias = () => ({
    ...structuredClone(PLAN_REAL),
    sede: "av-asturias",
  });

  it("la geografía de todos los conjuntos sale de la sede del plan", () => {
    const payload = construirPayload({
      plan: planEnAvAsturias(),
      estandar: ESTANDAR,
      contrato: CONTRATO,
      fecha: NOVIEMBRE_2026,
    });
    for (const conjunto of payload.conjuntos) {
      expect(conjunto.targeting.geo_locations.custom_locations[0]).toMatchObject({
        latitude: CONTRATO.sedes["av-asturias"].coordenadas.lat,
        longitude: CONTRATO.sedes["av-asturias"].coordenadas.lon,
        distance_unit: "kilometer",
      });
    }
    // Los radios siguen siendo los de cada conjunto: lo que cambia es la sede.
    expect(payload.conjuntos.map((c: any) => c.targeting.geo_locations.custom_locations[0].radius)).toEqual([
      10, 20,
    ]);
  });

  it("el creativo apunta a la landing de la sede del plan y el anuncio la declara", () => {
    const payload = construirPayload({
      plan: planEnAvAsturias(),
      estandar: ESTANDAR,
      contrato: CONTRATO,
      fecha: NOVIEMBRE_2026,
    });
    for (const conjunto of payload.conjuntos) {
      for (const anuncio of conjunto.anuncios) {
        expect(anuncio.sede).toBe("av-asturias");
        expect(anuncio.creative.link).toBe("https://kp-dental.publiparadentistas.com/av-asturias");
      }
    }
  });

  it("el payload declara una sola sede, en la campaña: ningún conjunto la repite", () => {
    const payload = construirPayload({
      plan: PLAN_REAL,
      estandar: ESTANDAR,
      contrato: CONTRATO,
      fecha: NOVIEMBRE_2026,
    });
    expect(payload.sede).toBe("moratalaz");
    for (const conjunto of payload.conjuntos) {
      expect(conjunto).not.toHaveProperty("sede");
      expect(conjunto.targeting.geo_locations.custom_locations).toHaveLength(1);
    }
  });
});

describe("nombre derivado (S17)", () => {
  const nombres = (plan: any, contrato: any = CONTRATO) =>
    derivarNombres({ plan, estandar: ESTANDAR, contrato, fecha: NOVIEMBRE_2026 });

  it("el periodo es MES-AAAA en español, en mayúsculas y sin guion", () => {
    expect(periodo(new Date(2026, 10, 1))).toBe("NOV2026");
    expect(periodo(new Date(2026, 0, 31))).toBe("ENE2026");
    expect(periodo(new Date(2026, 11, 31, 23, 59))).toBe("DIC2026");
    expect(periodo(new Date(2027, 7, 15))).toBe("AGO2027");
    // Los doce meses, con sus tres letras exactas.
    expect(
      Array.from({ length: 12 }, (_, mes) => periodo(new Date(2026, mes, 15))),
    ).toEqual([
      "ENE2026",
      "FEB2026",
      "MAR2026",
      "ABR2026",
      "MAY2026",
      "JUN2026",
      "JUL2026",
      "AGO2026",
      "SEP2026",
      "OCT2026",
      "NOV2026",
      "DIC2026",
    ]);
  });

  it("compone el nombre de la campaña desde el plan y el contrato (GOI, una sede)", () => {
    const derivado = nombres(PLAN_GOI, CONTRATO_GOI);
    expect(derivado.campana).toBe(NOMBRE_GOI);
    expect(derivado.motivo).toBe("ALINEADORES");
    expect(derivado.periodo).toBe("NOV2026");
    expect(derivado.canal).toBe("LANDING");
    // GOI tiene una sola sede en su contrato: la sede no va en el nombre.
    expect(derivado.conSede).toBe(false);
  });

  it("con más de una sede en el contrato la sede entra en el nombre: las dos de KP", () => {
    expect(nombres(PLAN_REAL).campana).toBe("KP | MORATALAZ | IMPLANTES | ABO 25 | LANDING | NOV2026");
    const avAsturias = nombres({ ...structuredClone(PLAN_REAL), sede: "av-asturias" });
    expect(avAsturias.campana).toBe(
      "KP | AV. DE ASTURIAS | IMPLANTES | ABO 25 | LANDING | NOV2026",
    );
    expect(avAsturias.conSede).toBe(true);
  });

  it("el canal sale del plan y por defecto es LANDING", () => {
    const plan = structuredClone(PLAN_GOI);
    delete plan.canal;
    expect(nombres(plan, CONTRATO_GOI).canal).toBe("LANDING");
    expect(nombres(plan, CONTRATO_GOI).campana).toBe(NOMBRE_GOI);
    plan.canal = "whatsapp";
    expect(nombres(plan, CONTRATO_GOI).campana).toBe("GOI | ALINEADORES | ABO 15 | WHATSAPP | NOV2026");
  });

  it("los conjuntos derivan su nombre con NN a dos dígitos: el vídeo no va en el nombre", () => {
    expect(nombres(PLAN_GOI, CONTRATO_GOI).conjuntos).toEqual([
      "GOI | ALINEADORES | 01",
      "GOI | ALINEADORES | 02",
    ]);
    expect(nombres(PLAN_REAL).conjuntos).toEqual([
      "KP | MORATALAZ | IMPLANTES | 01",
      "KP | MORATALAZ | IMPLANTES | 02",
    ]);
  });

  it("el nombre del conjunto resuelto y el ángulo componen el del anuncio", () => {
    const payload = construirPayload({
      plan: PLAN_GOI,
      estandar: ESTANDAR,
      contrato: CONTRATO_GOI,
      fecha: NOVIEMBRE_2026,
    });
    expect(payload.conjuntos.map((c: any) => c.anuncios[0].nombre)).toEqual([
      "GOI | ALINEADORES | 01 · alineadores-invisibles",
      "GOI | ALINEADORES | 02 · dientes-sin-brackets",
    ]);
    // El vídeo vive en el anuncio, no en el nombre de ningún objeto.
    expect(payload.conjuntos.map((c: any) => c.nombre).join(" ")).not.toContain("GL_");
  });

  it("el presupuesto del nombre sale de la estructura: campaña en CBO, conjunto en ABO", () => {
    expect(nombres(planCbo()).campana).toBe(NOMBRE_CBO);
    const conDecimales = planCbo();
    conDecimales.presupuesto_campana.importe = 12.5;
    expect(nombres(conDecimales).campana).toBe(
      "KP | MORATALAZ | IMPLANTES | CBO 12,5 | LANDING | NOV2026",
    );
  });
});

describe("salida legible del dry-run", () => {
  const payload = construirPayload({
    plan: PLAN_REAL,
    estandar: ESTANDAR,
    contrato: CONTRATO,
    fecha: NOVIEMBRE_2026,
  });
  const texto = formatearTexto(payload, {
    derivado: derivarNombres({
      plan: PLAN_REAL,
      estandar: ESTANDAR,
      contrato: CONTRATO,
      fecha: NOVIEMBRE_2026,
    }),
  });

  it("muestra el nombre derivado de la campaña y el de cada conjunto (S17)", () => {
    expect(texto).toContain("KP | MORATALAZ | IMPLANTES | ABO 25 | LANDING | NOV2026");
    expect(texto).toContain("KP | MORATALAZ | IMPLANTES | 01");
    expect(texto).toContain("nombre derivado");
    expect(texto).toContain("motivo IMPLANTES");
    expect(texto).toContain("periodo NOV2026");
  });

  it("muestra la estructura, la cuenta y que todo va en PAUSED", () => {
    expect(texto).toContain("ABO");
    expect(texto).toContain("act_1731633664661123");
    expect(texto).toContain("PAUSED");
    expect(texto).toContain("25,00 €");
  });

  it("muestra la sede de la campaña y el título y texto principal de cada anuncio (S15/S16)", () => {
    expect(texto).toContain("Sede: moratalaz");
    for (const anuncio of payload.conjuntos.flatMap((c: any) => c.anuncios)) {
      expect(texto).toContain(`título: ${anuncio.titulo}`);
      expect(texto).toContain(anuncio.texto_principal);
    }
    expect(texto).toContain(DIRECCION_MORATALAZ);
  });

  it("muestra cada conjunto con su targeting y cada anuncio con su ángulo y creativo", () => {
    expect(texto).toContain("Moratalaz");
    expect(texto).toContain("publisher_platforms: facebook, instagram, audience_network");
    expect(texto).toContain("radius: 10 km");
    for (const anuncio of payload.conjuntos.flatMap((c: any) => c.anuncios)) {
      expect(texto).toContain(anuncio.angulo);
      expect(texto).toContain(anuncio.video);
    }
    expect(texto).toContain("LEARN_MORE");
    expect(texto).toContain(URL_TAGS_ESTANDAR);
  });

  it("muestra el destino, el objetivo del conjunto y el evento completo del estándar", () => {
    expect(texto).toContain("destination_type: UNDEFINED");
    expect(texto).toContain("optimization_goal: OFFSITE_CONVERSIONS");
    expect(texto).toContain("billing_event: IMPRESSIONS");
    expect(texto).toContain("audience_network_positions: classic, rewarded_video");
    expect(texto).toContain("custom_event_type: OTHER");
    expect(texto).toContain("custom_event_str: user_lead");
    expect(texto).toContain("smart_pse_enabled: false");
  });
});

describe("salida legible del plan espejo de GOI", () => {
  const payload = construirPayload({
    plan: PLAN_GOI,
    estandar: ESTANDAR,
    contrato: CONTRATO_GOI,
    fecha: NOVIEMBRE_2026,
  });
  const texto = formatearTexto(payload, {
    derivado: derivarNombres({
      plan: PLAN_GOI,
      estandar: ESTANDAR,
      contrato: CONTRATO_GOI,
      fecha: NOVIEMBRE_2026,
    }),
  });

  it("no incluye la sede en el nombre: GOI tiene una sola (S17)", () => {
    expect(texto).toContain("GOI | ALINEADORES | ABO 15 | LANDING | NOV2026");
    expect(texto).not.toContain("CIUDAD-REAL |");
    expect(texto).toContain("clínica GOI");
  });

  it("muestra la geografía por ciudad con su radio en millas (S10)", () => {
    expect(texto).toContain("ciudad Ciudad Real (680130, ES)");
    expect(texto).toContain("19 mi");
  });

  it("muestra los dos conjuntos de 15 €/día y los dos anuncios", () => {
    expect(texto).toContain("15,00 €/día");
    expect(texto).toContain("GL_6");
    expect(texto).toContain("GL_8");
    expect(texto).toContain("LEARN_MORE");
    expect(texto).toContain("https://goi.publiparadentistas.com/alineadores");
  });

  it("muestra la sede Ciudad Real y los textos que cierran con su dirección", () => {
    expect(texto).toContain("Sede: ciudad-real");
    expect(texto).toContain(DIRECCION_CIUDAD_REAL);
  });
});

describe("CLI scripts/campana.mjs", () => {
  /** S17 · la fecha del periodo se fija para que el nombre sea determinista. */
  const FECHA = "2026-11-20";
  const correr = (...args: string[]) =>
    execFileSync(process.execPath, ["scripts/campana.mjs", ...args], {
      cwd: RAIZ,
      encoding: "utf8",
      env: { ...process.env, CAMPANA_FECHA: FECHA },
    });

  it("--dry-run --json imprime el mismo payload que la librería", () => {
    const salida = correr("campaigns/planes/kp-moratalaz.yaml", "--dry-run", "--json");
    const payload = construirPayload({
      plan: PLAN_REAL,
      estandar: ESTANDAR,
      contrato: CONTRATO,
      fecha: new Date(2026, 10, 20),
    });
    expect(JSON.parse(salida)).toEqual(payload);
    expect(JSON.parse(salida).campana.nombre).toBe(
      "KP | MORATALAZ | IMPLANTES | ABO 25 | LANDING | NOV2026",
    );
  });

  it("--dry-run sin --json imprime la salida legible con el nombre derivado", () => {
    const salida = correr("campaigns/planes/kp-moratalaz.yaml", "--dry-run");
    expect(salida).toContain("Moratalaz");
    expect(salida).toContain("LEARN_MORE");
    expect(salida).toContain("KP | MORATALAZ | IMPLANTES | ABO 25 | LANDING | NOV2026");
    expect(() => JSON.parse(salida)).toThrow();
  });

  it("--dry-run --json del plan espejo de GOI imprime el mismo payload que la librería", () => {
    const salida = correr("campaigns/planes/goi-alineadores.yaml", "--dry-run", "--json");
    const payload = construirPayload({
      plan: PLAN_GOI,
      estandar: ESTANDAR,
      contrato: CONTRATO_GOI,
      fecha: new Date(2026, 10, 20),
    });
    expect(JSON.parse(salida)).toEqual(payload);
    // Los cuatro valores que Meta devuelve para la campaña viva.
    const conjunto = JSON.parse(salida).conjuntos[0];
    expect(conjunto.destination_type).toBe("UNDEFINED");
    expect(conjunto.optimization_goal).toBe("OFFSITE_CONVERSIONS");
    expect(conjunto.billing_event).toBe("IMPRESSIONS");
    expect(conjunto.targeting.audience_network_positions).toEqual(["classic", "rewarded_video"]);
  });

  it("un plan que todavía declara nombre no valida: sale con 1 y no imprime payload (S17)", () => {
    const carpeta = mkdtempSync(join(tmpdir(), "campana-plan-"));
    const ruta = join(carpeta, "con-nombre.yaml");
    const plan: any = structuredClone(PLAN_REAL);
    plan.nombre = "GOI | ALINEADORES | ABO 15 | Landing | NOV2026";
    writeFileSync(ruta, stringifyYaml(plan), "utf8");
    let salida: any;
    try {
      correr(ruta, "--dry-run", "--json");
    } catch (error: any) {
      salida = error;
    } finally {
      rmSync(carpeta, { recursive: true, force: true });
    }
    expect(salida.status).toBe(1);
    expect(salida.stderr).toContain("[NOMBRE_EN_PLAN]");
    expect(salida.stdout).toBe("");
  });

  it("--dry-run del plan espejo de GOI sale con código 0 y muestra la geografía", () => {
    const salida = correr("campaigns/planes/goi-alineadores.yaml", "--dry-run");
    expect(salida).toContain("Ciudad Real");
    expect(salida).toContain("15,00 €");
    expect(salida).toContain("UNDEFINED");
  });

  it("en seco, un plan sin título o sin texto principal no valida: sale con 1 y lista el código (S16)", () => {
    const carpeta = mkdtempSync(join(tmpdir(), "campana-plan-"));
    const sinTitulo = join(carpeta, "sin-titulo.yaml");
    const planSinTitulo = structuredClone(PLAN_REAL);
    delete planSinTitulo.conjuntos[0].anuncios[0].titulo;
    writeFileSync(sinTitulo, stringifyYaml(planSinTitulo), "utf8");
    const sinTexto = join(carpeta, "sin-texto.yaml");
    const planSinTexto = structuredClone(PLAN_REAL);
    planSinTexto.conjuntos[0].anuncios[0].texto_principal = "Sin la dirección al cierre.";
    writeFileSync(sinTexto, stringifyYaml(planSinTexto), "utf8");
    let titulo: any;
    let texto: any;
    try {
      try {
        correr(sinTitulo, "--dry-run", "--json");
      } catch (error: any) {
        titulo = error;
      }
      try {
        correr(sinTexto, "--dry-run", "--json");
      } catch (error: any) {
        texto = error;
      }
    } finally {
      rmSync(carpeta, { recursive: true, force: true });
    }
    expect(titulo.status).toBe(1);
    expect(titulo.stderr).toContain("[ANUNCIO_SIN_TITULO]");
    expect(titulo.stdout).toBe("");
    expect(texto.status).toBe(1);
    expect(texto.stderr).toContain("[TEXTO_SIN_DIRECCION]");
    expect(texto.stdout).toBe("");
  });

  it("un plan con la sede dentro de un conjunto no valida: sale con 1 (S15)", () => {
    const carpeta = mkdtempSync(join(tmpdir(), "campana-plan-"));
    const ruta = join(carpeta, "sede-en-conjunto.yaml");
    const plan = structuredClone(PLAN_REAL);
    plan.conjuntos[0].sede = "av-asturias";
    writeFileSync(ruta, stringifyYaml(plan), "utf8");
    let salida: any;
    try {
      correr(ruta, "--dry-run", "--json");
    } catch (error: any) {
      salida = error;
    } finally {
      rmSync(carpeta, { recursive: true, force: true });
    }
    expect(salida.status).toBe(1);
    expect(salida.stderr).toContain("[SEDE_EN_CONJUNTO]");
    expect(salida.stdout).toBe("");
  });

  it("sin --dry-run no ejecuta nada: T4 no está implementado", () => {
    let salida: any;
    try {
      correr("campaigns/planes/kp-moratalaz.yaml");
    } catch (error: any) {
      salida = error;
    }
    expect(salida.status).toBe(2);
    expect(salida.stderr).toContain("--dry-run");
  });

  it("con un plan inexistente sale con código 2 y nombra el archivo", () => {
    let salida: any;
    try {
      correr("campaigns/planes/no-existe.yaml", "--dry-run");
    } catch (error: any) {
      salida = error;
    }
    expect(salida.status).toBe(2);
    expect(salida.stderr).toContain("no-existe.yaml");
  });

  it("con un plan fuera del estándar no imprime payload, lista los errores y sale con código 1", () => {
    const carpeta = mkdtempSync(join(tmpdir(), "campana-plan-"));
    const ruta = join(carpeta, "plan-invalido.yaml");
    const plan = { ...PLAN_REAL, conjuntos: [] };
    writeFileSync(ruta, stringifyYaml(plan), "utf8");
    let salida: any;
    try {
      correr(ruta, "--dry-run", "--json");
    } catch (error: any) {
      salida = error;
    } finally {
      rmSync(carpeta, { recursive: true, force: true });
    }
    expect(salida.status).toBe(1);
    expect(salida.stderr).toContain("[SIN_CONJUNTOS]");
    expect(salida.stdout).toBe("");
  });
});

describe("payload en seco · varios municipios", () => {
  it("traduce cada municipio a una ciudad de Meta y no inventa radios", async () => {
    const plan = planCbo();
    plan.conjuntos[0].geolocalizacion = {
      tipo: "ciudades",
      ciudades: [
        { clave: "676278", nombre: "Carlet", pais: "ES" },
        { clave: "689612", nombre: "Masalavés", pais: "ES", radio_millas: 10 },
      ],
    };
    const payload = construirPayload({ plan, estandar: ESTANDAR, contrato: CONTRATO, fecha: NOVIEMBRE_2026 });
    const cities = payload.conjuntos[0].targeting.geo_locations.cities;
    // Sin radio declarado no viaja radio: Meta usa el término municipal.
    expect(cities[0]).toEqual({ key: "676278", name: "Carlet", country: "ES" });
    expect(cities[1]).toEqual({ key: "689612", name: "Masalavés", country: "ES", radius: 10, distance_unit: "mile" });
  });
});

describe("payload en seco · geografía mixta, ciudades y pines (S10)", () => {
  /**
   * La campaña de Navidad de GOI incluye ciudad + pines y excluye ciudad +
   * comunidades + pines. El payload tiene que llevar las tres formas de
   * inclusión y las tres de exclusión, con la unidad que declara el plan.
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
  const planGoiImplantes = () => ({
    version: 1,
    clinica: "goi",
    sede: "ciudad-real",
    estructura: "CBO",
    presupuesto_campana: { tipo: "diario", importe: 100, moneda: "EUR" },
    conjuntos: [
      {
        geolocalizacion: {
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
        },
        anuncios: [
          {
            video: "implantes-01",
            angulo: "precio-implantes",
            titulo: "Implantes dentales en Ciudad Real",
            texto_principal: `Implantes a medida para tu caso. ${DIRECCION_CIUDAD_REAL}`,
          },
        ],
      },
    ],
  });
  const payloadGoi = (cambios: (plan: any) => void = () => {}) => {
    const plan = planGoiImplantes();
    cambios(plan);
    return construirPayload({ plan, estandar: ESTANDAR, contrato: CONTRATO_GOI, fecha: NOVIEMBRE_2026 });
  };

  it("incluye ciudad, los dos pines con su radio en millas y los tipos de ubicación", () => {
    const geo = payloadGoi().conjuntos[0].targeting.geo_locations;
    expect(geo).toEqual({
      cities: [{ key: "680130", name: "Ciudad Real", country: "ES", radius: 19, distance_unit: "mile" }],
      custom_locations: [
        { latitude: 38.811748, longitude: -3.467011, radius: 10, distance_unit: "mile" },
        { latitude: 39.06384, longitude: -3.637299, radius: 10, distance_unit: "mile" },
      ],
      location_types: ["frequently_in", "home", "recent"],
    });
  });

  it("excluye la ciudad, las dos comunidades y los nueve pines", () => {
    const excluidas = payloadGoi().conjuntos[0].targeting.excluded_geo_locations;
    expect(excluidas).toEqual({
      cities: [{ key: "699854", name: "Valencia", country: "ES" }],
      regions: [
        { key: "1024", name: "Andalucía", country: "ES" },
        { key: "1031", name: "Galicia", country: "ES" },
      ],
      custom_locations: PUNTOS_EXCLUIDOS.map((punto) => ({
        latitude: punto.lat,
        longitude: punto.lon,
        radius: 50,
        distance_unit: "mile",
      })),
    });
    expect(excluidas!.custom_locations).toHaveLength(9);
  });

  it("traduce el radio de los pines a kilómetros cuando el plan lo declara en km", () => {
    const geo = payloadGoi((plan) => {
      plan.conjuntos[0].geolocalizacion.puntos = [{ lat: 38.811748, lon: -3.467011, radio_km: 16.09 }];
      plan.conjuntos[0].geolocalizacion.excluir_puntos = [{ lat: 39.134037, lon: -5.485474, radio_km: 80.47 }];
    }).conjuntos[0].targeting;
    expect(geo.geo_locations.custom_locations[0]).toEqual({
      latitude: 38.811748,
      longitude: -3.467011,
      radius: 16.09,
      distance_unit: "kilometer",
    });
    expect(geo.excluded_geo_locations!.custom_locations![0].distance_unit).toBe("kilometer");
  });

  it("la geografía de una sola forma no gana campos que no pidió", () => {
    const plan = planGoiImplantes();
    plan.conjuntos[0].geolocalizacion = { tipo: "ciudad", clave: "680130", nombre: "Ciudad Real", pais: "ES", radio_millas: 19 };
    const geo = construirPayload({ plan, estandar: ESTANDAR, contrato: CONTRATO_GOI, fecha: NOVIEMBRE_2026 })
      .conjuntos[0].targeting;
    expect(geo.geo_locations).toEqual({
      cities: [{ key: "680130", name: "Ciudad Real", country: "ES", radius: 19, distance_unit: "mile" }],
    });
    expect(geo).not.toHaveProperty("excluded_geo_locations");
  });
});

describe("payload en seco · la landing es de la campaña (S17)", () => {
  /**
   * GOI tiene una sola sede y cuatro landings. El nombre (MOTIVO) y el link del
   * creativo salen de la MISMA landing: la del plan si la declara, si no la de
   * la sede. Nunca un nombre que diga una cosa y un creativo que apunte a otra.
   */
  const planGoi = (landing?: string) => {
    const plan = planCbo();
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
    if (landing !== undefined) plan.landing = landing;
    return plan;
  };
  const payloadGoi = (landing?: string) =>
    construirPayload({
      plan: planGoi(landing),
      estandar: ESTANDAR,
      contrato: CONTRATO_GOI,
      fecha: NOVIEMBRE_2026,
    });
  const links = (payload: any) =>
    payload.conjuntos.flatMap((c: any) => c.anuncios.map((a: any) => a.creative.link));

  it("con landing propia cambia el nombre y cambia el link, juntos", () => {
    const payload = payloadGoi("/imp");
    expect(payload.campana.nombre).toBe("GOI | IMPLANTES | CBO 40 | LANDING | NOV2026");
    expect(payload.conjuntos[0].nombre).toBe("GOI | IMPLANTES | 01");
    for (const link of links(payload)) expect(link).toBe("https://goi.publiparadentistas.com/imp");
  });

  it("sin landing propia toma la de la sede y todo sigue a esa landing", () => {
    const payload = payloadGoi();
    expect(payload.campana.nombre).toBe("GOI | IMPLANTES | CBO 40 | LANDING | NOV2026");
    for (const link of links(payload)) expect(link).toBe("https://goi.publiparadentistas.com/imp");
  });

  it("el plan de alineadores declara su landing y conserva su nombre y su link", () => {
    const payload = construirPayload({
      plan: PLAN_GOI,
      estandar: ESTANDAR,
      contrato: CONTRATO_GOI,
      fecha: NOVIEMBRE_2026,
    });
    expect(payload.campana.nombre).toBe(NOMBRE_GOI);
    for (const link of links(payload)) expect(link).toBe("https://goi.publiparadentistas.com/alineadores");
  });
});
