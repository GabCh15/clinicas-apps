import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const estandar = readFileSync("campaigns/estandar.yaml", "utf8");
const meta = readFileSync("scripts/lib/campana/meta.mjs", "utf8");
const payload = readFileSync("scripts/lib/campana/payload.mjs", "utf8");
const skill = readFileSync("C:/Users/GabCh/.agents/skills/meta-campanas/SKILL.md", "utf8");

describe("Estándar · los dos interruptores de Meta que no se pueden dejar al azar", () => {
  it("anuncios multianunciante queda declarado en fuera y forzado al crear el conjunto", () => {
    expect(estandar).toMatch(/anuncios_multianunciante: false/);
    expect(payload).toContain("multi_advertiser_ads_opted_out = !conjuntoEstandar.anuncios_multianunciante");
    expect(meta).toContain("multi_advertiser_ads_opted_out: conjunto.multi_advertiser_ads_opted_out");
  });

  it("el estándar avisa de que el campo es de solo escritura", () => {
    // El aviso va en el comentario de encima, no debajo.
    const desde = Math.max(0, estandar.indexOf("anuncios_multianunciante") - 400);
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

describe("Skill de campañas · las dos reglas quedan escritas", () => {
  it("la skill prohibe multianunciante y dice que no se verifica por API", () => {
    expect(skill).toMatch(/multianunciante/i);
    expect(skill).toMatch(/solo escritura|no se puede leer|write-only/i);
  });

  it("la skill prohibe la multimedia relacionada", () => {
    expect(skill).toMatch(/multimedia relacionada|related media/i);
    expect(skill).toMatch(/media_sourcing_spec/);
  });
});
