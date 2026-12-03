# AGENTS.md — clinicas/apps (Codex instructions)

This is an Astro 4 hybrid site. It is built with `@astrojs/node` and served from our
own Oracle VPS (`130.61.140.170`) behind Caddy, one systemd service per clinic.
Cloudflare Pages is no longer the delivery target; it is only a stale fallback.
Lead capture posts to `/api/lead`, which persists rows to a per-clinic Google Sheet
tab via `functions/api/adapters/<clinic>.ts`. No backend secrets ever ship to the client.

## Deploy (read this before pushing)

- **A push to `main` deploys.** Nothing else: never build or upload an artifact by hand,
  never touch the server directly.
- A push to any other branch, or to a PR, **does not deploy**.
- The diff decides which clinics ship: a change confined to one clinic's own page or
  `src/clinics/<clinic>/` deploys only that clinic; anything shared
  (`src/config/clinic.ts`, `src/components/**`, `src/layouts/**`, `package.json`,
  `astro.config*`, or a file it cannot attribute) deploys all nine. A push that only
  touches `tests/`, `docs/`, `.github/`, `scripts/` or `*.md` deploys nothing (`NONE`).
  It never deploys fewer clinics than needed: when in doubt, all.
- Redo a single clinic: `gh workflow run deploy-vps.yml -f clinic=<slug>`.
- Verify from the run, not from hope: `gh run list --workflow=deploy-vps.yml --limit 1`
  and read the summary table at the end of the log (`| goi | 200 | https | …`).
- The whole pipeline runs the test suite first; a red suite deploys nothing.
- Anything missing on the server (unit, env file, Caddy host) is a closed task in
  `.github/workflows/ops.yml`, never an `ssh` session. Runbook: `docs/despliegue-vps.md`,
  DNS: `docs/dns-cloudflare.md`, per-clinic onboarding: `docs/nueva-clinica.md`.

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

## GOI lead sheet layout (LEADS_IMPLANTES)

`functions/api/adapters/goi.ts` owns the GOI column contract. `GOI_SHEET_HEADER`
declares the live `LEADS_IMPLANTES` row 1 verbatim (A..AC, 29 columns) plus
`UTM_CAMPAIGN` last (AD). `ensureHeaderAndAppend` aligns new rows by column
NAME against the real row 1, so a value is never placed by position: contact +
horario land under their names, the app-owned attribution lands on `ID` (AA),
`UTM_SOURCE` (AB), `UTM_MEDIUM` (AC) and `UTM_CAMPAIGN` (AD), and clinic-owned
columns (intentos, recordatorios, ACUDIÓ/COMPRÓ, OBSERVACIONES, PRESUPUESTO/
ACEPTADO/FACTURACIÓN, ESTADO, notas) are left empty.

`ID` is never empty. An explicit `lead_id` is honored; otherwise it is a stable
deterministic fingerprint `goi-<16 hex>` = FNV-1a 64 over the NUL-joined
`telefono, email, nombre, horario, slug, hijo` with version tag `goi-lead-v1`.
Same content ⇒ same ID; distinct contacts ⇒ distinct IDs; no timestamp or
random. It is an opaque hash (not a security identifier).

Caveat: `functions/api/adapters/sheets-columns.ts` still records the 2026-10-02
IMPLANTES labels (`MÓVIL`, 3 INTENTO, `MOTIVO DE ACTUALIZACIÓN - ESTADO DEL
CLIENTE`, with `NOMBRE Y EDAD DEL NIÑO`). That shared, additive-only file is left
as-is; the GOI write path uses `GOI_SHEET_HEADER`.

## Do NOT touch

- `src/lib/lead.ts` (core validation/payload contract), other clinics' partials/adapters,
  `gracias.astro` / `vuelta-cole.astro` page-level thank-you logic.
- Real secrets: never commit `.env`, `GOOGLE_SA_JSON`, Sheet IDs, or Pixel IDs with
  real values. Local stubs use `SHEETS_MOCK=1` (never set in production Pages).

## Checks

- `npm test` (vitest) and `npx tsc --noEmit` must pass before handoff.
- Lead contract: submit → Sheet row → redirect to `/gracias?lead_ok=1`, and the
  `Lead` conversion event fires exactly once from `/gracias?lead_ok=1`.
