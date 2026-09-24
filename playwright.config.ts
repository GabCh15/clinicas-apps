import { defineConfig, devices } from "@playwright/test";

/**
 * PR4-4.2 E2E crítico (Playwright, NO TDD — solo flujo crítico).
 * Uso: `npm run dev:goi` en una terminal y `npm run e2e` en otra.
 * Si Playwright no está instalado: `npx playwright install --with-deps chromium`.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:4321",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
