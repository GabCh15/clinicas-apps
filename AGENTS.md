# AGENTS.md — clinicas/apps (Codex instructions)

This is an Astro 4 hybrid site deployed to Cloudflare Pages (`@astrojs/cloudflare`).
Lead capture posts to `/api/lead`, which persists rows to a per-clinic Google Sheet
tab via `functions/api/adapters/<clinic>.ts`. No backend secrets ever ship to the client.

## Boot per clinic (CLINIC env var)

- `npm run dev:goi` / `dev:fades` / `dev:sanchez` / `dev:dentalara` / `dev:template`
  (each sets `CLINIC=<name>` via cross-env). Default when unset: `goi`.
- `src/pages/implantes.astro` is a thin router over `CLINIC`; per-clinic markup lives
  in `src/clinics/<clinic>/` partials so new landings never create public routes by accident.

## Clone a new clinic from the template

1. Pick a lowercase `CLINIC` name (e.g. `nueva`).
2. Copy `src/clinics/_template/implantes.astro` (and `vuelta-cole.astro` if needed)
   to `src/clinics/<nueva>/`, replacing every `TODO(Codex)` with real copy/assets.
3. Copy `functions/api/adapters/template.ts` to `<nueva>.ts`, renaming
   `templateAdapter` / `SHEET_ID_TEMPLATE` / `SHEET_TAB_TEMPLATE` to the new clinic.
4. Register the clinic in `src/config/clinic.ts` (`ALLOWED_CLINICS` + `PIXEL_IDS.<nueva>`),
   add `dev:<nueva>` to `package.json`, add `SHEET_ID_<NUEVA>` / `SHEET_TAB_<NUEVA>` /
   `PIXEL_ID_<NUEVA>` (empty) to `.env.example`, and follow `docs/nueva-clinica.md`.

## Do NOT touch

- `src/lib/lead.ts` (core validation/payload contract), other clinics' partials/adapters,
  `gracias.astro` / `vuelta-cole.astro` page-level thank-you logic.
- Real secrets: never commit `.env`, `GOOGLE_SA_JSON`, Sheet IDs, or Pixel IDs with
  real values. Local stubs use `SHEETS_MOCK=1` (never set in production Pages).

## Checks

- `npm test` (vitest) and `npx tsc --noEmit` must pass before handoff.
- Lead contract: submit → Sheet row → redirect to `/gracias?lead_ok=1`, and the
  `Lead` conversion event fires exactly once from `/gracias?lead_ok=1`.
