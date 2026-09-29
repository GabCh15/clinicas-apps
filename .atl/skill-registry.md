# Skill Registry — clinicas-apps

Proyecto: clinicas-apps (repo GabCh15/clinicas-apps)
Fecha: 2026-09-25
Modo SDD: engram

| Skill | Aplica | Por qué |
|---|---|---|
| sdd-new / sdd-propose / sdd-spec / sdd-design / sdd-tasks / sdd-apply / sdd-verify | Sí | Flujo obligatorio para lógica/dominio/persistencia/integración |
| work-unit-commits | Sí | Commits `type(scope): description`; tests/docs junto a la unidad |
| chained-pr | Sí, condicional | Si el cambio >400 líneas, dividir en PRs encadenados |
| comment-writer | Sí | Comentarios de PR/issues cálidos y directos |
| branch-pr | Sí | Crear PRs con issue-first |
| issue-creation | Sí | Crear issues de bug/feature |
| judgment-day | Sí, a pedido | Solo cuando el usuario pida revisión dual |
| go-testing | No | Stack Astro/TS, no Go |
| context7-mcp | Sí, condicional | Solo para dudas de API de Astro/Vitest/Playwright/Cloudflare |
| skill-registry | Sí | Mantener este archivo actualizado |
| cognitive-doc-design | Sí, condicional | Solo para guías/RFCs/onboarding |

Notas:
- NAP multiclínica: `src/config/clinic.ts` (allowlist `ALLOWED_CLINICS`, `SANCHEZ_ONLY_SLUGS`, `isSlugAllowed`, `getClinicConfig`).
- Clínicas: `src/clinics/{goi,sanchez-arranz}`, `fades` solo copy/env (sin dir propia).
- Lead/Pixel: `src/components/PixelManager.astro`, `FormLead*.astro`, `src/lib/lead.ts`, `functions/api/*`.
