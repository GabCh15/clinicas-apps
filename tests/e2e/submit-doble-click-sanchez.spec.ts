import { test, expect, type Page } from "@playwright/test";

/**
 * Guard de doble submit en el form de Sánchez Arranz (FormLeadSanchez.astro).
 *
 * Bug real: un lead de campaña entró DUPLICADO (dos filas en la hoja y dos
 * emails de aviso) porque la persona tocó dos veces el botón de envío: no
 * existía ningún estado de envío en el formulario.
 *
 * Reglas cubiertas:
 * 1. Al arrancar el `fetch` el botón de ESA instancia queda `disabled`, con
 *    `aria-busy="true"` y la etiqueta "Enviando…".
 * 2. Un segundo submit (doble clic / Enter) mientras está en vuelo NO dispara
 *    otro POST (flag `data-sending` en el form).
 * 3. Si la respuesta NO es ok, el botón se restaura (habilitado, etiqueta
 *    original, sin aria-busy) y la persona puede reintentar.
 * 4. Si sale bien, la redirección ocurre como antes.
 * 5. Un submit inválido NO deja el botón en carga.
 *
 * Precondiciones (igual que el resto de la suite e2e): `CLINIC=sanchez-arranz
 * npm run dev` con SHEETS_MOCK=1 en una terminal y `npm run e2e` en otra.
 * Los POST a /api/lead se interceptan con `page.route`, así que este spec no
 * escribe en Sheets.
 */

const FORM = "#lead-form-sanchez-f12";
const SUBMIT = `${FORM} button[type="submit"]`;
const ERROR = "#lead-error-f12";
const SENDING_LABEL = "Enviando…";
const ORIGINAL_LABEL = "QUIERO QUE ME LLAMÉIS";

/** Rellena un submit válido en la instancia f12 de /vuelta-cole (edad 7-o-mas). */
async function fillValid(page: Page) {
  await page.locator(`${FORM} input[name='nombre']`).fill("E2E Doble Click");
  await page.locator(`${FORM} input[name='telefono']`).fill("612345678");
  await page.locator(`${FORM} input[name='email']`).fill("e2e-doble@example.com");
  await page.locator(`${FORM} input[name='edad'][value='7-o-mas']`).check();
}

test("doble clic rápido en enviar → UN SOLO POST + botón deshabilitado con aria-busy", async ({
  page,
}) => {
  // Los POST quedan retenidos "en vuelo" hasta soltar `releaseResponse()`, para
  // poder intentar el segundo submit mientras el primero sigue pendiente.
  const posts: string[] = [];
  let releaseResponse: () => void = () => {};
  const inFlight = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });

  await page.route("**/api/lead", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    posts.push(route.request().postData() ?? "");
    await inFlight;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, redirect: "/gracias?lead_ok=1" }),
    });
  });

  await page.goto("/vuelta-cole?utm_source=meta&utm_medium=cpc&utm_campaign=vuelta");
  await fillValid(page);

  const submit = page.locator(SUBMIT);
  await expect(submit).toBeEnabled();
  await expect(submit).toHaveText(ORIGINAL_LABEL);
  const box = await submit.boundingBox();
  if (!box) throw new Error("el botón de envío no tiene caja visible");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  // El gesto real que duplicó el lead: dos clics seguidos del usuario.
  await page.mouse.click(x, y);
  await page.mouse.click(x, y);

  // Mientras el primer POST está en vuelo: ESE botón queda en carga.
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await expect(submit).toHaveText(SENDING_LABEL);
  // La otra instancia de la página (f68) no se toca.
  await expect(page.locator("#lead-form-sanchez-f68 button[type='submit']")).toBeEnabled();

  // Un submit más (Enter / disparo programático) tampoco debe abrir otro POST.
  await page.locator(FORM).evaluate((form) => {
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  });
  await page.waitForTimeout(300);
  expect(posts).toHaveLength(1);

  // Al soltar la respuesta, la redirección ocurre como hoy.
  releaseResponse();
  await page.waitForURL("**/gracias?lead_ok=1", { timeout: 10_000 });
  await page.waitForTimeout(300);
  expect(posts).toHaveLength(1);
  expect(posts[0]).toContain("E2E Doble Click");
});

test("respuesta no-ok → restaura el botón (aria-busy fuera, etiqueta original) y permite reintentar", async ({
  page,
}) => {
  let posts = 0;
  await page.route("**/api/lead", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    posts += 1;
    if (posts === 1) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "boom" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, redirect: "/gracias?lead_ok=1" }),
    });
  });

  await page.goto("/vuelta-cole?utm_source=meta&utm_medium=cpc&utm_campaign=vuelta");
  await fillValid(page);

  const submit = page.locator(SUBMIT);
  await submit.click();
  await expect(submit).toBeDisabled();

  // Fallo: error visible y botón restaurado para reintentar.
  await expect(page.locator(ERROR)).toBeVisible();
  await expect(submit).toBeEnabled();
  await expect(submit).toHaveText(ORIGINAL_LABEL);
  await expect(submit).not.toHaveAttribute("aria-busy", "true");

  // Reintento manual: ahora sí entra un POST nuevo y redirige.
  await submit.click();
  await page.waitForURL("**/gracias?lead_ok=1", { timeout: 10_000 });
  expect(posts).toBe(2);
});

test("submit inválido (sin teléfono) no deja el botón en carga ni dispara POST", async ({
  page,
}) => {
  let posts = 0;
  await page.route("**/api/lead", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    posts += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, redirect: "/gracias?lead_ok=1" }),
    });
  });

  await page.goto("/vuelta-cole?utm_source=meta&utm_medium=cpc&utm_campaign=vuelta");
  await page.locator(`${FORM} input[name='nombre']`).fill("E2E Invalido");
  await page.locator(`${FORM} input[name='email']`).fill("e2e-invalido@example.com");
  await page.locator(`${FORM} input[name='edad'][value='7-o-mas']`).check();

  const submit = page.locator(SUBMIT);
  await submit.click();

  await expect(page.locator(ERROR)).toBeVisible();
  await expect(submit).toBeEnabled();
  await expect(submit).toHaveText(ORIGINAL_LABEL);
  await expect(submit).not.toHaveAttribute("aria-busy", "true");
  await page.waitForTimeout(300);
  expect(posts).toBe(0);
});
