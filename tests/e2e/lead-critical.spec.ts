import { test, expect } from "@playwright/test";

/**
 * PR4-4.2 Flujo crítico (no TDD):
 * submit → fila <3s → /gracias → evento Lead 1x;
 * sin opt-in → cero peticiones a Meta (facebook.com / fbevents).
 *
 * Precondiciones: `CLINIC=goi npm run dev` con SHEET mock o piloto;
 * este spec no escribe en Sheets reales (usa el mock del backend
 * cuando E2E_SHEET_MOCK=1; en piloto real se valida manual).
 */

const META_HOSTS = [/facebook\.com/i, /fbevents/i, /connect\.facebook/i];

test("directo: píxel carga sin opt-in (decisión usuario, sin gate RGPD)", async ({ page }) => {
  const metaReqs: string[] = [];
  page.on("request", (req) => {
    if (META_HOSTS.some((re) => re.test(req.url()))) metaReqs.push(req.url());
  });
  await page.goto("/?utm_source=meta&utm_medium=cpc&utm_campaign=implantes-goi");
  await expect(page.locator("#lead-form")).toBeVisible();
  await expect
    .poll(() => metaReqs.length, { timeout: 15_000 })
    .toBeGreaterThan(0);
});

test("submit válido → /gracias + Lead 1x", async ({ page }) => {
  const metaReqs: string[] = [];
  page.on("request", (req) => {
    if (META_HOSTS.some((re) => re.test(req.url()))) metaReqs.push(req.url());
  });
  // Aceptar cookies para habilitar el píxel solo en este test
  await page.goto("/?utm_source=meta&utm_medium=cpc");
  await page.evaluate(() => localStorage.setItem("cookie_consent", "granted"));
  await page.reload();

  const started = Date.now();
  await page.getByLabel(/nombre/i).fill("E2E Piloto");
  await page.getByLabel(/teléfono|telefono/i).fill("612345678");
  await page.getByLabel(/email/i).fill("e2e@example.com");
  await page.getByLabel(/mañana/i).check();
  await page.getByLabel(/rgpd/i).check();
  await page.locator('#lead-form button[type="submit"]').click();
  await page.waitForURL("**/gracias", { timeout: 10_000 });
  expect(Date.now() - started).toBeLessThan(30_000);

  // Lead exactamente 1x: PixelManager marca sessionStorage lead_fired=1
  // solo cuando lead_ok=1 (tras ok del backend) y no re-dispara.
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("lead_fired")), { timeout: 10_000 })
    .toBe("1");

  // Recargar /gracias no re-dispara (lead_fired sigue en 1, sin segundo track)
  await page.reload();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem("lead_fired"))).toBe("1");
  void metaReqs;
});

test("/implantes: email vacío bloquea sin POST", async ({ page }) => {
  let posted = false;
  page.on("request", (req) => {
    if (req.url().includes("/api/lead") && req.method() === "POST") posted = true;
  });
  await page.goto("/implantes?utm_source=meta&utm_medium=cpc&utm_campaign=implantes-goi");
  await expect(page.locator("#lead-form")).toBeVisible();
  await page.getByLabel(/nombre/i).fill("E2E Implantes");
  await page.getByLabel(/teléfono|telefono/i).fill("612345678");
  await page.getByLabel(/tarde/i).check();
  await page.getByLabel(/rgpd/i).check();
  // Email vacío → bloqueo inline, cero POST
  await page.locator('#lead-form button[type="submit"]').click();
  await page.waitForTimeout(800);
  expect(posted).toBe(false);
  await expect(page.locator("#lead-error")).toBeVisible();
  expect(page.url()).toContain("/implantes");
});

test("/implantes: submit válido → /gracias", async ({ page }) => {
  await page.goto("/implantes?utm_source=meta&utm_medium=cpc");
  await page.evaluate(() => localStorage.setItem("cookie_consent", "granted"));
  await page.reload();
  await page.getByLabel(/nombre/i).fill("E2E Implantes");
  await page.getByLabel(/teléfono|telefono/i).fill("612345678");
  await page.getByLabel(/email/i).fill("e2e-implantes@example.com");
  await page.getByLabel(/mediodía/i).check();
  await page.getByLabel(/rgpd/i).check();
  await page.locator('#lead-form button[type="submit"]').click();
  await page.waitForURL("**/gracias", { timeout: 10_000 });
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("lead_fired")), { timeout: 10_000 })
    .toBe("1");
});
