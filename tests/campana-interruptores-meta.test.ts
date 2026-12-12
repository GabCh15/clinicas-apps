import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const estandar = readFileSync("campaigns/estandar.yaml", "utf8");
const meta = readFileSync("scripts/lib/campana/meta.mjs", "utf8");
const payload = readFileSync("scripts/lib/campana/payload.mjs", "utf8");

describe("Estándar · los dos interruptores de Meta que no se pueden dejar al azar", () => {
  it("anuncios multianunciante queda declarado en fuera y forzado al crear el conjunto", () => {
    expect(estandar).toMatch(/anuncios_multianunciante: false/);
    // Vive en el anuncio: en el conjunto Meta devuelve éxito y lo ignora.
    expect(payload).toContain("multi_advertiser_ads_opted_out: multianuncianteApagado");
    expect(meta).toContain("multi_advertiser_ads_opted_out: anuncio.multi_advertiser_ads_opted_out");
  });

  it("el estándar avisa de que el campo es de solo escritura", () => {
    // El aviso va en el comentario de encima, no debajo. La ventana es amplia a
    // propósito: el comentario crece cuando se documenta lo que se comprueba en
    // Meta, y una ventana corta convierte eso en un rojo falso.
    const desde = Math.max(0, estandar.indexOf("anuncios_multianunciante") - 1500);
    const bloque = estandar.slice(desde, estandar.indexOf("multimedia_relacionada"));
    expect(bloque).toMatch(/SOLO ESCRITURA/i);
  });

  it("multimedia relacionada también queda declarada en fuera", () => {
    expect(estandar).toMatch(/multimedia_relacionada: false/);
  });

  it("el ejecutor lee media_sourcing_spec y se niega a publicar con medios pegados", () => {
    expect(meta).toContain('fields: "media_sourcing_spec"');
    expect(meta).toContain("related_media");
    expect(meta).toMatch(/pegados > 0/);
  });
});

// La skill vive fuera del repo (C:/Users/GabCh/.agents/skills/meta-campanas), así
// que el CI no puede leerla: sus dos reglas se comprueban aquí a mano y lo que
// se fija en el repo es el estándar y el ejecutor.
