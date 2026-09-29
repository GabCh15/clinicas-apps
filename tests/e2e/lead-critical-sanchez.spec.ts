import { test, expect } from "@playwright/test";

/**
 * Consolidación 2026-09-29 (sanchez-arranz) — E2E lead-critical sanchez.
 * Flujo crítico (no TDD): form → /gracias + Lead 1x (pixel directo intacto).
 *
 * Precondiciones: `CLINIC=sanchez-arranz npm run dev` en una terminal
 * (con SHEETS_MOCK=1 o E2E_SHEET_MOCK=1) y `npm run e2e` en otra.
 * No escribe en Sheets reales.
 *
 * Aislamiento: con CLINIC=sanchez-arranz, /gracias renderiza la rama
 * Sánchez (ex-TKP: testid tkp-card) — el redirect válido es /gracias.
 * La antigua /jornada-infantil se borró; la entrada es /vuelta-cole.
 */

const WA = "wa.me/34683265008";

test("/vuelta-cole: triple form + submit válido (f12) → /gracias + Lead 1x, sin re-disparo", async ({
  page,
}) => {
  await page.goto("/vuelta-cole?utm_source=meta&utm_medium=cpc&utm_campaign=vuelta");
  const started = Date.now();
  // Triple form: f68 (topbar) + f12 (hero) + f13 (cierre)
  await expect(page.locator("#lead-form-sanchez-f68")).toBeVisible();
  await expect(page.locator("#lead-form-sanchez-f12")).toBeVisible();
  await expect(page.locator("#lead-form-sanchez-f13")).toBeVisible();
  // Submit WP original
  await expect(page.locator("#lead-form-sanchez-f12 button[type='submit']")).toContainText(
    "QUIERO QUE ME LLAMÉIS",
  );
  await page.locator("#lead-form-sanchez-f12 input[name='nombre']").fill("E2E Vuelta");
  await page.locator("#lead-form-sanchez-f12 input[name='telefono']").fill("612345678");
  await page.locator("#lead-form-sanchez-f12 input[name='email']").fill("e2e-vuelta@example.com");
  // Sin campo hijo (redundante con el radio) y sin checkbox (modo aviso): se marca el tramo 7-o-mas.
  await page.locator("#lead-form-sanchez-f12 input[name='edad'][value='7-o-mas']").check();
  await page.locator("#lead-form-sanchez-f12 button[type='submit']").click();
  // Redirect consolidado (rama Sánchez de /gracias): aislamiento por CLINIC
  await page.waitForURL("**/gracias?lead_ok=1", { timeout: 10_000 });
  expect(Date.now() - started).toBeLessThan(30_000);

  // /gracias sanchez: contenido ex-TKP navy + CTA WA verde + NAP
  await expect(page.locator('[data-testid="tkp-card"]')).toBeVisible();
  await expect(page.locator(`a[href*="${WA}"]`).first()).toBeVisible();

  // Lead exactamente 1x: PixelManager marca lead_fired=1 solo con lead_ok=1
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("lead_fired")), { timeout: 10_000 })
    .toBe("1");

  // Recargar /gracias no re-dispara
  await page.reload();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBe("1");
});

test("submit 6-o-menos (f12 vuelta-cole) → /gracias-vuelta-peques SIN evento Lead", async ({
  page,
}) => {
  await page.goto("/vuelta-cole?utm_source=meta&utm_medium=cpc&utm_campaign=vuelta");
  await page.locator("#lead-form-sanchez-f12 input[name='nombre']").fill("E2E Peques");
  await page.locator("#lead-form-sanchez-f12 input[name='telefono']").fill("612345678");
  await page.locator("#lead-form-sanchez-f12 input[name='email']").fill("e2e-peques@example.com");
  await page.locator("#lead-form-sanchez-f12 input[name='edad'][value='6-o-menos']").check();
  await page.locator("#lead-form-sanchez-f12 button[type='submit']").click();
  // Redirect a la página de peques (el lead SÍ queda guardado en el sheet;
  // el redirect trae ?r= con el rango de la fila en LEADS_EDAD_TEMPRANA)
  await page.waitForURL("**/gracias-vuelta-peques*", { timeout: 10_000 });
  await expect(page.locator('[data-testid="gracias-vuelta-peques-card"]')).toBeVisible();
  await expect(page.locator(`a[href*="${WA}"]`).first()).toBeVisible();
  // Sin conversión: PixelManager nunca marca lead_fired en esta ruta
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBeNull();
});

test("/gracias-vuelta-peques directo sin lead → contenido visible pero Lead NO dispara", async ({
  page,
}) => {
  await page.goto("/gracias-vuelta-peques");
  await expect(page.locator('[data-testid="gracias-vuelta-peques-card"]')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBeNull();
});

test("/gracias directo sin lead → contenido visible pero Lead NO dispara", async ({ page }) => {
  await page.goto("/gracias");
  await expect(page.locator('[data-testid="tkp-card"]')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBeNull();
});
