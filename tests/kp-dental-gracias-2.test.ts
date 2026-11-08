import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("KP Dental · gracias alternativo tras el primer paso", () => {
  const form = read("src/components/FormLeadKp.astro");
  const route = read("src/pages/gracias-2.astro");
  const pixel = read("src/components/PixelManager.astro");

  it("inicia la espera sólo después de recibir y guardar el lead_id", () => {
    const savedLead = form.indexOf("form.dataset.leadId = body.lead_id");
    const timer = form.indexOf("startIncompleteStepTimer();");
    expect(savedLead).toBeGreaterThan(-1);
    expect(timer).toBeGreaterThan(savedLead);
  });

  it("comprueba horario y situación y cancela la espera al completar el paso 2", () => {
    expect(form).toContain("KP_INCOMPLETE_STEP_DELAY_MS");
    expect(form).toContain("KP_INCOMPLETE_STEP_REDIRECT");
    expect(form).toContain("shouldRedirectIncompleteKpStep(selectedHorario, currentSituacion)");
    expect(form).toContain("clearIncompleteStepTimer();");
    expect(form.indexOf("clearIncompleteStepTimer();", form.indexOf("startIncompleteStepTimer();"))).toBeLessThan(
      form.indexOf('window.location.href = body.redirect ?? "/gracias?lead_ok=1"'),
    );
  });

  it("reutiliza el gracias actual y sólo existe en el despliegue de KP Dental", () => {
    expect(route).toContain('import Gracias from "./gracias.astro"');
    expect(route).toContain('clinic !== "kp-dental"');
    expect(route).toContain('return new Response("Not found", { status: 404 })');
    expect(route).toContain('<Gracias clinicOverride="kp-dental" />');
  });

  it("trata /gracias-2?lead_ok=1 como conversión y conserva el guard anti duplicado", () => {
    expect(pixel).toContain('clean === "/gracias-2"');
    expect(pixel).toContain('getItem("lead_fired")');
    expect(pixel).toContain('get("lead_ok") === "1"');
  });
});
