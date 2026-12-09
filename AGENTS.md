# AGENTS.md — clinicas/apps (Codex instructions)

This is an Astro 4 hybrid site. It is built with `@astrojs/node` and served from our
own Oracle VPS (`130.61.140.170`) behind Caddy, one systemd service per clinic.
Cloudflare Pages is no longer the delivery target; it is only a stale fallback.
Lead capture posts to `/api/lead`, which persists rows to a per-clinic Google Sheet
tab via `functions/api/adapters/<clinic>.ts`. No backend secrets ever ship to the client.

## Deploy (read this before pushing)

- **A push to `main` deploys.** Nothing else: never build or upload an artifact by hand,
  never touch the server directly. The only supported way to push `main` is
  `npm run desplegar` (see «Subir a `main`» below): the `pre-push` hook blocks a
  push to `main` that has not just passed the build smoke.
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

## KP Dental lead sheet layout (una sola `LEADS`)

`functions/api/adapters/kp-dental.ts` escribe en **una única** pestaña `LEADS`
de 34 columnas (el estándar de `docs/hojas-estandar.md`) para las dos sedes. Las
pestañas `🟩 LEADS_MORATALAZ`, `⭕ LEADS_AVASTURIAS`, `LEADS_IMPLANTES` y la
consolidada técnica de 12 columnas quedan **congeladas como histórico**: el
adaptador no las lee, no las escribe y no las nombra.

- Un solo escritor por lead: dedup por `ID`, todo por NOMBRE contra la fila 1
  viva y escritura anclada en A (`escribirFilaAnclada`, nunca `values.append`).
- La sede va en `DETALLE` como PRIMER label (`Sede: Moratalaz · Forma de pago: …`):
  no se añade una columna 35 y no se puede filtrar por sede.
- `FECHA` es fecha real `dd/mm/aaaa hh:mm` en hora de Madrid (`USER_ENTERED`);
  `TELEFONO` viaja como texto con el apóstrofo de `USER_ENTERED`.
- El paso 2 de financiación completa SU fila por `ID`; el teléfono sólo es el
  respaldo cuando el alta no trae id. Nunca completa la fila de otro paciente.
- Columna ausente en la fila 1 viva → se escribe el resto y se avisa con
  `kp_dental_leads_columnas_faltantes` (sólo una cabecera vacía corta el alta).

## Do NOT touch

- `src/lib/lead.ts` (core validation/payload contract), other clinics' partials/adapters,
  `gracias.astro` / `vuelta-cole.astro` page-level thank-you logic.
- Real secrets: never commit `.env`, `GOOGLE_SA_JSON`, Sheet IDs, or Pixel IDs with
  real values. Local stubs use `SHEETS_MOCK=1` (never set in production Pages).

## Checks

- `npm test` (vitest) and `npx tsc --noEmit` must pass before handoff.
- Lead contract: submit → Sheet row → redirect to `/gracias?lead_ok=1`, and the
  `Lead` conversion event fires exactly once from `/gracias?lead_ok=1`.

### `npm test` corre en dos pasadas, y ninguna se salta nunca

`npm test` es el único comando: no hay exclusiones que recordar. Lanza
`test:serie` y después `test:paralelo`.

- **`test:serie`** (`--no-file-parallelism`) corre los ficheros que importan
  `astro.config.mjs` —`deploy-target-adapter`, `clinic-env`— y
  `deploy-vps-build-unico`, que lanza trece procesos de bash. Importar
  `astro.config.mjs` arrastra `astro/config` y los tres adaptadores, y sólo
  `@astrojs/cloudflare` son ya **2,3 s** de evaluación de módulos: unos **2 s por
  fichero** con la máquina libre, y **19–29 s** con la suite entera repartida en
  12 workers. El `testTimeout` de 5 s salta ahí, no en el código.
- **`test:paralelo`** corre el resto y **excluye exactamente** esos tres
  ficheros: `--exclude` para cada uno, ni uno más.
