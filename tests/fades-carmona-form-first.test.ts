import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Form-first behaviour for the Fades /carmona landing.
 *
 * Astro components are asserted as source text here (same style as
 * tests/fades-carmona.test.ts): the lead form must be the FIRST section of the
 * page, visible as soon as the page renders, and the popup must NOT open on
 * load (no auto-open, no session flag). The popup survives only as a manual
 * dialog opened from the existing CTA buttons.
 */
const root = join(__dirname, "..");
const source = readFileSync(join(root, "src/clinics/fades/carmona.astro"), "utf8");
const formComponent = readFileSync(join(root, "src/components/FormLeadFadesCarmona.astro"), "utf8");

/** Returns the dialog markup block so assertions stay scoped to the popup. */
const dialogBlock = () => {
  const start = source.indexOf("<dialog");
  const end = source.indexOf("</dialog>");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
};

/** Returns the inline script that wires the popup. */
const scriptBlock = () => {
  const start = source.indexOf("<script is:inline>");
  const end = source.indexOf("</script>", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
};

describe("Fades /carmona form-first", () => {
  it("renders the lead form as the very first section of the page", () => {
    const firstSection = source.indexOf("<section");
    expect(firstSection).toBeGreaterThan(-1);
    // The first <section> of the page is the form section.
    expect(firstSection).toBe(source.indexOf('<section class="form-first"'));
    expect(source).toContain('<section class="form-first" aria-label="Solicita tu valoración"');
    expect(formComponent).toContain('<h2>Quiero visitaros</h2>');
  });

  it("places the inline form before the previous hero content", () => {
    const formSection = source.indexOf('<section class="form-first"');
    const inlineForm = source.indexOf('instanceId="carmona-inline"');
    const heroBlock = source.indexOf('<section class="hero"');
    const heroHeadline = source.indexOf("<h1>");
    const sedation = source.indexOf('<section class="sedation"');
    const footer = source.indexOf('<footer class="site-footer"');

    expect(formSection).toBeGreaterThan(-1);
    expect(inlineForm).toBeGreaterThan(formSection);
    expect(heroBlock).toBeGreaterThan(inlineForm);
    expect(heroHeadline).toBeGreaterThan(heroBlock);
    expect(sedation).toBeGreaterThan(heroBlock);
    expect(footer).toBeGreaterThan(sedation);
  });

  it("keeps a heading and supporting copy inside the reusable form", () => {
    const heading = formComponent.indexOf('<h2>Quiero visitaros</h2>');
    const supporting = formComponent.indexOf("Déjanos tu nombre y teléfono. Te llamaremos para conocerte y ayudarte.");
    expect(heading).toBeGreaterThan(-1);
    expect(supporting).toBeGreaterThan(heading);
    expect(formComponent).toContain('<h2>Cuéntanos un poco más</h2>');
    expect(formComponent).not.toContain("Paso 1 de 2");
    expect(formComponent).not.toContain("Último paso");
  });

  it("stretches the form across the content column", () => {
    expect(source).toContain(".form-first-card {");
    const card = source.slice(source.indexOf(".form-first-card {"), source.indexOf("}", source.indexOf(".form-first-card {")));
    expect(card).toContain("width: min(620px, 100%)");
    expect(card).toContain("margin: 0 auto");
    // The form itself fills the card, no inner column narrowing it.
    expect(source).toContain(':global(.carmona-page .fades-carmona-form input)');
  });

  it("keeps the first section compact enough to reach the form on a 390x844 viewport", () => {
    const mobile = source.slice(source.indexOf("@media (max-width: 760px)"));
    expect(mobile).toContain(".form-first { padding: 16px 14px 38px; }");
    expect(mobile).toContain(".form-first-card { padding: 22px 16px 18px; border-radius: 20px; }");
  });

  it("never opens the dialog on load", () => {
    const script = scriptBlock();
    // The whole auto-open path is gone: no helper, no session flag, no load hook.
    expect(source).not.toContain("openOnFirstVisit");
    expect(source).not.toContain("fades_carmona_form_auto_open");
    expect(source).not.toContain("AUTO_OPEN_KEY");
    expect(source).not.toContain("sessionStorage");
    expect(source).not.toContain("autoOpenAlreadyUsed");
    expect(script).not.toContain("DOMContentLoaded");
    expect(script).not.toMatch(/addEventListener\(\s*["']load["']/);
    expect(script).not.toMatch(/readyState/);
    // showModal only runs inside the open helper…
    expect(script.match(/showModal\(\)/g)).toHaveLength(1);
    // …and the helper is only ever bound to the CTA click, never invoked directly.
    expect(script).toContain("const openDialog = () => {");
    expect(script).toContain('openButton?.addEventListener("click", openDialog);');
    expect(script).not.toContain("openDialog()");
    // Without JS the dialog carries no `open` attribute: nothing covers the page.
    expect(dialogBlock()).not.toMatch(/<dialog[^>]*\sopen[\s>]/);
  });

  it("keeps the popup dismissible through the CTA, the close control, Escape and the backdrop", () => {
    const script = scriptBlock();
    const dialog = dialogBlock();
    // Visible close control.
    expect(dialog).toContain("data-close-form");
    expect(dialog).toContain('aria-label="Cerrar formulario"');
    // Close control wired.
    expect(script).toContain('closeButton?.addEventListener("click", closeDialog);');
    // Escape closes the dialog.
    expect(script).toContain('event.key !== "Escape"');
    expect(script).toContain("closeDialog()");
    // Backdrop click closes the dialog.
    expect(script).toContain("const outside =");
    expect(script).toContain("if (outside) closeDialog();");
  });

  it("moves focus into the popup field and restores it on close", () => {
    const script = scriptBlock();
    expect(script).toContain('dialog.querySelector(\'[data-instance="carmona-popup"]\')');
    expect(script).toContain("focusTarget");
    expect(script).toContain("lastFocused");
    expect(script).toContain("restoreTarget");
    expect(script).toContain('dialog.addEventListener("close"');
  });

  it("exposes the popup as an accessible modal dialog", () => {
    const dialog = dialogBlock();
    expect(dialog).toContain('role="dialog"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).toContain('aria-labelledby="form-dialog-title"');
    expect(dialog).toContain('id="form-dialog-title"');
    expect(dialog).toContain('data-form-instance="carmona-popup"');
    expect(dialog).not.toContain("<h1");
  });

  it("keeps exactly one h1 on the page", () => {
    expect(source.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(source).toContain("<h1><span>Nadie piensa “qué ganas de ir al dentista”.</span>");
  });

  it("keeps the inline form and the popup on distinct instance ids", () => {
    expect(source.match(/instanceId="carmona-inline"/g)).toHaveLength(1);
    expect(source.match(/instanceId="carmona-popup"/g)).toHaveLength(1);
    expect(source.match(/id="form-dialog-title"/g)).toHaveLength(1);
    expect(source).toContain('aria-label="Solicita tu valoración"');
    expect(source).toContain('aria-labelledby="form-dialog-title"');
  });

  it("keeps the form in two explicit steps", () => {
    for (const field of ['name="nombre"', 'name="telefono"', 'name="email"', 'name="horario"', 'name="situacion"']) {
      expect(formComponent).toContain(field);
    }
    expect(formComponent).toContain("data-fades-step-one");
    expect(formComponent).toContain("data-fades-step-two");
    expect(formComponent).toContain("¿Hay algo en específico que te esté molestando, generando dolor o que quieras mejorar de tus dientes?");
    expect(formComponent).toContain("<label");
    expect(formComponent).not.toContain("sessionStorage");
    expect(formComponent).not.toContain("showModal");
    expect(formComponent).not.toContain("<dialog");
  });

  it("keeps every other block of the page below the form", () => {
    const inlineForm = source.indexOf('instanceId="carmona-inline"');
    const pageBlocks = [
      "Nadie piensa “qué ganas de ir al dentista”.",
      '<span class="headline-ending">Hasta que nos encuentra</span>',
      "Utilizamos sedación consciente</h2>",
      'data-open-form',
      "Clínica Dental Fades",
      "Carmona · Sevilla",
      "https://clinicafades.es/aviso-legal/",
      "https://clinicafades.es/politica-de-cookies/",
      "https://clinicafades.es/politica-privacidad/",
      "https://clinicafades.es/proteccion-de-datos/",
      "La imagen de cierre se añadirá aquí cuando esté disponible.",
    ];
    for (const block of pageBlocks) {
      const index = source.indexOf(block);
      expect(index, `missing page content: ${block}`).toBeGreaterThan(inlineForm);
    }
  });

  it("keeps the dialog entrance animation reduced-motion safe", () => {
    expect(source).toContain(".form-dialog[open] .dialog-card { animation: dialog-in .22s ease-out; }");
    const reducedMotion = source.slice(source.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reducedMotion).toContain(".form-dialog[open] .dialog-card { animation: none; }");
  });
});
