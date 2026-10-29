import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Form-first behaviour for the Fades /carmona landing.
 *
 * Astro components are asserted as source text here (same style as
 * tests/fades-carmona.test.ts): the popup lead form must open on page load,
 * once per browser session, stay dismissible and accessible, and never hide
 * the inline form or cover the page when JavaScript is unavailable.
 */
const root = join(__dirname, "..");
const source = readFileSync(join(root, "src/clinics/fades/carmona.astro"), "utf8");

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
  it("opens the carmona-popup form on page load", () => {
    const script = scriptBlock();
    expect(script).toContain("openOnFirstVisit");
    expect(script).toContain("openDialog()");
    expect(script).toContain("dialog.showModal()");
    // The auto-open path must target the popup instance, not the inline form.
    expect(script).toContain('"carmona-popup"');
    expect(script).toContain('[data-instance="carmona-popup"]');
  });

  it("guards the auto-open to once per browser session", () => {
    const script = scriptBlock();
    expect(script).toContain("sessionStorage");
    expect(script).toContain('const AUTO_OPEN_KEY = "fades_carmona_form_auto_open"');
    expect(script).toContain("sessionStorage.getItem(AUTO_OPEN_KEY)");
    expect(script).toContain("sessionStorage.setItem(AUTO_OPEN_KEY, \"1\")");
    // A blocked storage API must not throw and must not reopen every visit.
    expect(script).toContain("try {");
    expect(script).toContain("catch {");
  });

  it("keeps the popup dismissible", () => {
    const script = scriptBlock();
    const dialog = dialogBlock();
    // Visible close control.
    expect(dialog).toContain("data-close-form");
    expect(dialog).toContain('aria-label="Cerrar formulario"');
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
  });

  it("does not cover the page when JavaScript is missing", () => {
    const dialog = dialogBlock();
    // The dialog carries no `open` attribute, so it stays hidden without JS.
    expect(dialog).not.toMatch(/<dialog[^>]*\sopen[\s>]/);
    expect(source).not.toContain("<noscript>");
  });

  it("respects prefers-reduced-motion for the entrance animation", () => {
    expect(source).toContain("@media (prefers-reduced-motion: reduce)");
    const reducedMotion = source.slice(source.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reducedMotion).toContain(".form-dialog[open] .dialog-card { animation: none; }");
  });

  it("keeps the inline carmona-inline form untouched", () => {
    expect(source).toContain('instanceId="carmona-inline" variant="medio"');
    expect(source).toContain('<section class="inline-form-section" aria-labelledby="inline-form-title">');
    expect(source).toContain('<h2 id="inline-form-title">Quiero visitaros</h2>');
    // Exactly two instances: the inline form stays, the popup gains the behaviour.
    expect(source.match(/instanceId="carmona-inline"/g)).toHaveLength(1);
    expect(source.match(/instanceId="carmona-popup"/g)).toHaveLength(1);
    // The behaviour change must not touch the shared form component.
    const formComponent = readFileSync(join(root, "src/components/FormLeadSanchez.astro"), "utf8");
    expect(formComponent).not.toContain("sessionStorage");
    expect(formComponent).not.toContain("showModal");
  });
});