- Reglas:
  - **Nunca** se excluye un fichero a mano en la línea de comandos ni se añade
    un `--exclude` que no esté también en `test:serie`. Un fichero excluido y no
    ejecutado en otra pasada no existe: se borra o se ejecuta.
  - Un test nuevo que importe `astro.config.mjs` entra en `test:serie` y en el
    `--exclude` de `test:paralelo` el mismo día que se escribe.
  - No se sube el `testTimeout` para taparlo. La causa es contención de CPU, no
    un test lento: aislarlo la quita; subir el timeout la deja esperando.
  - `tests/deploy-target-adapter.test.ts` comprueba estas reglas contra
    `package.json` y contra los ficheros de test reales. Si se incumplen, la
    suite se pone roja nombrando el fichero y la pasada que falta.

## Browser smoke — obligatory after touching a landing, a form or `/api/lead`

**Qué se comprueba y qué se escribe como regla.** Antes de añadir un test, o una
regla, la pregunta es una: si alguien se olvida, ¿el fallo se ve o no se ve?

```text
se ve pronto (rojo, 500, build roto)   no hace falta test: el sistema ya avisa
se ve en el diff                       regla escrita + revisión
no se ve en ninguna parte              test obligatorio: nadie lo va a notar
  (un dato perdido, un formulario que parece bien y no envía, un texto que promete de más)
```

Y por encima de las dos, cuando se puede, **hacerlo imposible**: un solo helper, un
solo componente, un solo camino (`escribirFilaAnclada`, `escribirDetalle`). Lo que no
tiene segunda forma de hacerse no puede derivar y no cuesta nada en cada corrida.

Orden de preferencia: **construcción > test > regla**. Un test se justifica cuando el
fallo es silencioso y el camino no se puede unificar; una regla, cuando romperla se ve
al revisar. Llenar de tests lo que ya es visible es mantenimiento sin cobertura; llenar
de reglas lo que falla en silencio es confianza sin red.

**Skills de Playwright (herramientas del agente, no del repo).** Al tocar el smoke o
cualquier prueba de navegador, lee primero la skill que corresponda en `.agents/skills/`
— son las oficiales de la versión instalada de Playwright y una de referencia
(`playwright-core`) con las reglas que valen aquí: locators por rol antes que por CSS,
nunca `waitForTimeout`, aserciones que reintentan solas, y esperar a una condición del
sistema y no a un sucedáneo. Se regeneran con:

```bash
npx playwright init-skills --loop=agents
npx skills add testdino-hq/playwright-skill/core
```

No se versionan: son copias upstream y envejecerían como cualquier documento copiado.
Nuestras reglas mandan cuando choquen (el smoke es un ejecutor propio con efectos
reales, así que «usa `test()` y fixtures» no aplica).

**Una hoja por clínica, una sola resolución.** El id de la hoja se resuelve en un
único sitio (`functions/api/_lib/hojas.ts`, `hojaDeClinica`): manda la variable de
entorno y, si falta, el id por defecto que ya usa el adaptador de esa clínica. Ningún
adaptador vuelve a leerlo por su cuenta. Motivo: convivieron cinco resoluciones, una
funcionaba y el endpoint de WhatsApp copió la que no tenía valor por defecto — respondió
`{ok:true, recorded:false}` durante semanas sin que nadie lo notara.

**El formulario declara cuándo está listo.** El manejador de `submit` se engancha al
propio formulario y el formulario lo marca (`data-bound`). Esperar una marca de página
—cualquier listener de `submit` en documento y captura— no es una señal: se satisface
por accidente y el arnés pulsa antes de tiempo. Hoy ninguna landing delega en `document`; si alguna vez hace falta, se declara con su
razón y se asume que esa landing pierde la señal por formulario. Motivo: tres incidentes, los tres con el
rojo diciendo «marca de vinculación: sí» y «el clic no llegó» a la vez.

