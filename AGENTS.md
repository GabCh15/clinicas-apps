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

## Browser smoke — obligatory after touching a landing, a form or `/api/lead`

Unit tests do not prove that the browser works, and a green suite has shipped a
broken form more than once (a `ReferenceError` in the submit handler, a native
POST to `/api/lead` that 404s, a sheet header mismatch that returned 502). The
browser check is a **command**, never manual clicking and never Playwright
(removed on purpose):

```bash
npm run smoke:build                # ANTES de desplegar: compila y prueba el build nuevo
npm run smoke:build -- kp-dental   # forzar una clínica
npm run smoke:build -- --todas     # forzar todas las que tengan landing
npm run smoke                      # DESPUÉS: producción, ya desplegado
npm run smoke -- kp-dental         # una clínica
```

Alcance del `smoke:build`: no lo elige una lista aparte, se pregunta a
`scripts/clinicas-afectadas.mjs` — la misma función que decide el despliegue, así
las dos decisiones no pueden discrepar. Un archivo compartido (`src/components`,
`src/layouts`, `functions`, `package.json`) devuelve ALL y prueba las siete
landings; uno de `src/clinics/<slug>/` devuelve sólo esa clínica; tests y docs
devuelven NONE (ni smoke ni despliegue). Lo que no sabe atribuir, lo manda a
todas: nunca devuelve un subconjunto por optimismo.

`smoke:build` sirve el build nuevo en local con las credenciales del `.env`, así
que comprueba también la fila en la hoja real. El servidor de desarrollo NO es
un simulacro: escribe de verdad si hay credenciales.

Rules:

- Run it **before** saying a change is done, whenever you touched a landing, a
  form component, `/api/lead`, an adapter, the pixel manager or the sheet
  header. It drives ego-lite in ONE reused tab and checks: HTTP 200, the
  declared destination, zero console errors and zero page exceptions, exactly
  one POST per step with `lead_id`, the pixel event it must fire (and that it
  does NOT fire the forbidden one), and the row in the sheet when credentials
  are available.
- It uses `?test=1`, so the notice goes only to internal mailboxes — but the ROW
  is written to the real sheet. The run reports each test row's `lead_id` and
  phone: clean it by hand, never from the script.
- `--local` runs against a `CLINIC=<slug> npm run dev` you already started. It is
  NOT a lenient mode: if the sheet is readable, the row is required and its
  absence is red. The only reason to skip the row check is having no credentials
  at all, and then the run says so in the summary.
- A red smoke is a real failure: fix it or report it. Never weaken a check to
  get it green, and never declare a landing working with the smoke in red.
