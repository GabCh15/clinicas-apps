import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { construirPayload } from "../scripts/lib/campana/payload.mjs";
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

function planCbo(): any {
  return {
    version: 1,
    nombre: "Prueba CBO",
    clinica: "kp-dental",
    sede: "moratalaz",
    estructura: "CBO",
    presupuesto_campana: { tipo: "diario", importe: 40, moneda: "EUR" },
    conjuntos: [
      {
        nombre: "Moratalaz 5 km",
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

describe("payload en seco · campaña", () => {
  it("arma el payload completo de un plan CBO (golden)", () => {
    expect(construirPayload({ plan: planCbo(), estandar: ESTANDAR, contrato: CONTRATO })).toEqual({
      cuenta: "act_1731633664661123",
      clinica: "kp-dental",
      sede: "moratalaz",
      estructura: "CBO",
      campana: {
        nombre: "Prueba CBO",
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
          nombre: "Moratalaz 5 km",
          status: "PAUSED",
          destination_type: "UNDEFINED",
          optimization_goal: "OFFSITE_CONVERSIONS",
          billing_event: "IMPRESSIONS",
          targeting: {
            targeting_automation: { advantage_audience: 0 },
            publisher_platforms: ["facebook", "instagram", "audience_network"],
            facebook_positions: [
              "feed",
              "right_hand_column",
              "biz_disco_feed",
              "story",
              "facebook_reels",
            ],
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
          multi_advertiser_ads_opted_out: true,
          anuncios: [
            {
              nombre: "Moratalaz 5 km · precio",
              angulo: "precio",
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
    const payload = construirPayload({ plan: planCbo(), estandar: ESTANDAR, contrato: CONTRATO });
    expect(payload.campana.daily_budget).toBe(4000);
    for (const conjunto of payload.conjuntos) {
      expect(conjunto).not.toHaveProperty("daily_budget");
    }
  });

  it("ABO pone el presupuesto en cada conjunto y no en la campaña (S1)", () => {
    const payload = construirPayload({ plan: PLAN_REAL, estandar: ESTANDAR, contrato: CONTRATO });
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
      expect(conjunto.multi_advertiser_ads_opted_out).toBe(true);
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
  // reproducirlos: si esto cambia, cambió el estándar o el plan, no el test.
  const payload = construirPayload({ plan: PLAN_GOI, estandar: ESTANDAR, contrato: CONTRATO_GOI });

  it("reproduce la campaña viva campo por campo (campaña, conjuntos, anuncios)", () => {
    expect(payload).toEqual({
      cuenta: "act_895761574683975",
      clinica: "goi",
      sede: "ciudad-real",
      estructura: "ABO",
      campana: {
        nombre: "GOI | ALINEADORES | ABO 15 | Landing | NOV2026",
        objective: "OUTCOME_LEADS",
        status: "PAUSED",
        buying_type: "AUCTION",
        special_ad_categories: [],
        is_adset_budget_sharing_enabled: false,
      },
      conjuntos: ["GL_6", "GL_8"].map((clave, i) => ({
        nombre: `GOI | Alineadores | Ciudad Real | ${clave}`,
        status: "PAUSED",
        daily_budget: 1500,
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        destination_type: "UNDEFINED",
        optimization_goal: "OFFSITE_CONVERSIONS",
        billing_event: "IMPRESSIONS",
        targeting: {
          targeting_automation: { advantage_audience: 0 },
          publisher_platforms: ["facebook", "instagram", "audience_network"],
          facebook_positions: ["feed", "right_hand_column", "biz_disco_feed", "story", "facebook_reels"],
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
        multi_advertiser_ads_opted_out: true,
        anuncios: [
          {
            nombre: `GOI | Alineadores | Ciudad Real | ${clave} · ${i === 0 ? "alineadores-invisibles" : "dientes-sin-brackets"}`,
            angulo: i === 0 ? "alineadores-invisibles" : "dientes-sin-brackets",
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
    nombre: "KP Dental · Av. de Asturias · Implantes",
    sede: "av-asturias",
  });

  it("la geografía de todos los conjuntos sale de la sede del plan", () => {
    const payload = construirPayload({
      plan: planEnAvAsturias(),
      estandar: ESTANDAR,
      contrato: CONTRATO,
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
    });
    for (const conjunto of payload.conjuntos) {
      for (const anuncio of conjunto.anuncios) {
        expect(anuncio.sede).toBe("av-asturias");
        expect(anuncio.creative.link).toBe("https://kp-dental.publiparadentistas.com/av-asturias");
      }
    }
  });

  it("el payload declara una sola sede, en la campaña: ningún conjunto la repite", () => {
    const payload = construirPayload({ plan: PLAN_REAL, estandar: ESTANDAR, contrato: CONTRATO });
    expect(payload.sede).toBe("moratalaz");
    for (const conjunto of payload.conjuntos) {
      expect(conjunto).not.toHaveProperty("sede");
      expect(conjunto.targeting.geo_locations.custom_locations).toHaveLength(1);
    }
  });
});

describe("salida legible del dry-run", () => {
  const payload = construirPayload({ plan: PLAN_REAL, estandar: ESTANDAR, contrato: CONTRATO });
  const texto = formatearTexto(payload);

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
  const payload = construirPayload({ plan: PLAN_GOI, estandar: ESTANDAR, contrato: CONTRATO_GOI });
  const texto = formatearTexto(payload);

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
  const correr = (...args: string[]) =>
    execFileSync(process.execPath, ["scripts/campana.mjs", ...args], {
      cwd: RAIZ,
      encoding: "utf8",
    });

  it("--dry-run --json imprime el mismo payload que la librería", () => {
    const salida = correr("campaigns/planes/kp-moratalaz.yaml", "--dry-run", "--json");
    const payload = construirPayload({ plan: PLAN_REAL, estandar: ESTANDAR, contrato: CONTRATO });
    expect(JSON.parse(salida)).toEqual(payload);
  });

  it("--dry-run sin --json imprime la salida legible", () => {
    const salida = correr("campaigns/planes/kp-moratalaz.yaml", "--dry-run");
    expect(salida).toContain("Moratalaz");
    expect(salida).toContain("LEARN_MORE");
    expect(() => JSON.parse(salida)).toThrow();
  });

  it("--dry-run --json del plan espejo de GOI imprime el mismo payload que la librería", () => {
    const salida = correr("campaigns/planes/goi-alineadores.yaml", "--dry-run", "--json");
    const payload = construirPayload({ plan: PLAN_GOI, estandar: ESTANDAR, contrato: CONTRATO_GOI });
    expect(JSON.parse(salida)).toEqual(payload);
    // Los cuatro valores que Meta devuelve para la campaña viva.
    const conjunto = JSON.parse(salida).conjuntos[0];
    expect(conjunto.destination_type).toBe("UNDEFINED");
    expect(conjunto.optimization_goal).toBe("OFFSITE_CONVERSIONS");
    expect(conjunto.billing_event).toBe("IMPRESSIONS");
    expect(conjunto.targeting.audience_network_positions).toEqual(["classic", "rewarded_video"]);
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