**`tests/` es la suite del repo; lo experimental va aparte.** Todo lo que está en
`tests/` está en git y corre en CI. Una prueba escrita para mirar un fallo una vez
vive en `.tmp/pruebas/` (ignorado por git) y se lanza con `npm run test:paso`. Si se
vuelve permanente, se mueve a `tests/` y se añade a git en el mismo commit. Motivo:
un fichero de pruebas creado a mano puede quedarse fuera de git sin que nadie lo
note, porque en local sale verde — pasó con 291 líneas que probaban justo la
comprobación de filas (local 1160 pruebas, CI 1148).

**Si un dato deja de venir del entorno, su camino viejo se borra en el mismo cambio.**
Dejar las dos vías «por si acaso» es lo que convierte un dato en cinco maneras de
resolverlo, y la que sobrevive sin valor por defecto falla en silencio.

**Formularios: un componente, varias instancias.** Una landing monta el mismo
componente de formulario en varios sitios (hero, bloques, cajón de móvil) cambiando
solo `instanceId`, que decide el prefijo de los `id` y el diseño:

```astro
<FormLeadKp {...formProps} instanceId="moratalaz-hero" />
<FormLeadKp {...formProps} instanceId="moratalaz-opiniones" />
<FormLeadKp {...formProps} instanceId="moratalaz-sticky" />
```

Nunca se copia el marcado para una segunda colocación, y `formProps` no se bifurca
entre instancias: si un campo o una validación cambia, cambia para todas. El smoke
envía desde una y declara la landing una sola vez; si alguna vez una landing necesita
un formulario **distinto de verdad** (otro componente, otro flujo), se declara como
entrada propia del smoke y se envía aparte.

**Two rules and one backstop. The agent is the one who writes the declaration and
the smoke; the tests exist so that forgetting cannot pass unnoticed.**

- **Rule 1 — creation: declare before building.** A new landing with a new flow is
  declared in `smoke/landings.config.mjs` (form selector, one entry per step, the
  column each field must land in, the destination, the pixel event, the variants)
  *before or in the same change as* the page. No route is exempt: a landing route
  with no declaration fails the coverage test.
- **Rule 2 — change: the smoke moves with the behaviour.** Changing a flow that
  already has smoke means updating the declaration and the smoke in the **same
  commit**, describing the new behaviour — never editing them to make a red go
  green. A smoke edited so a red turns green has stopped being a check.
- **Backstop.** Two tests make forgetting visible instead of trusting memory:
  coverage by existence (a landing route without declaration is red even if
  nothing "changed") and declaration against observation (the browser enumerates
  the fields and the step destinations, and any difference from the declaration is
  red, in both directions). Limits are real and stated: a branch nobody walks,
  copy and visual order are not checked by any test.

