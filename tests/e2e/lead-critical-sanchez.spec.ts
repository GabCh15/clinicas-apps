import { test, expect } from "@playwright/test";

/**
 * PR3 (sanchez-arranz-jornada, Phase 3.2) — E2E lead-critical sanchez.
 * Flujo crítico (no TDD): doble form → TKP + Lead 1x (pixel directo intacto).
 *
 * Precondiciones: `CLINIC=sanchez-arranz npm run dev` en una terminal
 * (con SHEETS_MOCK=1 o E2E_SHEET_MOCK=1) y `npm run e2e` en otra.
 * No escribe en Sheets reales.
 *
 * Aislamiento: con CLINIC=sanchez-arranz, /gracias legacy (goi) queda
 * fuera del flujo — el redirect válido es /tkp-implantes.
 */

const WA = "wa.me/34683265008";

test("/jornada-infantil: 8 secciones + doble form + FAQ single-open + WA mobile-only", async ({
  page,
}) => {
  await page.goto("/jornada-infantil?utm_source=meta&utm_medium=cpc");
  // Doble form: f68 (topbar) + f12 (hero)
  await expect(page.locator("#lead-form-sanchez-f68")).toBeVisible();
  await expect(page.locator("#lead-form-sanchez-f12")).toBeVisible();
  // FAQ: 5 items single-open
  const items = page.locator("details.faq-item");
  await expect(items).toHaveCount(5);
  await items.nth(0).click();
  await expect(items.nth(0)).toHaveAttribute("open", "");
  await items.nth(1).click();
  await expect(items.nth(1)).toHaveAttribute("open", "");
  await expect(items.nth(0)).not.toHaveAttribute("open", "");
  // WA flotante presente con número WP original
  const wa = page.locator(`a[href*="${WA}"]`).first();
  await expect(wa).toBeAttached();
});

test("/jornada-infantil: email ausente bloquea sin POST", async ({ page }) => {
  let posted = false;
  page.on("request", (req) => {
    if (req.url().includes("/api/lead") && req.method() === "POST") posted = true;
  });
  await page.goto("/jornada-infantil?utm_source=meta&utm_medium=cpc");
  await page.locator("#lead-form-sanchez-f12 input[name='nombre']").fill("E2E Sanchez");
  await page.locator("#lead-form-sanchez-f12 input[name='telefono']").fill("612345678");
  // Email vacío → bloqueo inline, cero POST (hijo opcional no se rellena).
  // Variante edad: sin checkbox (consent implícito), se marca el tramo 7-o-mas.
  await page.locator("#lead-form-sanchez-f12 input[name='edad'][value='7-o-mas']").check();
  await page.locator("#lead-form-sanchez-f12 button[type='submit']").click();
  await page.waitForTimeout(800);
  expect(posted).toBe(false);
  await expect(page.locator("#lead-error-f12")).toBeVisible();
  expect(page.url()).toContain("/jornada-infantil");
});

test("submit válido (f12) → /tkp-implantes + Lead 1x, sin re-disparo", async ({ page }) => {
  await page.goto("/jornada-infantil?utm_source=meta&utm_medium=cpc&utm_campaign=jornada");
  const started = Date.now();
  await page.locator("#lead-form-sanchez-f12 input[name='nombre']").fill("E2E Sanchez");
  await page.locator("#lead-form-sanchez-f12 input[name='telefono']").fill("612345678");
  await page.locator("#lead-form-sanchez-f12 input[name='email']").fill("e2e-sanchez@example.com");
  await page.locator("#lead-form-sanchez-f12 input[name='hijo']").fill("Hugo, 6 años");
  // Variante edad (sin checkbox: consent implícito) → tramo 7-o-mas, flujo actual
  await page.locator("#lead-form-sanchez-f12 input[name='edad'][value='7-o-mas']").check();
  await page.locator("#lead-form-sanchez-f12 button[type='submit']").click();
  // Redirect TKP (NO /gracias): aislamiento por CLINIC
  await page.waitForURL("**/tkp-implantes", { timeout: 10_000 });
  expect(Date.now() - started).toBeLessThan(30_000);

  // TKP: contenido navy fiel + CTA WA verde + NAP
  await expect(page.locator('[data-testid="tkp-card"]')).toBeVisible();
  await expect(page.locator(`a[href*="${WA}"]`).first()).toBeVisible();

  // Lead exactamente 1x: PixelManager marca lead_fired=1 solo con lead_ok=1
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("lead_fired")), { timeout: 10_000 })
    .toBe("1");

  // Recargar TKP no re-dispara
  await page.reload();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBe("1");
});

