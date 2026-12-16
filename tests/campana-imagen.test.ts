import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { validarPlan } from "../scripts/lib/campana/validar.mjs";
import { construirPayload } from "../scripts/lib/campana/payload.mjs";
import { ejecutarPlan } from "../scripts/lib/campana/ejecutar.mjs";

/**
 * Anuncios de imagen: la pieza puede ser una foto (creativo en `link_data`, con
 * su `image_hash`) en vez de un vídeo (`video_data`). Un anuncio lleva imagen o
 * vídeo, nunca las dos.
 */
const RAIZ = process.cwd();
const leerYaml = (rel: string): any => parseYaml(readFileSync(join(RAIZ, rel), "utf8"));
const ESTANDAR = leerYaml("campaigns/estandar.yaml");
const CONTRATO = leerYaml("campaigns/clinicas/kp-dental.yaml");
const DIRECCION_MORATALAZ = "Cl. de la Hacienda de Pavones 89, Moratalaz, 28030 Madrid";

function planConAnuncio(anuncio: Record<string, unknown>): any {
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
            angulo: "precio",
            titulo: "Implantes dentales en Moratalaz",
            texto_principal: `Implantes a medida para tu caso. ${DIRECCION_MORATALAZ}`,
            ...anuncio,
          },
        ],
      },
    ],
  };
}

const codigos = (errores: Array<{ codigo: string }>) => errores.map((e) => e.codigo);

describe("anuncios de imagen · validación", () => {
  it("acepta un anuncio con imagen local, sin vídeo ni video_id", () => {
    const r = validarPlan(
      { plan: planConAnuncio({ imagen_archivo: "creativos/salud.png" }), estandar: ESTANDAR, contrato: CONTRATO },
      { ejecutar: true, existeArchivo: () => true },
    );
    expect(r).toEqual([]);
  });

  it("acepta una imagen ya subida por su hash", () => {
    const r = validarPlan(
      { plan: planConAnuncio({ imagen_hash: "887a2540f71040f6b29e9e99be6b1e35" }), estandar: ESTANDAR, contrato: CONTRATO },
      { ejecutar: true },
    );
    expect(r).toEqual([]);
  });

  it("rechaza mezclar imagen y vídeo en el mismo anuncio", () => {
    const r = validarPlan(
      {
        plan: planConAnuncio({ video: "V1", video_id: "123", imagen_archivo: "creativos/salud.png" }),
        estandar: ESTANDAR,
        contrato: CONTRATO,
      },
      { ejecutar: true, existeArchivo: () => true },
    );
    expect(codigos(r)).toContain("ANUNCIO_IMAGEN_CON_VIDEO");
  });

  it("rechaza un hash que no tiene forma de hash", () => {
    const r = validarPlan(
      { plan: planConAnuncio({ imagen_hash: "1234" }), estandar: ESTANDAR, contrato: CONTRATO },
      { ejecutar: true },
    );
    expect(codigos(r)).toContain("IMAGEN_HASH_INVALIDO");
  });

  it("con --execute exige que la imagen local exista", () => {
    const r = validarPlan(
      { plan: planConAnuncio({ imagen_archivo: "creativos/no-existe.png" }), estandar: ESTANDAR, contrato: CONTRATO },
      { ejecutar: true, existeArchivo: () => false },
    );
    expect(codigos(r)).toContain("IMAGEN_ARCHIVO_INEXISTENTE");
  });
});

describe("anuncios de imagen · payload", () => {
  it("la imagen viaja en el anuncio del payload", () => {
    const payload = construirPayload({
      plan: planConAnuncio({ imagen_archivo: "creativos/salud.png" }),
      estandar: ESTANDAR,
      contrato: CONTRATO,
    });
    const anuncio = payload.conjuntos[0].anuncios[0];
    expect(anuncio.imagen_archivo).toBe("creativos/salud.png");
    expect(anuncio.video_archivo).toBeUndefined();
    expect(anuncio.video_id).toBeUndefined();
  });
});

describe("anuncios de imagen · ejecución", () => {
  function clienteFalso(llamadas: string[]): any {
    return {
      subirImagen: async () => {
        llamadas.push("subirImagen");
        return "887a2540f71040f6b29e9e99be6b1e35";
      },
      subirVideo: async () => {
        llamadas.push("subirVideo");
        return "1";
      },
      miniaturaDeVideo: async () => {
        llamadas.push("miniaturaDeVideo");
        return "https://img";
      },
      crearCreativo: async ({ anuncio }: any) => {
        llamadas.push(`crearCreativo:${anuncio.imagen_hash ?? anuncio.video_id}`);
        return "creativo-1";
      },
      crearCampana: async () => "campana-1",
      crearConjunto: async () => "conjunto-1",
      crearAnuncio: async () => "anuncio-1",
      borrar: async () => true,
    };
  }

  it("sube la imagen y crea el creativo con su hash, sin pedir miniatura", async () => {
    const payload = construirPayload({
      plan: planConAnuncio({ imagen_archivo: "creativos/salud.png" }),
      estandar: ESTANDAR,
      contrato: CONTRATO,
    });
    const llamadas: string[] = [];
    const r = await ejecutarPlan({ payload, cliente: clienteFalso(llamadas) });
    expect(r.ok).toBe(true);
    expect(llamadas).toContain("subirImagen");
    expect(llamadas).toContain("crearCreativo:887a2540f71040f6b29e9e99be6b1e35");
    expect(llamadas).not.toContain("miniaturaDeVideo");
    expect(llamadas).not.toContain("subirVideo");
  });
});