Procedure and the change-to-what-to-touch table: `docs/smoke-landings.md`.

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
npm run smoke:limpiar              # borra las filas de prueba de todas las hojas
npm run smoke:limpiar -- kp-dental # sólo una clínica
npm run smoke:limpiar -- --telefono=600111222   # sólo la fila de esa corrida
```

Alcance del `smoke:build`: no lo elige una lista aparte, se pregunta a
`scripts/clinicas-afectadas.mjs` — la misma función que decide el despliegue, así
las dos decisiones no pueden discrepar. Un archivo compartido (`src/components`,
`src/layouts`, `functions`, `package.json`) devuelve ALL y prueba todas las
landings declaradas; uno de `src/clinics/<slug>/` devuelve sólo esa clínica; tests y docs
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
  is written to the real sheet. Each run prints the test row's `lead_id` and
  phone; clean them with `npm run smoke:limpiar -- --telefono=<teléfono>` (or
  `npm run smoke:limpiar` for every test row of every declared sheet).
- **La fila de prueba se oculta en cuanto se escribe.** En cuanto el arnés
  comprueba que la fila está en la hoja, manda `updateDimensionProperties` con
  `hiddenByUser: true` sobre el `sheetId` REAL de la pestaña (`ocultarFila` en
  `smoke/hoja.mjs`), así que la clínica no ve filas `SMOKE QA` en su cola de
  trabajo. Ocultar no toca el dato, es reversible y no cambia nada de lo que el
  smoke comprueba: la fila sigue existiendo y se sigue verificando por columna.
  Si el ocultado falla (sin token de escritura, 403, pestaña ausente) **no rompe
  la corrida**: se dice en las notas del resumen y la fila se verifica igual. La
  limpieza la borra como siempre.
- `smoke:limpiar` deletes a row only when its `NOMBRE` starts with `SMOKE` **and**
  its phone matches the request. It finds both columns by reading the live
  header of the tab (never a fixed position) and deletes with `deleteDimension`
  on the real `sheetId`, **one row per request and bottom-up**, re-reading and
  re-checking each row immediately before deleting it: if the row no longer
  matches, or it no longer exists because someone deleted it by hand, it skips
  it and says so. It reports every row it deletes and every one it skips.
  Without credentials it exits with an error and touches nothing.
- Every run sweeps first: `smoke:build` and `npm run desplegar` run the cleanup
  as their **first** step, so rows left behind by a run that died are cleared by
  the next one instead of waiting for a run that finishes green.
- Besides the happy path, each landing declares its real `variantes` in
  `smoke/landings.config.mjs` (financing that does not qualify for Meta, the
  honeypot, empty optional email, invalid phone, Trinidad spam). Every variant
  carries its own expected outcome — destination, whether it must write a row,
  and the pixel events it must fire or must not — and a variant that misses its
  expectation is RED with the variant named in the cause. Each submission uses
  its own test phone so "must not write a row" can actually be checked.
- `--local` runs against a `CLINIC=<slug> npm run dev` you already started. It is
  NOT a lenient mode: if the sheet is readable, the row is required and its
  absence is red. The only reason to skip the row check is having no credentials
  at all, and then the run says so in the summary.
- **`opcional` exige razón escrita y verdadera.** Una entrada marcada
  `opcional: true` en `smoke/landings.config.mjs` queda fuera del recorrido por
  defecto (`--opcionales` la añade) y su rojo NO frena el despliegue, así que
  sólo vale para lo que de verdad lo sea, con la razón en `razonOpcional`: una
  campaña pausada, una landing fuera de uso. Si la campaña está activa y con
  leads, la landing es obligatoria, aunque nadie la haya mirado en meses. Sin
  `razonOpcional` la entrada cuenta como obligatoria (`esOpcional` en
  `smoke/plan.mjs`), y una prueba con datos sintéticos comprueba las dos
  direcciones: marcar `opcional` no basta, y una razón escrita sí exime. Es el
  agujero que tuvo Trinidad: `opcional: true` con la razón «su campaña todavía
  es un borrador» mientras la campaña `120256050708790166` estaba ACTIVA y con
  leads reales, así que una landing rota no frenaba nada.
- A red smoke is a real failure: fix it or report it. Never weaken a check to
  get it green, and never declare a landing working with the smoke in red.

## Regla: primero la variante en rojo, después la implementación

- **Landing nueva o cambio de flujo** (un paso nuevo, otro destino, otra
  condición de calificación): primero se declara la variante en
  `smoke/landings.config.mjs` con su resultado esperado —destino, fila sí/no y
  eventos de píxel exigidos o prohibidos— y se comprueba que el smoke está ROJO
  por la razón correcta. Sólo después se toca la implementación. Sin ese rojo
  previo no se sabe si la variante prueba algo: un verde que nunca pudo ser rojo
  no prueba nada.
- Un **cuestionario multipaso** se declara con `pasos` en la variante: cada paso
  dice qué selector tiene que estar visible (`formulario`), qué se rellena o se
  marca (`campos`), cómo avanza (`siguiente`; opcional, porque hay pasos que
  cambian al marcar la respuesta) y cuál es el envío real (`enviar: true`, con su
  `boton` cuando no es un submit del propio formulario). El arnés espera visible
  el paso siguiente antes de rellenarlo; el destino final lo declara
  `variante.espera` y lo hereda el último paso.
- `tests/smoke-cobertura.test.ts` impide añadir una página con formulario de
  lead sin entrada en el smoke: o está en `LANDINGS` con su `ruta`, o en
  `SIN_SMOKE` con su razón escrita. Lo mismo con los destinos de gracias del
  repo. El rojo nombra el archivo y la ruta, y no se apaga con una entrada que
  no recorra nada.
- Cada campo del alta declara su `columna` de la hoja (`NOMBRE`, `TELEFONO`,
  `EMAIL`), y la corrida comprueba que el valor está **en esa columna**, no sólo
  que la fila exista. Una fila corrida una columna también existe: así pasó
  desapercibido el alta de Lahera, con el `ID` fuera de su columna y el paso 2
  devolviendo 404. Un campo sin `columna` (un hijo, un horario, una respuesta de
  cuestionario) no se comprueba por columna a propósito: no tiene una propia.
- `tests/smoke-cobertura.test.ts` fija el resto del estándar de una entrada: su
  `espera`, su `envio`, su `hoja` (id y pestaña), el `pixel` con las dos listas
  —lo que debe disparar y lo que no— y la variante `honeypot`, que es el spam
  que ya llegó a las hojas. Una excepción se documenta con su razón al lado, no
  se deja en blanco.

## Subir a `main`: sólo con `npm run desplegar`

- **Quién despliega:** cualquiera con acceso al repositorio, desde su propia máquina,
  con `npm run desplegar`. No hace falta que lo haga el propietario ni pedir permiso
  para subir un cambio ya probado. Lo que sí es obligatorio para todos es el
  mecanismo: la puerta del smoke se corre en local y no se salta nunca con
  `--no-verify` ni con un `git push` a `main` a mano.
- **Preparación, una vez por máquina:** `ego-browser` instalado (no es un paquete
  npm: el arnés corre dentro del navegador), el fichero de entorno con la
  credencial de Google (es un secreto: se pide al propietario, no se genera) y
  `npm run hooks`. La fase 0 de `npm run desplegar` comprueba las tres, instala
  las dependencias y el hook si faltan, y para con el mensaje exacto si algo no se
  puede resolver sola.

- A `main` sólo se sube con `npm run desplegar`. Hace, en este orden: `smoke:build`
  (si sale rojo, se para ahí y no sube nada), escribe `.git/smoke-ok` con el
  commit y el árbol probados, `git push` sin `--force`, espera al run de GitHub
  (`gh run watch`, tope de 45 minutos), corre `npm run smoke -- --opcionales`
  contra producción y limpia las filas de prueba con `npm run smoke:limpiar`.
  Termina con un resumen de qué se probó antes, qué se subió, qué se probó
  después y cuántas filas se limpiaron. Desde otra rama se para y dice qué hacer.
- El hook `pre-push` lo comprueba, para cualquier agente y sin recordatorios:
  si el push incluye `main` y no hay marca, o la marca es de otro commit, de
  otro árbol, no está en verde o tiene más de 30 minutos, el push se bloquea con
  una sola instrucción: «Ejecuta «npm run desplegar» para probar el build y
  subir a main». A cualquier otra rama se sube libremente, sin marca.
- Instalación, una vez por clon: `npm run hooks`. Copia `scripts/git-hooks/pre-push`
  (shim de `/bin/sh`) a `.git/hooks/pre-push`; la lógica está en
  `scripts/git-hooks/pre-push.mjs` y la marca la leen y escriben los dos desde
  `scripts/lib/marca-smoke.mjs`. Si `core.hooksPath` apunta a otro sitio, el
  instalador lo dice y termina en rojo, porque entonces git no ejecutaría el hook.
- En Windows no hay bit de ejecución: Git para Windows lanza los hooks con su
  propio `sh`, así que el hook funciona igual. Compruébalo con
  `git push --dry-run` (dry-run ejecuta el hook y no sube nada).
- La única forma de saltárselo es `git push --no-verify`. Saltárselo es una
  decisión consciente que se reporta, no un atajo: si se usa, se dice y se
  justifica en el mismo mensaje en que se cuenta lo subido.
