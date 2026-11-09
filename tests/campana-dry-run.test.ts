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

const URL_TAGS_ESTANDAR =
  "utm_source=meta&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad.id}}&utm_term={{adset.id}}";

function planCbo(): any {
  return {
    version: 1,
    nombre: "Prueba CBO",
    clinica: "kp-dental",
    estructura: "CBO",
    presupuesto_campana: { tipo: "diario", importe: 40, moneda: "EUR" },
    conjuntos: [
      {
        nombre: "Moratalaz 5 km",
        geolocalizacion: { tipo: "radio", sede: "moratalaz", radio_km: 5 },
        anuncios: [{ video: "video-1", angulo: "precio" }],
      },
    ],
  };
}

describe("payload en seco · campaña", () => {
  it("arma el payload completo de un plan CBO (golden)", () => {
    expect(construirPayload({ plan: planCbo(), estandar: ESTANDAR, contrato: CONTRATO })).toEqual({
      cuenta: "act_1731633664661123",
      clinica: "kp-dental",
      estructura: "CBO",
      campana: {
        nombre: "Prueba CBO",
        objective: "OUTCOME_LEADS",
        status: "PAUSED",
        buying_type: "AUCTION",
        bid_strategy: "LOWEST_COST_WITHOUT_CAP",
        special_ad_categories: [],
        daily_budget: 4000,
      },
      conjuntos: [
        {
          nombre: "Moratalaz 5 km",
          status: "PAUSED",
          destination_type: "WEBSITE",
          targeting: {
            publisher_platforms: ["facebook", "instagram", "audience_network"],
            facebook_positions: [
              "feed",
              "right_hand_column",
              "business_explore",
              "story",
              "facebook_reels",
            ],
            instagram_positions: ["stream", "explore_home", "story", "reels"],
            audience_network_positions: ["native_banner_and_interstitial", "rewarded_videos"],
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
          promoted_object: { pixel_id: "1691749648376135", custom_event_type: "user_lead" },
          multi_advertiser_ads_opted_out: true,
          anuncios: [
            {
              nombre: "Moratalaz 5 km · precio",
              angulo: "precio",
              video: "video-1",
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
      });
      // S3/S4: nada de lo excluido viaja en el payload.
      const serializado = JSON.stringify(conjunto.targeting);
      for (const excluida of ESTANDAR.conjunto.excluidas) {
        expect(serializado).not.toContain(excluida);
      }
      expect(conjunto.promoted_object).toEqual({
        pixel_id: CONTRATO.meta.pixel,
        custom_event_type: "user_lead",
      });
      expect(conjunto.multi_advertiser_ads_opted_out).toBe(true);
      expect(conjunto.destination_type).toBe("WEBSITE");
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

  it("el texto del anuncio (título y texto principal) NO viaja en el plan ni en el payload (S7/S8)", () => {
    const planSerializado = JSON.stringify(PLAN_REAL);
    expect(planSerializado).not.toContain("titulo");
    expect(planSerializado).not.toContain("texto_principal");
    const payloadSerializado = JSON.stringify(payload);
    expect(payloadSerializado).not.toContain("title");
    expect(payloadSerializado).not.toContain("message");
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