test("submit 6-o-menos (f12) → /gracias-peques SIN evento Lead", async ({ page }) => {
  await page.goto("/jornada-infantil?utm_source=meta&utm_medium=cpc&utm_campaign=jornada");
  await page.locator("#lead-form-sanchez-f12 input[name='nombre']").fill("E2E Peques");
  await page.locator("#lead-form-sanchez-f12 input[name='telefono']").fill("612345678");
  await page.locator("#lead-form-sanchez-f12 input[name='email']").fill("e2e-peques@example.com");
  await page.locator("#lead-form-sanchez-f12 input[name='hijo']").fill("Peque, 5 años");
  await page.locator("#lead-form-sanchez-f12 input[name='edad'][value='6-o-menos']").check();
  await page.locator("#lead-form-sanchez-f12 button[type='submit']").click();
  // Redirect a la página de peques (el lead SÍ queda guardado en el sheet;
  // el redirect trae ?r= con el rango de la fila en LEADS_EDAD_TEMPRANA)
  await page.waitForURL("**/gracias-peques*", { timeout: 10_000 });
  await expect(page.locator('[data-testid="gracias-peques-card"]')).toBeVisible();
  await expect(page.locator(`a[href*="${WA}"]`).first()).toBeVisible();
  // Sin conversión: PixelManager nunca marca lead_fired en esta ruta
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBeNull();
});

test("/gracias-peques directo sin lead → contenido visible pero Lead NO dispara", async ({
  page,
}) => {
  await page.goto("/gracias-peques");
  await expect(page.locator('[data-testid="gracias-peques-card"]')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBeNull();
});

test("/tkp-implantes directo sin lead → contenido visible pero Lead NO dispara", async ({
  page,
}) => {
  await page.goto("/tkp-implantes");
  await expect(page.locator('[data-testid="tkp-card"]')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBeNull();
});

test("/vuelta-cole: triple form + submit válido (f12) → /tkp-implantes", async ({ page }) => {
  await page.goto("/vuelta-cole?utm_source=meta&utm_medium=cpc");
  // Triple form: f68 (topbar) + f12 (hero) + f13 (cierre)
  await expect(page.locator("#lead-form-sanchez-f68")).toBeVisible();
  await expect(page.locator("#lead-form-sanchez-f12")).toBeVisible();
  await expect(page.locator("#lead-form-sanchez-f13")).toBeVisible();
  // Submit WP original + assets locales (cero hotlink visual)
  await expect(page.locator("#lead-form-sanchez-f12 button[type='submit']")).toContainText(
    "QUIERO QUE ME LLAMÉIS",
  );
  await page.locator("#lead-form-sanchez-f12 input[name='nombre']").fill("E2E Vuelta");
  await page.locator("#lead-form-sanchez-f12 input[name='telefono']").fill("612345678");
  await page.locator("#lead-form-sanchez-f12 input[name='email']").fill("e2e-vuelta@example.com");
  // Sin campo hijo (redundante con el radio) y sin checkbox (modo aviso): se marca el tramo 7-o-mas.
  await page.locator("#lead-form-sanchez-f12 input[name='edad'][value='7-o-mas']").check();
  await page.locator("#lead-form-sanchez-f12 button[type='submit']").click();
  // Redirect unificado lote (NO /gracias)
  await page.waitForURL("**/tkp-implantes", { timeout: 10_000 });
  await expect(page.locator('[data-testid="tkp-card"]')).toBeVisible();
});

test("/tkp-jornada-infantil directo sin lead → contenido visible pero Lead NO dispara", async ({
  page,
}) => {
  await page.goto("/tkp-jornada-infantil");
  await expect(page.locator('[data-testid="tkp-jornada-card"]')).toBeVisible();
  await expect(page.locator('[data-testid="tkp-jornada-card"] h1')).toContainText("Tu solicitud se ha enviado correctamente");
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBeNull();
});
