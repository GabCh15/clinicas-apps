# Nueva clínica — checklist (10 pasos)

Clonar una clínica desde `src/clinics/_template/` sin romper las existentes.

1. **Nombre CLINIC** — elige un slug minúsculas sin espacios (p. ej. `nueva`); úsalo
   en todas partes (`CLINIC=nueva`, `SHEET_ID_NUEVA`, `PIXEL_ID_NUEVA`).
2. **Copiar parciales** — copia `src/clinics/_template/implantes.astro` (y
   `vuelta-cole.astro` si aplica) a `src/clinics/<nueva>/`; resuelve cada
   `TODO(Codex)` (hero, oferta, WA, copy, fotos). No dejes TODOs en el handoff.
3. **Copy / WA / fotos** — sustituye titulares, WhatsApp (`WA_LINK`) y rutas
   `/img/...` por assets reales de la clínica; sin copy real no hay deploy.
4. **Adapter + Sheet + SA** — copia `functions/api/adapters/template.ts` a
   `<nueva>.ts` (renombra `templateAdapter`, `SHEET_ID_TEMPLATE`,
   `SHEET_TAB_TEMPLATE`); crea el Sheet con la cabecera exacta del adapter y
   comparte la cuenta de servicio (`GOOGLE_SA_JSON`) como visor/editor.
5. **Env en Pages** — configura `SHEET_ID_<NUEVA>`, `SHEET_TAB_<NUEVA>` y
   `GOOGLE_SA_JSON` en el dashboard de Cloudflare Pages (nunca en el repo);
   en local usa `SHEETS_MOCK=1`.
6. **Píxel** — registra `PIXEL_IDS.<nueva>` en `src/config/clinic.ts` y
   `PIXEL_ID_<NUEVA>` en Pages; verifica el evento `Lead` en Meta Events Manager.
7. **Router + slugs allowlist** — cablea el parcial en el mapa de
   `src/pages/implantes.astro` (`clinic === "<nueva>" ? <NuevaImplantes />`,
   default Goi para clínicas sin parcial); `vuelta-cole` es sanchez-only
   (`src/pages/vuelta-cole.astro` devuelve 404 con el patrón de
   `src/pages/[slug].astro` si `clinic !== "sanchez-arranz"`). Si la clínica
   usa slugs propios, añádelos a la allowlist de `src/config/clinic.ts`
   (`isSlugAllowed`) y cubre con test qué slug sirve cada `CLINIC`.
8. **Rama gracias si diseño propio** — por defecto las clínicas nuevas usan la
   rama genérica neutra de `src/pages/gracias.astro` (`data-testid="thanks-generic"`:
   título `Gracias — hemos recibido tu solicitud`, texto `Te llamaremos para
   confirmar tu visita`, botón WhatsApp SOLO si `whatsapp` está configurado en
   `getClinicConfig`; si no hay número, queda el `TODO(Codex)` sin dummies).
   Si el thank-you difiere, ramifica por clínica (patrón `isSanchez` existente)
   sin alterar la rama de otras clínicas.
9. **QA submit → fila → gracias** — con `CLINIC=<nueva>`: envía el form, comprueba
   la fila en el Sheet, el redirect a `/gracias?lead_ok=1` y que el evento `Lead`
   dispare exactamente 1 vez.
10. **Deploy Pages con CLINIC** — crea el proyecto Pages con variable
    `CLINIC=<nueva>`, despliega la rama y repite el QA en producción
    (sin `SHEETS_MOCK`).
